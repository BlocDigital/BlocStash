#!/usr/bin/env node
'use strict';
// BlocStash Drive: dependency-free local media storage (Node 18+).
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { spawnSync, execFile } = require('node:child_process');

const E = process.env;
const PORT = Number(E.PORT) || 8787;
const ORIGIN = E.STASH_ORIGIN || '*';
const MAX_INDEX_BYTES = Number(E.STASH_MAX_INDEX_BYTES) || 50 * 1024 * 1024;
const MAX_FILE_BYTES = Number(E.STASH_MAX_FILE_BYTES) || 20 * 1024 * 1024 * 1024;
const DIR = path.resolve(E.STASH_DIR || './stash-data');
const FILES = path.join(DIR, 'files');
const IDX = path.join(DIR, 'index.json');
const APP = path.resolve(E.STASH_APP || path.join(__dirname, '..', 'public'));
fs.mkdirSync(FILES, { recursive: true });

const TF = path.join(DIR, '.token');
const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
const makeToken = () => Array.from(crypto.randomBytes(32), b => alphabet[b % alphabet.length]).join('');
const TOKEN = E.STASH_TOKEN || (fs.existsSync(TF) ? fs.readFileSync(TF, 'utf8').trim() : (() => {
  const token = makeToken();
  fs.writeFileSync(TF, token, { mode: 0o600, flag: 'wx' });
  return token;
})());
if (TOKEN.length < 16) {
  console.error('STASH_TOKEN must be at least 16 characters.');
  process.exit(1);
}

// Household Edition: local-first account and library metadata store.
// Atomic JSON persistence keeps this dependency-free; the media remains in files/.
const HOUSE = path.join(DIR, 'household.json');
let household = { version: 1, users: [], sessions: [], invites: [], personal: {}, shared: { items: [] }, trash: [], assetOwners: {}, storageRoot: null };
try { household = { ...household, ...JSON.parse(fs.readFileSync(HOUSE, 'utf8')) }; }
catch (e) { if (e.code !== 'ENOENT') { console.error('household.json is invalid; refusing to overwrite it.'); process.exit(1); } }
// Household media storage is owned by the server, not by an individual browser.
let storageRoot = path.resolve(household.storageRoot || FILES);
const mediaDir = () => storageRoot;
const trashDir = () => path.join(storageRoot, '.stash-trash');
const safeFolder = value => String(value || 'user').normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0,64) || 'user';
const relativeMediaPath = name => household.assetOwners?.[name]?.storedPath || name;
const mediaFile = name => path.join(mediaDir(), relativeMediaPath(name));
const captureFolder = (user, timestamp) => { const d = new Date(Number(timestamp) || Date.now()); const valid = Number.isNaN(d.getTime()) ? new Date() : d; return path.join('users', safeFolder(user?.username), String(valid.getFullYear()), String(valid.getMonth()+1).padStart(2,'0')); };
async function assertStorageReady() {
  try { const st=await fsp.stat(storageRoot); if(!st.isDirectory()) throw new Error('not a directory'); await fsp.access(storageRoot,fs.constants.R_OK|fs.constants.W_OK); await fsp.mkdir(trashDir(),{recursive:true}); }
  catch { throw Object.assign(new Error(`Household storage folder is unavailable or not writable: ${storageRoot}`),{statusCode:503}); }
}
// Purge expired trash entries only after the 30-day recovery window. An offline
// selected drive is deliberately not replaced with the default storage folder.
(async()=>{try{await assertStorageReady();const cutoff=Date.now()-30*86400*1000;const keep=[];for(const item of household.trash){if(item.deleted<cutoff){await fsp.rm(path.join(trashDir(),item.stored),{force:true}).catch(()=>{});}else keep.push(item);}if(keep.length!==household.trash.length){household.trash=keep;await saveHouse();}}catch(e){console.error(e.message)}})();
async function selectHouseholdStorage(requestedPath) {
  // Windows can open a native folder picker. Other systems (Linux, ChromeOS Linux, macOS)
  // have no desktop dialog available to the server, so the administrator types the full path.
  let chosen = typeof requestedPath === 'string' ? requestedPath.trim() : '';
  if(chosen) {
    if(!path.isAbsolute(chosen)) throw Object.assign(new Error('Enter the full folder path, for example /mnt/chromeos/removable/MyDrive/BlocStash'),{statusCode:400});
  } else {
    if(process.platform!=='win32') throw Object.assign(new Error('Enter the full path of the folder to use as central storage.'),{statusCode:400});
    const script = "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='Choose the central BlocStash household media folder'; $d.ShowNewFolderButton=$true; if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Write($d.SelectedPath)}";
    const picked=spawnSync('powershell.exe',['-NoProfile','-STA','-Command',script],{encoding:'utf8',windowsHide:false,timeout:120000});
    if(picked.error) throw picked.error;
    if(picked.status!==0) throw new Error((picked.stderr||'Could not open the Windows folder picker.').trim());
    chosen=(picked.stdout||'').trim(); if(!chosen) return null;
  }
  const dest=path.resolve(chosen), rel=path.relative(DIR,dest), back=path.relative(dest,DIR);
  if(dest===DIR || (!rel.startsWith('..'+path.sep)&&rel!=='..') || (!back.startsWith('..'+path.sep)&&back!=='..')) throw Object.assign(new Error('Choose a folder outside the BlocStash application and metadata folder.'),{statusCode:400});
  try { await fsp.mkdir(dest,{recursive:true}); await fsp.access(dest,fs.constants.R_OK|fs.constants.W_OK); }
  catch(e) { throw Object.assign(new Error('That folder cannot be used (it must exist or be creatable, and be writable): '+e.message),{statusCode:400}); }
  const nextTrash=path.join(dest,'.stash-trash'); await fsp.mkdir(nextTrash,{recursive:true});
  // Copy first; only switch the active root after every existing asset and
  // recoverable-trash file has been copied successfully. Keep the old copy.
  async function copyContents(from,to){let entries=[];try{entries=await fsp.readdir(from,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return;throw e;}for(const ent of entries){const src=path.join(from,ent.name),out=path.join(to,ent.name);if(ent.isDirectory()){await fsp.mkdir(out,{recursive:true});await copyContents(src,out);continue;}if(!ent.isFile())continue;try{await fsp.copyFile(src,out,fs.constants.COPYFILE_EXCL)}catch(e){if(e.code!=='EEXIST')throw e;const [a,b]=await Promise.all([fsp.stat(src),fsp.stat(out)]);if(a.size!==b.size)throw new Error(`A different file already exists in the destination: ${ent.name}`);}}}
  await copyContents(storageRoot,dest);
  await copyContents(path.join(DIR,'trash'),nextTrash);
  await copyContents(trashDir(),nextTrash);
  storageRoot=dest; household.storageRoot=dest; await saveHouse(); return dest;
}
let houseWrite = Promise.resolve();
// Which files each person may open. Rebuilt only after the library changes (saveHouse), not for every thumbnail request.
let houseVersion=0;const visibleCache=new Map();
function visibleFor(userId){
  const c=visibleCache.get(userId);if(c&&c.v===houseVersion)return c.set;
  const set=new Set([...referencedNames('personal',userId),...referencedNames('shared',userId)]);
  visibleCache.set(userId,{v:houseVersion,set});return set;
}
async function saveHouse() {
  houseVersion++;visibleCache.clear();
  houseWrite = houseWrite.catch(() => {}).then(async () => {
    const tmp = `${HOUSE}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(household), { flag: 'wx', mode: 0o600 });
    await fsp.rename(tmp, HOUSE);
  });
  return houseWrite;
}
const b64 = b => Buffer.from(b).toString('base64url');
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const cookieName = 'stash_session';
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const at = part.indexOf('='); if (at < 1) continue;
    const key = part.slice(0, at).trim();
    try { out[key] = decodeURIComponent(part.slice(at + 1).trim()); } catch {}
  }
  return out;
}
function sessionUser(req) {
  const token = cookies(req)[cookieName]; if (!token) return null;
  const h = hash(token), session = household.sessions.find(x => x.hash === h && x.expires > Date.now());
  return session ? household.users.find(x => x.id === session.userId && x.disabled !== true) || null : null;
}
function safeUser(u) { return { id: u.id, username: u.username, role: u.role, created: u.created }; }
function secureRequest(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return Boolean(E.STASH_CERT && E.STASH_KEY) || (loopback(req) && (host.endsWith('.ts.net') || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'));
}
function cookie(res, token, maxAge=30*86400, secure=false) {
  res.setHeader('Set-Cookie', `${cookieName}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
function clearCookie(res, secure=false) {
  res.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`);
}
const PASSWORD_VERSION = 2;
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function derivePassword(password, salt, options) {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, options, (e, key) => e ? reject(e) : resolve(key)));
}
async function passwordHash(password, salt=crypto.randomBytes(16).toString('hex')) {
  const key = await derivePassword(password, salt, SCRYPT_OPTIONS);
  return { salt, hash: key.toString('hex'), version: PASSWORD_VERSION };
}
async function passwordOK(password, user) {
  // Accounts created before v4.1.2 use Node's original scrypt defaults (N=16384).
  const options = user.passwordVersion === PASSWORD_VERSION ? SCRYPT_OPTIONS : { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
  const key = await derivePassword(password, user.salt, options);
  const actual = Buffer.from(key.toString('hex'), 'hex');
  let expected; try { expected = Buffer.from(user.passwordHash, 'hex'); } catch { return false; }
  return actual.length === expected.length && expected.length === 64 && crypto.timingSafeEqual(actual, expected);
}
const RECOVERY_KEY_VERSION = 1;
const normalizeRecoveryKey = value => String(value || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
async function recoveryKeyHash(value, salt=crypto.randomBytes(16).toString('hex')) {
  const normalized=normalizeRecoveryKey(value);
  const key=await derivePassword(normalized,salt,SCRYPT_OPTIONS);
  return {salt,hash:key.toString('hex'),version:RECOVERY_KEY_VERSION};
}
async function recoveryKeyOK(value, record) {
  if(!record?.recoveryKeySalt || !record?.recoveryKeyHash) return false;
  const key=await derivePassword(normalizeRecoveryKey(value),record.recoveryKeySalt,SCRYPT_OPTIONS);
  const actual=Buffer.from(key.toString('hex'),'hex');
  let expected;try{expected=Buffer.from(record.recoveryKeyHash,'hex')}catch{return false;}
  return actual.length===expected.length&&expected.length===64&&crypto.timingSafeEqual(actual,expected);
}
function makeRecoveryKey(){const raw=crypto.randomBytes(20).toString('hex').toUpperCase();return raw.match(/.{1,5}/g).join('-');}
const newId = () => crypto.randomBytes(16).toString('hex');
function rememberSeconds(value){const n=Number(value);return [1,30,90,365].includes(n)?n*86400:30*86400;}
function mediaNames(item) { return [`o_${item.id}.${item.ext}`, ...(item.th ? [`t_${item.id}.jpg`] : [])]; }
function referencedNames(scope, userId) {
  const list = scope === 'shared' ? household.shared.items : (household.personal[userId] || {items:[]}).items;
  return new Set(list.flatMap(mediaNames));
}
// ---- Sign-in protection: lock a client out for a while after repeated failed sign-ins ----
const AUTH_IP_MAX = Number(E.STASH_LOGIN_MAX_FAILS) > 0 ? Number(E.STASH_LOGIN_MAX_FAILS) : 5;   // failures per client address
const AUTH_USER_MAX = AUTH_IP_MAX * 4;                                                          // failures per username (all clients)
const AUTH_WINDOW_MS = 15 * 60 * 1000, AUTH_LOCK_MS = 15 * 60 * 1000;
const authFails = new Map();
function clientIp(req) {
  // Behind a local proxy (e.g. `tailscale serve`) every request arrives from 127.0.0.1; trust X-Forwarded-For only then.
  if (loopback(req)) { const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (xff) return xff; }
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
const authKeys = (req, username) => [['ip:' + clientIp(req), AUTH_IP_MAX], ['user:' + String(username || '').toLowerCase().slice(0, 64), AUTH_USER_MAX]];
function authLockedSeconds(keys) {
  const now = Date.now(); let wait = 0;
  for (const [k] of keys) { const e = authFails.get(k); if (e && e.lockedUntil > now) wait = Math.max(wait, Math.ceil((e.lockedUntil - now) / 1000)); }
  return wait;
}
function authRecordFailure(keys) {
  const now = Date.now();
  if (authFails.size > 2000) for (const [k, e] of authFails) if (e.lockedUntil < now && now - e.first > AUTH_WINDOW_MS) authFails.delete(k);
  for (const [k, max] of keys) {
    let e = authFails.get(k); if (!e || (e.lockedUntil < now && now - e.first > AUTH_WINDOW_MS)) e = { n: 0, first: now, lockedUntil: 0 };
    e.n++; if (e.n >= max) { e.lockedUntil = now + AUTH_LOCK_MS; e.n = 0; e.first = now; }
    authFails.set(k, e);
  }
}
const tooManyAttempts = (res, secs) => send(res, 429, `Too many failed attempts. Try again in ${Math.max(1, Math.ceil(secs / 60))} minute${secs > 90 ? 's' : ''}.`, 'text/plain; charset=utf-8', { 'Retry-After': String(secs) });
let setupInProgress = false;
async function householdApi(req,res,url) {
  const p=url.pathname, method=req.method;
  if (p === '/api/auth/status' && method === 'GET') return send(res,200,JSON.stringify({setup:household.users.length===0}),MIME.json,{'Cache-Control':'no-store'});
  if (p === '/api/auth/setup' && method === 'POST') {
    if (household.users.length || setupInProgress) return send(res,409,'setup already completed or in progress');
    setupInProgress = true;
    try {
      const body=JSON.parse((await readBody(req,8192)).toString('utf8'));
      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(body.username||'') || typeof body.password!=='string' || body.password.length<12 || body.password.length>256) return send(res,400,'username must be 3-32 characters and password 12-256 characters');
      let legacy = null;
      try { legacy=JSON.parse(await fsp.readFile(IDX,'utf8')); if (!legacy || !Array.isArray(legacy.items)) return send(res,409,'Existing index.json is invalid; repair or back it up before setup.'); }
      catch(e) { if(e.code!=='ENOENT') return send(res,409,'Existing index.json is invalid; repair or back it up before setup.'); }
      const pw=await passwordHash(body.password), user={id:newId(),username:body.username,role:'admin',created:Date.now(),salt:pw.salt,passwordHash:pw.hash,passwordVersion:pw.version};
      // One-time safe migration: legacy index.json becomes the first admin's private library.
      if (legacy) { household.personal[user.id]={items:legacy.items}; for(const item of legacy.items){for(const name of mediaNames(item))household.assetOwners[name]={scope:'personal',userId:user.id};} }
      household.users.push(user);
      const token=b64(crypto.randomBytes(32)),days=rememberSeconds(body.rememberDays); household.sessions.push({hash:hash(token),userId:user.id,created:Date.now(),expires:Date.now()+days*1000});
      await saveHouse(); cookie(res,token,days,secureRequest(req)); return send(res,201,JSON.stringify({user:safeUser(user),migrated:(household.personal[user.id]?.items||[]).length}),MIME.json,{'Cache-Control':'no-store'});
    } finally { setupInProgress = false; }
  }
  if (p === '/api/auth/login' && method === 'POST') {
    const body=JSON.parse((await readBody(req,8192)).toString('utf8'));
    const guard=authKeys(req,body.username), locked=authLockedSeconds(guard); if(locked) return tooManyAttempts(res,locked);
    const user=household.users.find(x=>x.username.toLowerCase()===String(body.username||'').toLowerCase() && !x.disabled);
    if (!user || !(await passwordOK(String(body.password||''),user))) { authRecordFailure(guard); return send(res,401,'invalid username or password'); }
    authFails.delete(guard[1][0]);
    if (user.passwordVersion !== PASSWORD_VERSION) {
      const upgraded = await passwordHash(String(body.password));
      user.salt = upgraded.salt; user.passwordHash = upgraded.hash; user.passwordVersion = upgraded.version;
      await saveHouse();
    }
    const token=b64(crypto.randomBytes(32)),days=rememberSeconds(body.rememberDays); household.sessions=household.sessions.filter(x=>x.expires>Date.now()); household.sessions=household.sessions.filter(x=>x.userId!==user.id || x.expires>Date.now()).slice(-200); const userSessions=household.sessions.filter(x=>x.userId===user.id); if(userSessions.length>=25){const oldest=userSessions.sort((a,b)=>a.created-b.created)[0];household.sessions=household.sessions.filter(x=>x!==oldest);} household.sessions.push({hash:hash(token),userId:user.id,created:Date.now(),expires:Date.now()+days*1000});
    await saveHouse(); cookie(res,token,days,secureRequest(req)); return send(res,200,JSON.stringify({user:safeUser(user)}),MIME.json,{'Cache-Control':'no-store'});
  }
  if (p === '/api/auth/recover' && method === 'POST') {
    const body=JSON.parse((await readBody(req,8192)).toString('utf8'));
    const username=String(body.username||'').trim(), guard=authKeys(req,username), locked=authLockedSeconds(guard);
    if(locked)return tooManyAttempts(res,locked);
    const target=household.users.find(x=>x.username.toLowerCase()===username.toLowerCase()&&!x.disabled);
    const personal=target?await recoveryKeyOK(body.recoveryKey,target):false;
    const master=target?await recoveryKeyOK(body.recoveryKey,{recoveryKeySalt:household.masterRecoveryKeySalt,recoveryKeyHash:household.masterRecoveryKeyHash}):false;
    if(!target||(!personal&&!master)) { authRecordFailure(guard); return send(res,401,'username or recovery key is incorrect'); }
    if(typeof body.newPassword!=='string'||body.newPassword.length<12||body.newPassword.length>256)return send(res,400,'new password must be 12-256 characters');
    const pw=await passwordHash(body.newPassword);target.salt=pw.salt;target.passwordHash=pw.hash;target.passwordVersion=pw.version;
    household.sessions=household.sessions.filter(x=>x.userId!==target.id);
    authFails.delete(guard[1][0]);await saveHouse();
    return send(res,200,JSON.stringify({recovered:true}),MIME.json,{'Cache-Control':'no-store'});
  }
  if (p === '/api/auth/logout' && method === 'POST') { const token=cookies(req)[cookieName]; if(token) household.sessions=household.sessions.filter(x=>x.hash!==hash(token)); await saveHouse(); clearCookie(res,secureRequest(req)); return send(res,200,'{}',MIME.json); }
  const user=sessionUser(req);
  if (p === '/api/auth/change-password' && method === 'POST') {
    if(!user)return send(res,401,'unauthorized');
    const body=JSON.parse((await readBody(req,8192)).toString('utf8'));
    if(!(await passwordOK(String(body.currentPassword||''),user)))return send(res,401,'current password is incorrect');
    if(typeof body.newPassword!=='string'||body.newPassword.length<12||body.newPassword.length>256)return send(res,400,'new password must be 12-256 characters');
    if(body.newPassword===body.currentPassword)return send(res,400,'new password must be different');
    const pw=await passwordHash(body.newPassword);user.salt=pw.salt;user.passwordHash=pw.hash;user.passwordVersion=pw.version;
    const token=cookies(req)[cookieName],currentHash=token?hash(token):'';
    household.sessions=household.sessions.filter(x=>x.userId!==user.id||x.hash===currentHash);
    await saveHouse();return send(res,200,JSON.stringify({changed:true,otherSessionsRevoked:true}),MIME.json,{'Cache-Control':'no-store'});
  }
  if (p === '/api/auth/recovery-keys' && method === 'POST') {
    if(!user)return send(res,401,'unauthorized');
    const body=JSON.parse((await readBody(req,8192)).toString('utf8'));
    if(!(await passwordOK(String(body.currentPassword||''),user)))return send(res,401,'current password is incorrect');
    const personalKey=makeRecoveryKey(),personal=await recoveryKeyHash(personalKey);
    user.recoveryKeySalt=personal.salt;user.recoveryKeyHash=personal.hash;user.recoveryKeyVersion=personal.version;
    const result={personalKey,masterKey:null};
    if(user.role==='admin'){
      const masterKey=makeRecoveryKey(),master=await recoveryKeyHash(masterKey);
      household.masterRecoveryKeySalt=master.salt;household.masterRecoveryKeyHash=master.hash;household.masterRecoveryKeyVersion=master.version;
      result.masterKey=masterKey;
    }
    await saveHouse();return send(res,200,JSON.stringify(result),MIME.json,{'Cache-Control':'no-store'});
  }
  if (p.startsWith('/api/auth/') && p === '/api/auth/me' && method === 'GET') return user ? send(res,200,JSON.stringify({user:safeUser(user)}),MIME.json,{'Cache-Control':'no-store'}) : send(res,401,'unauthorized');
  if (p === '/api/auth/session' && method === 'POST') { if(!user)return send(res,401,'unauthorized'); const body=JSON.parse((await readBody(req,4096)).toString('utf8')); const days=rememberSeconds(body.rememberDays)/86400; const token=cookies(req)[cookieName]; const session=household.sessions.find(x=>x.hash===hash(token)); if(!session)return send(res,401,'unauthorized'); session.expires=Date.now()+days*86400*1000; await saveHouse(); cookie(res,token,days*86400,secureRequest(req)); return send(res,200,JSON.stringify({rememberDays:days}),MIME.json,{'Cache-Control':'no-store'}); }
  if (p.startsWith('/api/household/')) {
    if (!user && p !== '/api/household/join') return send(res,401,'unauthorized');
    if (p === '/api/household/storage' && method === 'GET') {
      if(user.role!=='admin') return send(res,403,'admin required');
      let available=true;try{await assertStorageReady()}catch{available=false;}
      return send(res,200,JSON.stringify({path:storageRoot,available,configured:!!household.storageRoot,picker:process.platform==='win32'}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/storage/select' && method === 'POST') {
      if(user.role!=='admin') return send(res,403,'admin required');
      try { let wanted=''; try { wanted=JSON.parse((await readBody(req,8192)).toString('utf8')||'{}').path||''; } catch {} const selected=await selectHouseholdStorage(wanted); if(!selected)return send(res,200,JSON.stringify({cancelled:true}),MIME.json); return send(res,200,JSON.stringify({path:selected}),MIME.json,{'Cache-Control':'no-store'}); }
      catch(e){return send(res,e.statusCode||500,e.message);}
    }
    if (p === '/api/household/remote' && method === 'GET') {
      if(user.role!=='admin') return send(res,403,'admin required');
      const ts=await tailscaleInfo(url.searchParams.get('refresh')==='1');
      const urls=[...(E.STASH_PUBLIC_URL?[String(E.STASH_PUBLIC_URL)]:[]),...(E.STASH_PUBLIC_HOST?[`${PROTO}://${E.STASH_PUBLIC_HOST}`]:[]),...ts.addresses.map(a=>`${PROTO}://${a}:${PORT}`),...(ts.dnsName?[`${PROTO}://${ts.dnsName}:${PORT}`]:[])];
      return send(res,200,JSON.stringify({ready:urls.length>0,urls,tailscale:{detected:ts.addresses.length>0,addresses:ts.addresses,dnsName:ts.dnsName},publicUrl:E.STASH_PUBLIC_URL||'',publicHost:E.STASH_PUBLIC_HOST||'',
        protection:{maxFails:AUTH_IP_MAX,windowMinutes:AUTH_WINDOW_MS/60000,lockoutMinutes:AUTH_LOCK_MS/60000}}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/members' && method === 'GET') return send(res,200,JSON.stringify({members:household.users.map(safeUser)}),MIME.json);
    if (p === '/api/household/invitations' && method === 'POST') {
      if(user.role!=='admin') return send(res,403,'admin required');
      let want='';
      try { want=String(JSON.parse((await readBody(req,1024)).toString('utf8')||'{}').address||'') } catch { return send(res,400,'invalid request') }
      // The admin can pick one of the addresses this PC is reachable on; anything else is refused.
      if(want && !phoneAddresses().includes(want)) return send(res,400,'choose one of the addresses listed for this PC');
      const base=want?`${PROTO}://${want}:${PORT}`:await inviteBase(req);
      const code=b64(crypto.randomBytes(24)); household.invites.push({hash:hash(code),created:Date.now(),expires:Date.now()+5*60*1000,used:false,base}); await saveHouse();
      const addresses=phoneAddresses().map(address=>({address,base:`${PROTO}://${address}:${PORT}`}));
      return send(res,201,JSON.stringify({code,expires:Date.now()+5*60*1000,base,addresses,url:`${base}/?invite=${encodeURIComponent(code)}`}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/invitation-qr' && method === 'GET') {
      if(user.role!=='admin') return send(res,403,'admin required');
      const code=url.searchParams.get('code')||'', invite=household.invites.find(x=>x.hash===hash(code)&&!x.used&&x.expires>Date.now());
      if(!invite) return send(res,400,'invitation invalid or expired');
      const base=invite.base||await inviteBase(req);
      const joinUrl=`${base}/?invite=${encodeURIComponent(code)}`;
      const script=path.join(__dirname,'qr_svg.py');
      const env={...process.env,PYTHONPATH:path.join(__dirname,'vendor')};
      let result;
      if(process.platform==='win32') { result=spawnSync('py',['-3',script],{input:joinUrl,encoding:'utf8',env,timeout:10000}); if(result.error||result.status!==0) result=spawnSync('python',[script],{input:joinUrl,encoding:'utf8',env,timeout:10000}); }
      else result=spawnSync('python3',[script],{input:joinUrl,encoding:'utf8',env,timeout:10000});
      if(result.error||result.status!==0||!result.stdout) return send(res,503,'QR generator unavailable. Install Python 3 or use the invitation link.',MIME.text,{'Cache-Control':'no-store'});
      return send(res,200,result.stdout,'image/svg+xml; charset=utf-8',{'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"});
    }
    if (p === '/api/household/join' && method === 'POST') {
      const body=JSON.parse((await readBody(req,8192)).toString('utf8')), invite=household.invites.find(x=>x.hash===hash(body.code||'')&&!x.used&&!x.reserved&&x.expires>Date.now());
      const guard=authKeys(req,''), locked=authLockedSeconds([guard[0]]); if(locked) return tooManyAttempts(res,locked);
      if(!invite) { authRecordFailure([guard[0]]); return send(res,400,'invitation is invalid or expired'); }
      if(!/^[a-zA-Z0-9_.-]{3,32}$/.test(body.username||'')||typeof body.password!=='string'||body.password.length<12||body.password.length>256||household.users.some(x=>x.username.toLowerCase()===body.username.toLowerCase())) return send(res,400,'invalid or already-used username, or password too short');
      invite.reserved=true;
      let pw; try { pw=await passwordHash(body.password); } catch(e) { delete invite.reserved; throw e; }
      delete invite.reserved; invite.used=true; const member={id:newId(),username:body.username,role:'member',created:Date.now(),salt:pw.salt,passwordHash:pw.hash,passwordVersion:pw.version};
      household.users.push(member); await saveHouse(); const token=b64(crypto.randomBytes(32)),days=rememberSeconds(body.rememberDays); household.sessions.push({hash:hash(token),userId:member.id,created:Date.now(),expires:Date.now()+days*1000}); await saveHouse(); cookie(res,token,days,secureRequest(req));
      return send(res,201,JSON.stringify({user:safeUser(member)}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/import-check' && method === 'POST') {
      // Compare only names supplied by this device. Never send other members' filenames back.
      let body;
      try { body=JSON.parse((await readBody(req,5*1024*1024)).toString('utf8')||'{}'); }
      catch { return send(res,400,'invalid import comparison request'); }
      const asked = Array.isArray(body.files) ? body.files : (Array.isArray(body.names) ? body.names.map(n => ({ name: n })) : null);
      if(!asked||asked.length>20000||asked.some(x=>!x||typeof x.name!=='string'||x.name.length>512||(x.size!==undefined&&!Number.isFinite(x.size)))) return send(res,400,'invalid import comparison list');
      // A photo counts as already imported when the same name AND size exist. Names alone are not unique (IMG_1234 repeats across phones).
      const known = new Set(), sized = new Set(), loose = new Set();
      const note = item => {
        const n = item.name.trim().toLowerCase(); known.add(n);
        if (Number.isFinite(item.size) && item.size > 0) sized.add(`${n}|${item.size}`); else loose.add(n);
        // Photos converted from HEIC to JPEG by an older version have a different size than the original file.
        if (/\.hei[cf]$/i.test(n) && /^jpe?g$/i.test(String(item.ext || ''))) loose.add(n);
      };
      for (const [userId, data] of Object.entries(household.personal || {})) {
        for (const item of (data?.items || [])) {
          if (!item || typeof item.name !== 'string') continue;
          const owner=household.assetOwners[`o_${item.id}.${item.ext}`];
          if(owner?.userId===userId) note(item);
        }
      }
      for (const item of (household.shared?.items || [])) {
        if (!item || typeof item.name !== 'string') continue;
        if(household.assetOwners[`o_${item.id}.${item.ext}`]) note(item);
      }
      const matches=asked.map(f=>{ const n=f.name.trim().toLowerCase(); return Number.isFinite(f.size) ? (sized.has(`${n}|${f.size}`)||loose.has(n)) : known.has(n) });
      return send(res,200,JSON.stringify({matches}),MIME.json,{'Cache-Control':'private, no-store'});
    }
    // ---- Gallery repair (admin): finds files in the storage folder that the library does not list, and adds them back.
    // Nothing is deleted or moved. A copy of the library record is saved before anything is added.
    if (p === '/api/household/repair-check' && method === 'GET') {
      if(user.role!=='admin') return send(res,403,'admin required');
      try { await assertStorageReady() } catch(e) { return send(res,503,e.message) }
      const scan=await repairScan();
      return send(res,200,JSON.stringify({lost:scan.lost.length,unlisted:scan.unlisted.length,missingGeo:scan.missingGeo.length}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/repair' && method === 'POST') {
      if(user.role!=='admin') return send(res,403,'admin required');
      try { await assertStorageReady() } catch(e) { return send(res,503,e.message) }
      if(repairRunning) return send(res,409,'a repair is already running');
      repairRunning=true;
      try { const result=await repairApply(user); kickThumbs(); return send(res,200,JSON.stringify(result),MIME.json,{'Cache-Control':'no-store'}) }
      finally { repairRunning=false }
    }
    const lib=url.searchParams.get('scope') || 'personal';
    if (!['personal','shared'].includes(lib)) return send(res,400,'invalid library');
    // Share personal items: the shared library shows the SAME item and files. Nothing is copied.
    if (p === '/api/household/share' && method === 'POST') {
      const body=JSON.parse((await readBody(req,1024*1024)).toString('utf8'));
      const ids=[...new Set(Array.isArray(body&&body.ids)?body.ids.filter(x=>typeof x==='string'&&/^[a-z0-9]{8,64}$/i.test(x)):[])];
      if(!ids.length) return send(res,400,'choose at least one item to share');
      const mine=(household.personal[user.id]||{items:[]}).items;
      const chosen=mine.filter(x=>x&&ids.includes(x.id));
      if(!chosen.length) return send(res,404,'none of those items is in your personal library');
      const sharedNow=household.shared.items, have=new Set(sharedNow.map(x=>x&&x.id));
      const added=chosen.filter(x=>!have.has(x.id)).map(x=>({...x, ownerId:user.id}));
      if(added.length){ household.shared={items:[...sharedNow,...added]}; await saveHouse(); }
      return send(res,200,JSON.stringify({shared:added.map(x=>x.id),alreadyShared:chosen.length-added.length}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/index' && method === 'GET') {
      const data=lib==='shared'?household.shared:(household.personal[user.id]||{items:[]});
      return send(res,200,JSON.stringify(data),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/index' && method === 'PUT') {
      const body=JSON.parse((await readBody(req,MAX_INDEX_BYTES)).toString('utf8'));
      if(!body||!Array.isArray(body.items)) return send(res,400,'index must contain items');
      const old=lib==='shared'?household.shared:(household.personal[user.id]||{items:[]});
      const oldMap=new Map(old.items.map(x=>[x.id,x]));
      for(const item of body.items){
        if(!item||typeof item.id!=='string'||! /^[a-z0-9]{8,64}$/i.test(item.id)||typeof item.ext!=='string'||! /^[a-z0-9]{1,5}$/i.test(item.ext)||typeof item.name!=='string'||item.name.length>512) return send(res,400,'invalid media entry');
        const prior=oldMap.get(item.id);
        const mediaOwner=household.assetOwners[`o_${item.id}.${item.ext}`];
        if(!mediaOwner) return send(res,403,'media file is not registered to this household');
        if(lib==='personal' && mediaOwner.userId!==user.id) return send(res,403,'cannot add another member\'s media to your personal library');
        if(lib==='shared') {
          const declaredOwner=prior?.ownerId || item.ownerId || user.id;
          if(declaredOwner!==mediaOwner.userId) return send(res,403,'shared media ownership does not match');
          if(declaredOwner!==user.id && (!prior || prior.ownerId!==declaredOwner) && user.role!=='admin') return send(res,403,'cannot add another member\'s private media to the shared library');
          if(prior && prior.ownerId!==user.id && user.role!=='admin') return send(res,403,'cannot edit another member\'s shared item');
          item.ownerId=declaredOwner;
        }
      }
      // A device with an out-of-date copy of the library must not bring deleted (trashed) items back.
      const trashedIds=new Set(household.trash.filter(t=>t.scope===lib&&(lib==='shared'||t.userId===user.id)&&t.item&&t.item.id).map(t=>t.item.id));
      if(trashedIds.size) body.items=body.items.filter(x=>!trashedIds.has(x&&x.id));
      const nextIds=new Set(body.items.map(x=>x.id));
      for(const prior of old.items) if(!nextIds.has(prior.id) && lib==='shared' && prior.ownerId!==user.id && user.role!=='admin') return send(res,403,'cannot remove another member\'s shared item');
      if(lib==='shared') household.shared={items:body.items}; else household.personal[user.id]={items:body.items};
      await saveHouse(); kickThumbs(); return send(res,200,'{}',MIME.json);
    }
    if (p === '/api/household/f' && (method==='GET'||method==='HEAD'||method==='PUT'||method==='DELETE')) {
      const name=url.searchParams.get('name');
      if(!name||!NAME.test(name)) return send(res,400,'invalid media name');
      const visible=(method==='GET'||method==='HEAD')?visibleFor(user.id):new Set(visibleFor(user.id));
      if(name.startsWith('s_')&&(method==='GET'||method==='HEAD')){
        const id=name.slice(2,name.lastIndexOf('.'));
        const it=findItemById(id);
        if(!it||!it.ext||!visible.has(`o_${id}.${it.ext}`)) return send(res,404,'not found');
        const dir=path.dirname(relativeMediaPath(`o_${id}.${it.ext}`)), small=path.join(mediaDir(),dir,name);
        if(!(await fsp.stat(small).then(()=>true,()=>false))){
          if(smallFailed.has(small)) return send(res,404,'thumbnail not available');
          try{ await makeSmallThumb(it,small,dir) }catch(e){ return send(res,e.code==='HEIC_UNAVAILABLE'?501:404,e.message) }
        }
        const st=await fsp.stat(small).catch(()=>null); if(!st) return send(res,404,'not found');
        res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':st.size,'Cache-Control':'private, max-age=2592000'});
        return method==='HEAD'?res.end():fs.createReadStream(small).pipe(res);
      }
      await assertStorageReady();
      if(method==='PUT'){
        const existingOwner = household.assetOwners[name];
        if (existingOwner && (existingOwner.userId !== user.id || existingOwner.scope !== lib)) return send(res,403,'cannot overwrite media owned by another user or library');
        if (!existingOwner && visible.has(name)) return send(res,409,'media identifier is already in use');
        const declared=Number(req.headers['content-length']); if(Number.isFinite(declared)&&declared>MAX_FILE_BYTES)return send(res,413,'file too large');
        const originalRaw=url.searchParams.get('original') || name;
        const original=path.basename(originalRaw).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim().slice(0,180) || name;
        const folder=captureFolder(user,url.searchParams.get('taken'));
        let storedPath=path.join(folder,original), file=path.join(mediaDir(),storedPath);
        await fsp.mkdir(path.dirname(file),{recursive:true});
        try { await fsp.access(file); const ext=path.extname(original),base=path.basename(original,ext); storedPath=path.join(folder,`${base}__${name.slice(2,14)}${ext}`);file=path.join(mediaDir(),storedPath); } catch(e) { if(e.code!=='ENOENT') throw e; }
        const tmp=`${file}.${crypto.randomBytes(6).toString('hex')}.part`; let bytes=0;
        const limiter=new Transform({transform(c,e,cb){bytes+=c.length;cb(bytes>MAX_FILE_BYTES?Object.assign(new Error('large'),{statusCode:413}):null,c)}});
        try{await pipeline(req,limiter,fs.createWriteStream(tmp,{flags:'wx',mode:0o600}));await fsp.rename(tmp,file);household.assetOwners[name]={scope:lib,userId:user.id,storedPath};await saveHouse();return send(res,201,'{}',MIME.json)}catch(e){await fsp.rm(tmp,{force:true}).catch(()=>{});throw e}
      }
      // A thumbnail is visible when its photo is visible, even when no thumbnail was saved for it (HEIC photos from a PC).
      const thumbItem=name.startsWith('t_')?findItemById(name.slice(2,name.lastIndexOf('.'))):null;
      if(!visible.has(name) && !(thumbItem && visible.has(`o_${thumbItem.id}.${thumbItem.ext}`))) return send(res,404,'not found');
      const file=mediaFile(name);
      if(method==='DELETE'){
        const match = name.match(/^([ot])_([a-z0-9]+)\.([a-z0-9]{1,5})$/i);
        if (!match) return send(res,400,'invalid media name');
        const itemId = match[2];
        const list = lib === 'shared' ? household.shared.items : (household.personal[user.id] || {items:[]}).items;
        const entry = list.find(x => x && x.id === itemId);
        if (!entry) return send(res,404,'not found in this library');
        const originalName = `o_${itemId}.${entry.ext}`;
        const owner = household.assetOwners[originalName];
        const ownerId = entry.ownerId || owner?.userId;
        if (!owner || (owner.userId !== user.id && !(lib === 'shared' && user.role === 'admin')) || (lib === 'shared' && ownerId !== user.id && user.role !== 'admin')) return send(res,403,'you do not have permission to delete this media');
        const target=path.join(trashDir(),`${Date.now()}_${crypto.randomBytes(5).toString('hex')}_${name}`);
        try{await fsp.rename(file,target);household.trash.push({name,stored:path.basename(target),originalPath:relativeMediaPath(name),userId:user.id,deleted:Date.now(),scope:lib});await saveHouse();}catch(e){if(e.code!=='ENOENT')throw e}
        return send(res,200,'{}',MIME.json);
      }
      // A missing thumbnail for a photo is made now, once, and kept on disk, so scrolling never repeats the work.
      if(name.startsWith('t_')&&!(await fsp.stat(file).then(()=>true,()=>false))){
        const it=findItemById(name.slice(2,name.lastIndexOf('.')));
        if(it&&it.kind==='image'&&it.ext&&!thumbFailed.has(it.id)){
          try{const buf=await makeThumb(it,true);res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':buf.length,'Cache-Control':'private, max-age=2592000'});return method==='HEAD'?res.end():res.end(buf)}
          catch(e){return send(res,e.code==='HEIC_UNAVAILABLE'?501:404,e.message)}
        }
      }
      // HEIC/HEIF: browsers without HEIC support get a JPEG. Thumbnails that were never made for a HEIC photo are made from the original.
      const thumbHeic=name.startsWith('t_')&&!(await fsp.stat(file).then(()=>true,()=>false))&&(()=>{const it=findItemById(name.slice(2,name.lastIndexOf('.')));return !!it&&isHeicName('x.'+it.ext)})();
      if((isHeicName(name)&&url.searchParams.get('dl')!=='1')||thumbHeic){
        const id=name.slice(2,name.lastIndexOf('.'));
        const it=findItemById(id), source=mediaFile(`o_${id}.${it?.ext||name.split('.').pop()}`), thumb=name.startsWith('t_');
        try{const buf=await heicToJpeg(source,thumb?480:0);res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':buf.length,'Cache-Control':'private, no-store'});return method==='HEAD'?res.end():res.end(buf)}
        catch(e){return send(res,e.code==='NOTFOUND'?404:e.code==='HEIC_UNAVAILABLE'?501:415,e.message)}
      }
      let stat;try{stat=await fsp.stat(file)}catch{return send(res,404,'not found')}
      let start=0,end=stat.size-1,status=200; const range=req.headers.range;
      if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2])||!stat.size)return send(res,416,'',undefined,{ 'Content-Range':`bytes */${stat.size}` });if(!m[1])start=Math.max(0,stat.size-Number(m[2]));else{start=Number(m[1]);if(m[2])end=Math.min(Number(m[2]),end)}if(start>end||start>=stat.size)return send(res,416,'',undefined,{'Content-Range':`bytes */${stat.size}`});status=206}
      const headers={'Content-Type':MIME[path.extname(name).slice(1).toLowerCase()]||'application/octet-stream','Content-Length':end-start+1,'Accept-Ranges':'bytes','Cache-Control':(name.startsWith('t_')?'private, max-age=2592000':'private, max-age=86400')};if(status===206)headers['Content-Range']=`bytes ${start}-${end}/${stat.size}`;
      res.writeHead(status,headers);if(method==='HEAD')return res.end();return fs.createReadStream(file,{start,end}).pipe(res);
    }
    if (p === '/api/household/trash' && method==='GET') return send(res,200,JSON.stringify({items:household.trash.filter(x=>x.userId===user.id || (user.role==='admin' && x.scope==='shared')).map(({stored,...x})=>x)}),MIME.json);
    // Unshare: remove items from the Shared library. Only the person who shared an item (or the administrator) may do this.
    // The personal copy is untouched. If nothing else shows the item any more, its files go to the trash, like a shared delete.
    if (p === '/api/household/unshare' && method==='POST') {
      await assertStorageReady();
      const body=JSON.parse((await readBody(req,1024*1024)).toString('utf8'));
      const ids=new Set(Array.isArray(body&&body.ids)?body.ids.filter(x=>typeof x==='string'&&/^[a-z0-9]{8,64}$/i.test(x)):[]);
      if(!ids.size) return send(res,400,'choose at least one item to unshare');
      const mine=household.shared.items.filter(x=>x&&ids.has(x.id)&&(x.ownerId===user.id||user.role==='admin'));
      if(!mine.length) return send(res,404,'none of those items is in the shared library, or you did not share them');
      const unshared=[], trashed=[];
      for(const item of mine){
        const ownerId=item.ownerId||user.id;
        const stillShown=(household.personal[ownerId]?.items||[]).some(x=>x&&x.id===item.id);
        household.shared={items:household.shared.items.filter(x=>!(x&&x.id===item.id))};
        unshared.push(item.id);
        if(stillShown) continue;
        const original=`o_${item.id}.${item.ext}`, names=[original,...(item.th?[`t_${item.id}.jpg`]:[])];
        if(!household.assetOwners[original]) continue;
        const moved=[];
        try { for(const name of names){ const stored=`${Date.now()}_${crypto.randomBytes(5).toString('hex')}_${name}`, originalPath=relativeMediaPath(name); try{ await fsp.rename(path.join(mediaDir(),originalPath),path.join(trashDir(),stored)); moved.push({name,stored,originalPath}); }catch(e){ if(e.code!=='ENOENT') throw e; } } }
        catch(e){ for(const x of moved){ const dest=path.join(mediaDir(),x.originalPath||x.name); await fsp.mkdir(path.dirname(dest),{recursive:true}); await fsp.rename(path.join(trashDir(),x.stored),dest).catch(()=>{}); } throw e; }
        for(const f of moved) delete household.assetOwners[f.name];
        household.trash.push({id:newId(),item,files:moved,userId:ownerId,scope:'shared',deleted:Date.now()});
        trashed.push(item.id);
      }
      await saveHouse();
      return send(res,200,JSON.stringify({unshared,trashed}),MIME.json,{'Cache-Control':'no-store'});
    }
    if (p === '/api/household/trash-item' && method==='POST') {
      await assertStorageReady();
      const body=JSON.parse((await readBody(req,16384)).toString('utf8')), item=body.item;
      if(!item||typeof item.id!=='string'||! /^[a-z0-9]{8,64}$/i.test(item.id)||typeof item.ext!=='string'||! /^[a-z0-9]{1,5}$/i.test(item.ext)) return send(res,400,'invalid item');
      const original=`o_${item.id}.${item.ext}`, thumb=`t_${item.id}.jpg`, names=[original,...(item.th?[thumb]:[])];
      const owner=lib==='shared'?(item.ownerId||user.id):user.id;
      const originalName=`o_${item.id}.${item.ext}`;const ownership=household.assetOwners[originalName];
      if(!ownership || (ownership.userId!==user.id && !(lib==='shared' && user.role==='admin'))) return send(res,403,'you do not own this media');
      // Deleting from Shared keeps any Personal copy (and its files). Deleting from Personal removes it from Shared too.
      const stillShown=lib==='shared' && (household.personal[owner]?.items||[]).some(x=>x&&x.id===item.id);
      if(lib==='shared' && owner!==user.id && user.role!=='admin') return send(res,403,'cannot trash another member\'s item');
      const moved=[];
      // Take the item out of THIS library now (and out of Shared too when deleting from Personal).
      if(lib==='shared') household.shared={items:household.shared.items.filter(x=>!(x&&x.id===item.id))};
      else {
        household.personal[user.id]={items:(household.personal[user.id]?.items||[]).filter(x=>!(x&&x.id===item.id))};
        household.shared={items:household.shared.items.filter(x=>!(x&&x.id===item.id))};
      }
      if(stillShown){ household.trash.push({id:newId(),item,files:[],userId:user.id,scope:lib,deleted:Date.now()}); await saveHouse(); return send(res,200,'{}',MIME.json); }
      try { for(const name of names){const stored=`${Date.now()}_${crypto.randomBytes(5).toString('hex')}_${name}`, originalPath=relativeMediaPath(name);try{await fsp.rename(path.join(mediaDir(),originalPath),path.join(trashDir(),stored));moved.push({name,stored,originalPath});}catch(e){if(e.code!=='ENOENT')throw e;}} }
      catch(e){for(const x of moved){const dest=path.join(mediaDir(),x.originalPath||x.name);await fsp.mkdir(path.dirname(dest),{recursive:true});await fsp.rename(path.join(trashDir(),x.stored),dest).catch(()=>{});}throw e;}
      for(const f of moved)delete household.assetOwners[f.name];household.trash.push({id:newId(),item,files:moved,userId:user.id,scope:lib,deleted:Date.now()});await saveHouse();return send(res,200,'{}',MIME.json);
    }
    if (p === '/api/household/trash-delete' && method==='POST') {
      await assertStorageReady();
      const body=JSON.parse((await readBody(req,8192)).toString('utf8'));
      const canManage=x=>x.userId===user.id || (user.role==='admin' && x.scope==='shared');
      const targets=body.all===true?household.trash.filter(canManage):household.trash.filter(x=>x.id===body.id && canManage(x));
      if(!targets.length) return send(res,404,'trash item not found');
      for(const entry of targets){
        const storedFiles=Array.isArray(entry.files)?entry.files.map(f=>f.stored).filter(Boolean):(entry.stored?[entry.stored]:[]);
        for(const stored of storedFiles) await fsp.rm(path.join(trashDir(),path.basename(stored)),{force:true});
      }
      const ids=new Set(targets.map(x=>x.id));
      household.trash=household.trash.filter(x=>!ids.has(x.id));
      await saveHouse();
      return send(res,200,JSON.stringify({deleted:targets.length}),MIME.json);
    }
    if (p === '/api/household/restore' && method==='POST') {
      await assertStorageReady();
      const body=JSON.parse((await readBody(req,8192)).toString('utf8')), entry=household.trash.find(x=>x.id===body.id && (x.userId===user.id || (user.role==='admin' && x.scope==='shared')));
      if(!entry) return send(res,404,'trash item not found');
      const occupied=new Set([...referencedNames('personal',user.id),...referencedNames('shared',user.id)]);
      if(entry.files.some(x=>occupied.has(x.name))) return send(res,409,'a file with this identifier already exists');
      if(!entry.files.length){ try{ await fsp.access(mediaFile(`o_${entry.item.id}.${entry.item.ext}`)); }catch(e){ return send(res,409,'The original file was deleted, so this item cannot be restored.'); } }
      for(const f of entry.files) { await fsp.rename(path.join(trashDir(),f.stored),path.join(mediaDir(),f.name)); household.assetOwners[f.name]={scope:entry.scope,userId:entry.userId}; }
      if(entry.scope==='shared' && !entry.item.ownerId)entry.item.ownerId=entry.userId;
      const target=entry.scope==='shared'?household.shared:(household.personal[entry.userId]||{items:[]});
      if(!target.items.some(x=>x.id===entry.item.id))target.items.push(entry.item);
      if(entry.scope==='shared')household.shared=target;else household.personal[entry.userId]=target;
      household.trash=household.trash.filter(x=>x.id!==entry.id);await saveHouse();return send(res,200,'{}',MIME.json);
    }
    return send(res,404,'not found');
  }
  return null;
}

const MIME = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  wasm: 'application/wasm', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', m4v: 'video/mp4',
  mov: 'video/quicktime', webm: 'video/webm', ttf: 'font/ttf',
  webmanifest: 'application/manifest+json', json: 'application/json; charset=utf-8', svg: 'image/svg+xml'
};
const NAME = /^[a-z]_[a-z0-9]+\.[a-z0-9]{1,5}$/i;
// ---- HEIC/HEIF photos: converted to JPEG on the fly for browsers that cannot show them. Kept in memory only, never on disk. ----
const HEIC_SCRIPT=path.join(__dirname,'heic_jpeg.py');
const heicCache=new Map(); let heicBytes=0; let heicWarned=false; const HEIC_CACHE_MAX=256*1024*1024;
const isHeicName=n=>/\.(heic|heif)$/i.test(String(n||''));
const findItemById=id=>{for(const u of Object.values(household.personal||{})){const x=(u.items||[]).find(i=>i&&i.id===id);if(x)return x}return (household.shared?.items||[]).find(i=>i&&i.id===id)||null};
function heicToJpeg(file,side){
  return new Promise(async(resolve,reject)=>{
    const st=await fsp.stat(file).catch(()=>null); if(!st) return reject(Object.assign(new Error('not found'),{code:'NOTFOUND'}));
    const key=`${file}|${st.mtimeMs}|${st.size}|${side}`;
    if(heicCache.has(key)) return resolve(heicCache.get(key));
    const candidates=process.platform==='win32'?['py','python']:['python3','python'];
    const attempt=i=>{
      const bin=candidates[i], args=bin==='py'?['-3',HEIC_SCRIPT,file,String(side)]:[HEIC_SCRIPT,file,String(side)];
      require('node:child_process').execFile(bin,args,{encoding:'buffer',timeout:60000,maxBuffer:128*1024*1024,windowsHide:true},(err,stdout,stderr)=>{
        if(err&&i+1<candidates.length) return attempt(i+1);
        if(err){
          const msg=String(stderr||'');
          const missing=err.code==='ENOENT'||err.code===3||/pillow_heif|No module named/i.test(msg);
          if(missing&&!heicWarned){heicWarned=true;console.warn('\nHEIC photos: this computer cannot convert them for display.\n  Fix: open Command Prompt and run  py -m pip install pillow-heif  (or  python -m pip install pillow-heif), then restart BlocStash.\n');}
          return reject(Object.assign(new Error(missing?'HEIC preview needs the pillow-heif Python package. Run: pip install pillow-heif':'This photo could not be converted for preview'),{code:missing?'HEIC_UNAVAILABLE':'HEIC_FAILED'}));
        }
        heicCache.set(key,stdout); heicBytes+=stdout.length;
        while(heicBytes>HEIC_CACHE_MAX){const k=heicCache.keys().next().value;heicBytes-=heicCache.get(k).length;heicCache.delete(k)}
        resolve(stdout);
      });
    };
    attempt(0);
  });
}

const lan = () => Object.values(os.networkInterfaces()).flat().filter(x => x && x.family === 'IPv4' && !x.internal).map(x => x.address);
const isChromeOSLinux = process.platform === 'linux' && (fs.existsSync('/dev/.cros_milestone') || fs.existsSync('/etc/apt/sources.list.d/cros.list'));
// The ChromeOS Linux container sits on an internal network (100.115.x.x / 100.114.x.x) that phones cannot reach.
// ---- Optional remote access over Tailscale (https://tailscale.com) ----
const isCgnat = a => { const p = String(a).split('.').map(Number); return p[0] === 100 && p[1] >= 64 && p[1] <= 127; };
// IPv4 addresses on a Tailscale interface (Linux "tailscale0", Windows "Tailscale", macOS "utunN").
function tsInterfaceAddrs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const i of list || []) {
    if (!i || i.family !== 'IPv4' || i.internal || !isCgnat(i.address)) continue;
    if (isChromeOSLinux && /^100\.11[45]\./.test(i.address)) continue;   // ChromeOS Linux container network, not Tailscale
    if (/tailscale/i.test(name) || /^utun\d+$/.test(name)) out.push(i.address);
  }
  return out;
}
// Home network addresses only: no ChromeOS container address, no Tailscale address.
// Virtual and VPN adapters (WSL, Hyper-V, Docker, VirtualBox, VMware, Tailscale, VPNs) are not reachable from a phone.
const VIRTUAL_IF = /vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|Loopback|Bluetooth|Tailscale|vpn|utun\d|^tun\d|^tap\d|^br-|^veth|^virbr/i;
const REAL_IF = /^(wi-?fi|wlan|wireless|ethernet|lan)\b/i;
// Home network addresses a phone on the same Wi-Fi can reach, best first: a real Wi-Fi or Ethernet adapter on a
// home range (192.168.x.x, then 10.x.x.x) before anything else. Self-assigned 169.254.x.x addresses are never offered.
const phoneAddresses = () => lanReachable();
const lanReachable = () => {
  const ts = new Set(tsInterfaceAddrs()), rows = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const i of list || []) {
    if (!i || i.family !== 'IPv4' || i.internal) continue;
    const a = i.address;
    if (ts.has(a) || a.startsWith('169.254.') || VIRTUAL_IF.test(name)) continue;
    if (isChromeOSLinux && /^100\.11[45]\./.test(a)) continue;
    const range = /^192\.168\./.test(a) ? 0 : /^10\./.test(a) ? 1 : 2;
    rows.push({ a, score: (REAL_IF.test(name) ? 0 : 10) + range });
  }
  return rows.sort((x, y) => x.score - y.score).map(r => r.a);
};
let tsCache = { at: 0, value: null };
async function tailscaleInfo(force = false) {
  if (!force && tsCache.value && Date.now() - tsCache.at < 30000) return tsCache.value;
  const addresses = tsInterfaceAddrs();
  let dnsName = '';
  if (addresses.length) {
    const bins = process.platform === 'darwin' ? ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'] : ['tailscale'];
    for (const bin of bins) {
      dnsName = await new Promise(resolve => execFile(bin, ['status', '--json'], { timeout: 3000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
        try { resolve(err ? '' : String(JSON.parse(out).Self.DNSName || '').replace(/\.$/, '')); } catch { resolve(''); }
      }));
      if (dnsName) break;
    }
  }
  tsCache = { at: Date.now(), value: { addresses, dnsName } };
  return tsCache.value;
}
const PROTO = E.STASH_CERT && E.STASH_KEY ? 'https' : 'http';
// Address phones should use in invitations. STASH_PUBLIC_HOST (e.g. 192.168.1.50:8787) overrides everything;
// otherwise a localhost browser falls back to the PC's LAN address so the QR code works on phones.
function inviteHost(req) {
  if (E.STASH_PUBLIC_HOST) return E.STASH_PUBLIC_HOST;
  const host = req.headers.host || `localhost:${PORT}`;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) { const a = lanReachable()[0]; if (a) return `${a}:${PORT}`; }
  return host;
}
// Full base URL (scheme + host) that an invited person should use. One address for everyone, at home and away:
// STASH_PUBLIC_URL, else a Tailscale HTTPS address they browsed to, else STASH_PUBLIC_HOST or this PC's Tailscale
// address when remote access is set up, else the home network address.
async function inviteBase(req) {
  if (E.STASH_PUBLIC_URL) return String(E.STASH_PUBLIC_URL).replace(/\/+$/, '');
  const host = req.headers.host || '';
  // Behind a local HTTPS proxy such as `tailscale serve`, the browser address is https even though this server sees http.
  if (loopback(req) && /\.ts\.net(:\d+)?$/i.test(host)) return `https://${host}`;
  if (E.STASH_PUBLIC_HOST) return `${PROTO}://${E.STASH_PUBLIC_HOST}`;
  const ts = await tailscaleInfo();
  if (ts.addresses.length) return `${PROTO}://${ts.addresses[0]}:${PORT}`;
  return `${PROTO}://${inviteHost(req)}`;
}
const loopback = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const send = (res, code, body = '', type = 'text/plain; charset=utf-8', extra = {}) => {
  if (res.headersSent) return res.destroy();
  res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
};
const authOK = value => {
  const a = Buffer.from(String(value || ''));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const html = value => String(value).replace(/[&<>\"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' })[c]);
const pairPage = () => {
  const tokenForUrl = encodeURIComponent(TOKEN);
  const tokenHtml = html(TOKEN);
  const urls = lan().map(a => `http://${a}:${PORT}/#t=${tokenForUrl}`);
  const safeUrls = JSON.stringify(urls).replace(/</g, '\\u003c');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Open BlocStash</title>
  <body style="font:16px/1.5 system-ui;max-width:560px;margin:40px auto;padding:0 20px"><h1>Open BlocStash on your phone</h1>
  <p>Connect your phone to the same Wi-Fi, then scan a QR code with its camera.</p><div id="q"></div>
  <p>${urls.length ? 'Or enter the address and token manually:' : 'No local network address found. Connect this computer to Wi-Fi or Ethernet.'}</p>
  <p>Token: <b style="font-size:20px;letter-spacing:.05em">${tokenHtml}</b></p><p><a href="http://localhost:${PORT}/#t=${tokenForUrl}">Open BlocStash on this computer</a></p>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
  <script>${safeUrls}.forEach(u=>{const d=document.createElement('div');d.style.margin='18px 0';document.getElementById('q').append(d);new QRCode(d,{text:u,width:220,height:220});const p=document.createElement('p');p.textContent=u.split('#')[0];d.append(p)})</script>`;
};

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', undefined, { Allow: 'GET, HEAD' });
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return send(res, 400, 'bad path'); }
  const relative = path.posix.normalize('/' + decoded).replace(/^\/+/, '');
  const file = path.resolve(APP, relative || 'index.html');
  if (file !== APP && !file.startsWith(APP + path.sep)) return send(res, 403, 'forbidden');
  let stat;
  try { stat = await fsp.stat(file); } catch { return send(res, 404, 'not found'); }
  if (!stat.isFile()) return send(res, 404, 'not found');
  const ext = path.extname(file).slice(1).toLowerCase();
  const cache = ext === 'html' ? 'no-cache' : 'public, max-age=86400';
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size,
    'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin'
  });
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function handle(req, res) {
  const origin = req.headers.origin;
  const configuredOrigin = ORIGIN && ORIGIN !== '*' ? String(ORIGIN).replace(/\/$/, '') : '';
  // Same-origin is the default. Cross-origin access is opt-in via STASH_ORIGIN.
  if (configuredOrigin && origin === configuredOrigin) {
    res.setHeader('Access-Control-Allow-Origin', configuredOrigin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,Range');
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,DELETE,OPTIONS');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (req.url && req.url.startsWith('/api/')) { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Pragma', 'no-cache'); }
  if (secureRequest(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  if (req.method === 'OPTIONS') {
    if (!configuredOrigin || origin !== configuredOrigin) return send(res, 403, 'cross-origin access is disabled');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    return send(res, 204);
  }

  let url;
  try { url = new URL(req.url, 'http://stash.local'); } catch { return send(res, 400, 'bad url'); }
  if (url.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(req.method)) {
    const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (fetchSite === 'cross-site') return send(res,403,'cross-site request blocked');
    if (origin) {
      let originHost = ''; try { originHost = new URL(origin).host.toLowerCase(); } catch {}
      if (!originHost || (originHost !== String(req.headers.host || '').toLowerCase() && origin !== configuredOrigin)) return send(res,403,'cross-origin request blocked');
    }
  }
  if (!url.pathname.startsWith('/api/')) {
    if (url.pathname === '/pair') return loopback(req)
      ? (household.users.length ? send(res,200,'<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>BlocStash pairing</title><main style=\"font:16px system-ui;max-width:560px;margin:40px auto;padding:20px\"><h1>BlocStash household</h1><p>Sign in to BlocStash on this computer, then choose Household → Invite member. Invitations are now account-based.</p><a href=\"/\">Open BlocStash</a></main>','text/html; charset=utf-8',{'Cache-Control':'no-store'}) : send(res, 200, pairPage(), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' }))
      : send(res, 403, 'Open this page on the computer running BlocStash.');
    return serveStatic(req, res, url.pathname);
  }

  if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/household/')) {
    const result = await householdApi(req,res,url); if (result !== null) return result;
  }

  if (household.users.length && (url.pathname === '/api/index' || url.pathname.startsWith('/api/f/'))) return send(res,410,'legacy shared-token API disabled; use household accounts');

  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const queryToken = url.searchParams.get('t');
  if (!authOK(bearer || queryToken)) return send(res, 401, 'unauthorized');

  if (url.pathname === '/api/ping' && req.method === 'GET') return send(res, 200, '{"ok":true}', MIME.json, { 'Cache-Control': 'no-store' });
  if (url.pathname === '/api/index') {
    if (req.method === 'GET') {
      try {
        const data = await fsp.readFile(IDX);
        return send(res, 200, data, MIME.json, { 'Cache-Control': 'no-store' });
      } catch (err) {
        if (err.code === 'ENOENT') return send(res, 200, '{"items":[]}', MIME.json, { 'Cache-Control': 'no-store' });
        throw err;
      }
    }
    if (req.method === 'PUT') {
      const body = await readBody(req, MAX_INDEX_BYTES);
      let parsed;
      try { parsed = JSON.parse(body.toString('utf8')); } catch { return send(res, 400, 'invalid json'); }
      if (!parsed || !Array.isArray(parsed.items)) return send(res, 400, 'index must contain an items array');
      const temp = `${IDX}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      try { await fsp.writeFile(temp, body, { flag: 'wx', mode: 0o600 }); await fsp.rename(temp, IDX); }
      catch (err) { await fsp.rm(temp, { force: true }).catch(() => {}); throw err; }
      return send(res, 200, '{}', MIME.json);
    }
    return send(res, 405, 'method not allowed', undefined, { Allow: 'GET, PUT' });
  }

  const match = url.pathname.match(/^\/api\/f\/([^/]+)$/);
  if (!match || !NAME.test(match[1])) return send(res, 404, 'not found');
  const fileName = match[1];
  const file = path.join(FILES, fileName);
  if (req.method === 'PUT') {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) return send(res, 413, 'file too large');
    const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.part`;
    let received = 0;
    const limiter = new Transform({ transform(chunk, enc, cb) {
      received += chunk.length;
      cb(received > MAX_FILE_BYTES ? Object.assign(new Error('file too large'), { statusCode: 413 }) : null, chunk);
    }});
    try {
      await pipeline(req, limiter, fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
      await fsp.rename(temp, file);
      return send(res, 201, '{}', MIME.json);
    } catch (err) {
      await fsp.rm(temp, { force: true }).catch(() => {});
      if (err.statusCode === 413) return send(res, 413, 'file too large');
      if (req.aborted || res.destroyed) return;
      throw err;
    }
  }
  if (req.method === 'DELETE') {
    try { await fsp.unlink(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    return send(res, 200, '{}', MIME.json);
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    let stat;
    try { stat = await fsp.stat(file); } catch { return send(res, 404, 'not found'); }
    let start = 0, end = stat.size - 1, status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m || (!m[1] && !m[2]) || stat.size === 0) return send(res, 416, '', undefined, { 'Content-Range': `bytes */${stat.size}` });
      if (!m[1]) { const suffix = Number(m[2]); start = Math.max(0, stat.size - suffix); }
      else { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= stat.size) return send(res, 416, '', undefined, { 'Content-Range': `bytes */${stat.size}` });
      status = 206;
    }
    const headers = {
      'Content-Type': MIME[path.extname(fileName).slice(1).toLowerCase()] || 'application/octet-stream',
      'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff'
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    if (url.searchParams.has('dl')) headers['Content-Disposition'] = 'attachment';
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }
  return send(res, 405, 'method not allowed', undefined, { Allow: 'GET, HEAD, PUT, DELETE' });
}

const server = E.STASH_CERT && E.STASH_KEY
  ? https.createServer({ cert: fs.readFileSync(E.STASH_CERT), key: fs.readFileSync(E.STASH_KEY) }, (req, res) => run(req, res))
  : http.createServer((req, res) => run(req, res));
async function run(req, res) {
  try { await handle(req, res); }
  catch (err) {
    if (res.headersSent || res.destroyed) return res.destroy();
    const code = err.statusCode || 500;
    if (code >= 500) console.error('Request failed:', err.message);
    send(res, code, code === 413 ? 'request too large' : 'request failed');
  }
}
server.requestTimeout = 30 * 60 * 1000;
server.headersTimeout = 60 * 1000;
// ---- Big "keep this window open" warning shown at startup ----
const BIG_FONT = {
  D: ['####.', '#...#', '#...#', '#...#', '####.'], O: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#'], T: ['#####', '..#..', '..#..', '..#..', '..#..'],
  C: ['.####', '#....', '#....', '#....', '.####'], L: ['#....', '#....', '#....', '#....', '#####'],
  S: ['.####', '#....', '.###.', '....#', '####.'], E: ['#####', '#....', '####.', '#....', '#####'],
  B: ['####.', '#...#', '####.', '#...#', '####.'], A: ['.###.', '#...#', '#####', '#...#', '#...#'],
  H: ['#...#', '#...#', '#####', '#...#', '#...#'], R: ['####.', '#...#', '####.', '#..#.', '#...#'],
  V: ['#...#', '#...#', '#...#', '.#.#.', '..#..']
};
function bigText(word, color = null) {
  const rows = ['', '', '', '', ''];
  for (const ch of word) for (let r = 0; r < 5; r++) {
    rows[r] += ch === ' ' ? '   ' : (color ? `\x1b[1;34m${BIG_FONT[ch][r].replace(/\./g, ' ')}\x1b[0m` : BIG_FONT[ch][r].replace(/\./g, ' ')) + ' ';
  }
  return rows.map(x => x.trimEnd());
}
// Compact on purpose: the whole startup screen must fit the default console window (about 30 rows x 120 columns).
function titleBanner() {
  const color = process.stdout.isTTY && !process.env.NO_COLOR, cyan = x => color ? `\x1b[1;36m${x}\x1b[0m` : x;
  const wide = !process.stdout.columns || process.stdout.columns >= 100;     // one 93-column line, or two lines for narrow consoles
  const rows = (wide ? [bigText('BLOCSTASH SERVER', '#3ad9ff')] : [bigText('BLOCSTASH', '#3ad9ff'), bigText('SERVER', '#3ad9ff')]).flatMap((r, i) => i ? ['', ...r] : r);
  return [...rows.map(x => cyan('  ' + x)), ''].join('\n');
}
function keepOpenWarning() {
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  const red = x => color ? `\x1b[1;31m${x}\x1b[0m` : x, yellow = x => color ? `\x1b[1;33m${x}\x1b[0m` : x;
  const bar = '='.repeat(72);
  return ['', red(bar), ...bigText('DO NOT CLOSE').map(x => red('  ' + x)),
    yellow(' KEEP THIS WINDOW OPEN WHILE YOU USE BLOCSTASH'),
    ' Closing it stops the server. Uploads and gallery browsing need it running.',
    ' Minimise it instead. To stop on purpose, press Ctrl+C.',
    red(bar)].join('\n');
}
process.title = 'BlocStash server - DO NOT CLOSE THIS WINDOW';

// ---- Gallery repair helpers
let repairRunning = false;
const REPAIR_EXT = /^(jpe?g|png|gif|webp|heic|heif|avif|mp4|mov|m4v|webm|3gp)$/i;
const isVideoExt = e => /^(mp4|mov|m4v|webm|3gp)$/i.test(e);
async function walkMedia(dir, out, depth) {
  if (depth > 8 || out.length > 200000) return;
  let entries; try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue; // thumbnails, trash and temporary files are hidden
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walkMedia(full, out, depth + 1);
    else if (e.isFile() && !/\.part$/i.test(e.name) && REPAIR_EXT.test(path.extname(e.name).slice(1))) out.push(full);
  }
}
// lost: originals the server received and recorded but that no library lists.
// unlisted: media files in the storage folder that the server has no record of.
const EXIF_SCRIPT = path.join(__dirname, 'exif_gps.py');
function readExifBatch(paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return Promise.resolve(new Map());
  return new Promise(resolve => {
    const candidates = process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python'];
    const attempt = i => {
      const bin = candidates[i], args = bin === 'py' ? ['-3', EXIF_SCRIPT] : [EXIF_SCRIPT];
      const child = require('node:child_process').execFile(bin, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
        if (err && i + 1 < candidates.length) return attempt(i + 1);
        const map = new Map();
        if (!err && stdout) {
          for (const line of stdout.split(/\r?\n/)) {
            if (!line) continue;
            try { const row = JSON.parse(line); if (row && row.path) map.set(row.path, row) } catch { }
          }
        }
        resolve(map);
      });
      child.stdin.end(unique.join('\n') + '\n');
    };
    attempt(0);
  });
}
async function repairScan() {
  const listed = new Set(), missingById = new Map();
  const note = it => {
    if (!it || !it.id) return;
    listed.add(it.id);
    if (it.kind === 'image' && it.lat == null && !it.geoChecked && it.ext) {
      let g = missingById.get(it.id);
      if (!g) { g = { id: it.id, ext: it.ext, items: [] }; missingById.set(it.id, g) }
      g.items.push(it);
    }
  };
  for (const u of Object.values(household.personal || {})) for (const it of (u.items || [])) note(it);
  for (const it of (household.shared?.items || [])) note(it);
  for (const t of household.trash || []) if (t.item && t.item.id) listed.add(t.item.id);
  const trashedNames = new Set((household.trash || []).map(t => t.name).filter(Boolean));
  const registeredPaths = new Set(), lost = [];
  for (const [name, owner] of Object.entries(household.assetOwners || {})) {
    const rel = owner?.storedPath || name;
    if (rel) registeredPaths.add(path.normalize(rel));
    const m = /^o_([a-z0-9]{8,64})\.([a-z0-9]{1,5})$/i.exec(name);
    if (!m || !owner || listed.has(m[1]) || trashedNames.has(name)) continue;
    const st = await fsp.stat(path.join(mediaDir(), rel)).catch(() => null);
    if (st && st.isFile()) lost.push({ id: m[1], ext: m[2].toLowerCase(), owner, rel, size: st.size, mtime: st.mtimeMs });
  }
  const files = []; await walkMedia(mediaDir(), files, 0);
  const unlisted = [];
  for (const f of files) { const rel = path.normalize(path.relative(mediaDir(), f)); if (!registeredPaths.has(rel)) unlisted.push(rel) }
  const missingGeo = [];
  for (const g of missingById.values()) {
    const full = mediaFile(`o_${g.id}.${g.ext}`);
    const st = await fsp.stat(full).catch(() => null);
    if (st && st.isFile()) missingGeo.push({ ...g, full });
  }
  return { lost, unlisted, missingGeo };
}
const takenFromPath = (rel, mtime) => {
  const m = /(\d{4})[\\/](\d{1,2})[\\/][^\\/]+$/.exec(rel);
  if (!m) return mtime;
  const y = +m[1], mo = +m[2], d = new Date(mtime);
  return d.getFullYear() === y && d.getMonth() + 1 === mo ? mtime : new Date(y, mo - 1, 15, 12).getTime();
};
async function repairApply(admin) {
  const scan = await repairScan();
  if (!scan.lost.length && !scan.unlisted.length && !scan.missingGeo.length) return { restored: 0, adopted: 0, located: 0 };
  await fsp.copyFile(HOUSE, `${HOUSE}.before-repair-${Date.now()}`).catch(() => { });
  const exifPaths = [
    ...scan.lost.filter(l => !isVideoExt(l.ext)).map(l => path.join(mediaDir(), l.rel || l.owner.storedPath || `o_${l.id}.${l.ext}`)),
    ...scan.unlisted.filter(rel => !isVideoExt(path.extname(rel).slice(1))).map(rel => path.join(mediaDir(), rel)),
    ...scan.missingGeo.map(g => g.full)
  ];
  const exifMap = await readExifBatch(exifPaths);
  let restored = 0, adopted = 0, located = 0;
  const put = (owner, item) => {
    if (owner.scope === 'shared') { item.ownerId = owner.userId; (household.shared ||= { items: [] }).items.push(item) }
    else (household.personal[owner.userId] ||= { items: [] }).items.push(item);
  };
  for (const l of scan.lost) {
    const rel = l.rel || l.owner.storedPath || `o_${l.id}.${l.ext}`, name = path.basename(rel).replace(/__[a-z0-9]{12}(\.[a-z0-9]+)$/i, '$1');
    const thumbName = `t_${l.id}.jpg`, thumb = household.assetOwners[thumbName];
    const hasThumb = !!(thumb && await fsp.stat(path.join(mediaDir(), thumb.storedPath || thumbName)).then(() => true, () => false));
    const ex = exifMap.get(path.join(mediaDir(), rel));
    const item = { id: l.id, ext: l.ext, name, kind: isVideoExt(l.ext) ? 'video' : 'image', size: l.size, taken: ex?.taken || takenFromPath(rel, l.mtime), th: hasThumb, album: '', added: Date.now() };
    if (ex?.lat != null && ex?.lng != null) { item.lat = ex.lat; item.lng = ex.lng }
    if (ex) item.geoChecked = true;
    put(l.owner, item);
    restored++;
  }
  for (const rel of scan.unlisted) {
    const ext = path.extname(rel).slice(1).toLowerCase();
    if (!/^[a-z0-9]{1,5}$/.test(ext)) continue;
    const full = path.join(mediaDir(), rel);
    const st = await fsp.stat(full).catch(() => null); if (!st || !st.isFile()) continue;
    const seg = (/^users[\\/]([^\\/]+)[\\/]/.exec(rel) || [])[1];
    const owner = (seg && (household.users || []).find(u => safeFolder(u.username) === seg)) || admin;
    const id = newId(), name = path.basename(rel);
    const ex = exifMap.get(full);
    const item = { id, ext, name: name.slice(0, 500), kind: isVideoExt(ext) ? 'video' : 'image', size: st.size, taken: ex?.taken || takenFromPath(rel, st.mtimeMs), th: false, album: '', added: Date.now() };
    if (ex?.lat != null && ex?.lng != null) { item.lat = ex.lat; item.lng = ex.lng }
    if (ex) item.geoChecked = true;
    household.assetOwners[`o_${id}.${ext}`] = { scope: 'personal', userId: owner.id, storedPath: rel };
    put({ scope: 'personal', userId: owner.id }, item);
    adopted++;
  }
  for (const g of scan.missingGeo) {
    const ex = exifMap.get(g.full);
    if (!ex) continue;
    let found = false;
    for (const it of g.items) {
      it.geoChecked = true;
      if (ex.lat != null && ex.lng != null) { it.lat = ex.lat; it.lng = ex.lng; found = true }
    }
    if (found) located++;
  }
  await saveHouse();
  return { restored, adopted, located };
}

// ---- Thumbnails: made once, saved to disk, shared by scrolling requests and the background job.
// At most two conversions run at a time. Requests from scrolling go ahead of the background job.
const thumbInflight = new Map(), thumbFailed = new Set(); let thumbRunning = false, thumbsDone = 0, thumbWarned = false, thumbSaveTimer = null;
let convertActive = 0; const convertWait = [];
const CONVERT_SLOTS = Math.max(2, Math.min(6, (os.cpus().length || 4) - 1)); // thumbnails are made in parallel, up to six at a time
async function withConvertSlot(fn, urgent) {
  if (convertActive >= CONVERT_SLOTS) await new Promise(r => { if (urgent) convertWait.unshift(r); else convertWait.push(r) });
  convertActive++;
  try { return await fn() }
  finally { convertActive--; const wake = convertWait.shift(); if (wake) wake() }
}
function saveThumbsSoon() { if (!thumbSaveTimer) thumbSaveTimer = setTimeout(() => { thumbSaveTimer = null; saveHouse().catch(() => { }) }, 2000) }
// Returns the JPEG bytes of the thumbnail for one photo, creating and saving it when it does not exist yet.
function makeThumb(it, urgent) {
  if (thumbInflight.has(it.id)) return thumbInflight.get(it.id);
  const name = `t_${it.id}.jpg`, originalName = `o_${it.id}.${it.ext}`;
  const job = (async () => {
    const owner = household.assetOwners[originalName];
    if (!owner) throw Object.assign(new Error('original is not registered'), { code: 'NOTFOUND' });
    const buf = await withConvertSlot(() => heicToJpeg(mediaFile(originalName), 480), urgent);
    const storedPath = path.join(path.dirname(relativeMediaPath(originalName)), name);
    const file = path.join(mediaDir(), storedPath);
    const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.part`;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(tmp, buf, { mode: 0o600 }); await fsp.rename(tmp, file);
    household.assetOwners[name] = { scope: owner.scope, userId: owner.userId, storedPath };
    it.th = true; thumbsDone++; saveThumbsSoon();
    return buf;
  })().catch(e => { thumbFailed.add(it.id); if (!thumbWarned && e.code !== 'NOTFOUND') { thumbWarned = true; console.warn(`Thumbnails: could not make one for ${it.name || it.id} (${e.message}). Check that Python and Pillow are installed.`) } throw e })
    .finally(() => thumbInflight.delete(it.id));
  thumbInflight.set(it.id, job);
  return job;
}
// 240 px grid thumbnails (s_<id>.jpg): made once from the 480 px thumbnail and kept next to it.
const smallInflight = new Map(), smallFailed = new Set();
function makeSmallThumb(it, small, dir) {
  if (smallInflight.has(small)) return smallInflight.get(small);
  const job = (async () => {
    const t480 = mediaFile(`t_${it.id}.jpg`);
    if (!(await fsp.stat(t480).then(() => true, () => false))) {
      // Videos have no thumbnail on this computer to start from, so they are not converted.
      if (it.kind !== 'image') throw Object.assign(new Error('no thumbnail'), { code: 'NOTFOUND' });
      await makeThumb(it, true);
    }
    const buf = await withConvertSlot(() => heicToJpeg(t480, 240), true);
    const tmp = `${small}.${crypto.randomBytes(6).toString('hex')}.part`;
    await fsp.writeFile(tmp, buf, { mode: 0o600 }); await fsp.rename(tmp, small);
  })().catch(e => { smallFailed.add(small); throw e }).finally(() => smallInflight.delete(small));
  smallInflight.set(small, job);
  return job;
}
const thumbItems = () => {
  const out = [];
  const take = it => { if (it && it.kind === 'image' && !it.th && it.id && it.ext && !thumbFailed.has(it.id)) out.push(it) };
  for (const u of Object.values(household.personal || {})) for (const it of (u.items || [])) take(it);
  for (const it of (household.shared?.items || [])) take(it);
  return out;
};
function kickThumbs() { if (thumbRunning) return; thumbRunning = true; setImmediate(thumbLoop) }
async function thumbLoop() {
  try {
    for (;;) {
      // Newest photos first: they are the ones at the top of the gallery.
      const batch = thumbItems().sort((a, b) => (b.taken || b.added || 0) - (a.taken || a.added || 0));
      if (!batch.length) break;
      for (const it of batch) {
        if (it.th || thumbFailed.has(it.id)) continue;
        try { await makeThumb(it, false) } catch { }
        await new Promise(r => setTimeout(r, 20));
      }
    }
  } finally {
    thumbRunning = false;
    saveThumbsSoon();
  }
}

server.listen(PORT, '0.0.0.0', async () => {
  const proto = E.STASH_CERT && E.STASH_KEY ? 'https' : 'http';
  console.log(titleBanner());
  console.log(`BlocStash is running. Photos are stored in: ${DIR}`);
  if (proto === 'http') console.warn('SECURITY: HTTP is not encrypted. Use Tailscale Serve (HTTPS) or configure STASH_CERT and STASH_KEY before using BlocStash on an untrusted network.');
  console.log(`On this computer: ${proto}://localhost:${PORT}`);
  kickThumbs();
  { const phoneAddress = lanReachable()[0];
  if (phoneAddress) console.log(`On your phone: ${proto}://${phoneAddress}:${PORT} (same Wi-Fi)`);
  else console.log('On your phone: no home network address was found. Set STASH_PUBLIC_HOST to this PC\'s address, e.g. 192.168.1.50:8787'); }
  const ts = await tailscaleInfo();
  if (ts.addresses.length) console.log(`Remote (Tailscale): ${proto}://${ts.addresses[0]}:${PORT}${ts.dnsName ? `  or  ${proto}://${ts.dnsName}:${PORT}` : ''}`);
  else console.log('Remote access: install Tailscale on this computer (see README).');
  if (isChromeOSLinux) {
    console.log('\nChromeOS Linux detected. Phones cannot reach this Linux container directly, so:');
    console.log(`  1. Settings > Advanced > Developers > Linux > Port forwarding: add and turn on TCP port ${PORT}.`);
    console.log("  2. Settings > Network > your Wi-Fi network: note the Chromebook's IP address.");
    console.log(`  3. On your phone open ${proto}://<that IP address>:${PORT}`);
    console.log(`  4. Optional: start with STASH_PUBLIC_HOST=<that IP address>:${PORT} so invitation QR codes use it.`);
  }
  console.log(`\nOpen ${proto}://localhost:${PORT} on this computer. Create the household administrator account on first launch.`);
  console.log(`After setup, use Settings → Invite member to invite flatmates.`);
  console.log(keepOpenWarning());
});
