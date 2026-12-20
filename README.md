# BlocStash Household Edition

BlocStash is a local-first household photo and video library. One computer — a [Windows](https://www.microsoft.com/windows) PC, or a [Chromebook](https://www.google.com/chromebook/)/[Linux](https://www.linux.org/) machine — runs the server and stores the original media. Phones, Chromebooks and other computers connect over your home Wi-Fi. No cloud account or Firebase hosting is required for core use.

## Quick start (Windows)

You need a [Windows](https://www.microsoft.com/windows) PC to act as the server (using a [Chromebook](https://www.google.com/chromebook/) or [Linux](https://www.linux.org/) machine instead? See [Chromebook and ChromeOS](#chromebook-and-chromeos)), and phones or other computers on the **same home Wi-Fi**.

> The addresses in the screenshots (such as `192.168.1.42`) are examples. Yours will be different — always use the address your own server prints.

### 1. Start the server

1. Install [Node.js](https://nodejs.org/) 18 or newer. (Optional but recommended: install [Python 3](https://www.python.org/downloads/) so the invitation QR code can be drawn. During setup, tick **Add python.exe to PATH**. Without [Python](https://www.python.org/downloads/) you can still share the invitation link.)
2. Download the latest zip from the [Releases](https://github.com/BlocDigital/BlocStash/releases) page and extract it to a permanent folder, for example `C:\Users\<you>\BlocStash`.
3. Double-click **`start-blocstash.bat`**. A terminal window opens and prints two addresses:

![Terminal showing the localhost address and the phone address](docs/screenshots/01-start-server.png)

- **(1) `On this computer`** – open this address in a browser on the PC.
- **(2) `On your phone`** – the PC's address on your home network. Phones and other computers use this one.

Keep the terminal window open while you use BlocStash. Closing it stops the server.

> **[Windows Firewall](https://learn.microsoft.com/windows/security/operating-system-security/network-security/windows-firewall/):** the first time you start the server, [Windows](https://www.microsoft.com/windows) asks whether to allow [Node.js](https://nodejs.org/). Tick **Private networks** and choose **Allow access**. If you missed the prompt, open *[Windows](https://www.microsoft.com/windows) Security → Firewall & network protection → Allow an app through firewall* and enable **[Node.js](https://nodejs.org/) JavaScript Runtime** for **Private**.
>
> **Can't see the phone address?** Open a [Command Prompt](https://learn.microsoft.com/windows-server/administration/windows-commands/cmd) and run `ipconfig`. Your PC's *IPv4 Address* (for example `192.168.1.42`) followed by `:8787` is the phone address.

On macOS or [Linux](https://www.linux.org/), run `./start-blocstash.sh` instead.

### 2. Create the administrator account (first launch only)

On the PC, open the **`http://localhost:8787`** address (1 above). The first time, BlocStash asks you to create the household administrator account.

![First-run screen with username, password and Create household button](docs/screenshots/02-create-admin.png)

1. Enter a username and a unique password of **at least 12 characters**.
2. Click **Create household**.

You are now signed in as the administrator.

### 3. Connect a phone or another computer

There are two ways to get a device connected. Both need the device to be on the same Wi-Fi as the PC.

**Option A – sign in with an existing account**

Open the phone address from the terminal (`http://<PC-LAN-IP>:8787`) in the phone's browser and sign in.

<img src="docs/screenshots/05-phone-signin.png" alt="Phone browser on the PC's address showing the BlocStash sign-in screen" width="280">

**Option B – invite a new member (flatmate, partner, your own second phone)**

Only the administrator can invite people, and registration is invite-only.

1. **Open BlocStash on the PC using the phone address** (`http://192.168.x.x:8787`) if you can. The invitation QR code and link are built from the address you are browsing with. If you browse via `localhost`, the server substitutes the PC's network address automatically. To force a specific address (for example on a [Chromebook](https://www.google.com/chromebook/)), start the server with `STASH_PUBLIC_HOST=<address>:8787`.
2. Click **Settings** (top right), then **Invite member**.

![Settings dialog with arrows pointing to the Settings button and Invite member](docs/screenshots/03-settings-invite.png)

3. A QR code and a link appear. Scan the QR code with the phone camera, or send the link to the person.

![Invitation dialog with arrows pointing to the QR code and the invitation link](docs/screenshots/04-invite-qr.png)

4. The phone opens the join page. The new member chooses their own username and a password of at least 12 characters, then taps **Join household**.

<img src="docs/screenshots/06-phone-join.png" alt="Phone join page opened from the QR code" width="280">

Invitations expire after **five minutes** and work **once**. If it has expired, just create a new one.

### Photo backup and sync

Use the **Add photos** button to open the device import flow. Select photos and videos from the current device; BlocStash compares their filenames against the household master library before showing the review list. New files are selected automatically, while files already imported by any household member are left unchecked. Filter by **All**, **New** or **Already imported**, choose more media, and import only the checked files. The selected items are then queued and uploaded from oldest to newest.

- The upload panel shows animated progress, the percentage complete, uploaded and remaining counts, and the file currently being processed.
- You can hide or minimise the progress panel and continue browsing BlocStash. Hiding the panel does **not** cancel the upload queue.
- BlocStash uses three concurrent upload workers. Failed items can be retried.
- Completed uploads are checkpointed in the browser. If an upload is interrupted, select the same files again with **Add photos**; BlocStash checks the saved progress and skips items it has already completed.
- The import review compares filenames case-insensitively across all Personal libraries and the Shared library. It does not hash or compare media contents, so different files with the same filename are treated as potential duplicates. You can deliberately select an already-imported file to upload another copy.
- Keep BlocStash open while an upload is running. Minimising it may continue to work, depending on the browser and operating system. Switching apps or locking the phone can suspend background activity. Closing the tab/window or force-quitting the browser stops the active upload; unfinished items can be resumed by selecting the files again.
- On iPhone and iPad, the browser cannot silently scan your entire Photos library. You must select the media you want to upload, and select unfinished files again after an interruption. The browser's Photos picker and device memory may also limit how many items you can select at once, so use manageable selections if a very large selection becomes slow or unresponsive.


> **iPhone/iPad tip:** In the [iOS](https://www.apple.com/ios/) Photos picker, tap the three dots at the bottom-left → **Options** → under **Format**, choose **Current**. This has been the fastest option observed for large selections. **Automatic** and **Most Compatible** may take longer or fail on some devices. If the picker becomes slow or unresponsive, select a smaller group; see [Photo backup and sync](#photo-backup-and-sync) for how to resume after an interruption.

Want to connect from outside your home? See [Access from anywhere](#access-from-anywhere-free-with-tailscale).

### Auto-start with Windows (optional)

So you don't have to double-click `start-blocstash.bat` after every reboot, you can have [Windows](https://www.microsoft.com/windows) start the server automatically.

**Option A – Startup folder (simplest, runs when you sign in)**

1. Open your BlocStash folder, right-click **`start-blocstash.bat`**, and choose **Create shortcut** (on [Windows](https://www.microsoft.com/windows) 11, click **Show more options** first).
2. Press **`Win + R`**, type `shell:startup`, and press **Enter** to open your [Windows](https://www.microsoft.com/windows) Startup folder.
3. Move the shortcut you just created into the Startup folder.
4. *(Optional)* Right-click the shortcut in the Startup folder → **Properties**, set **Run** to **Minimized**, and click **OK** so the terminal window starts out of the way in your taskbar.

Because this runs inside your desktop session, the **Storage** folder picker continues to work normally.

**Option B – [Task Scheduler](https://learn.microsoft.com/windows/win32/taskschd/task-scheduler-start-page) (runs in the background without a window, or before sign-in)**

1. Press **`Win + R`**, type `taskschd.msc`, and press **Enter** to open **[Task Scheduler](https://learn.microsoft.com/windows/win32/taskschd/task-scheduler-start-page)**.
2. Click **Create Task...** in the right-hand panel and give it a name such as `BlocStash`.
3. On the **General** tab, choose **Run whether user is logged on or not** (or leave **Run only when user is logged on** if you still want to use the **Storage** folder picker).
4. On the **Triggers** tab, click **New...** and set **Begin the task** to **At startup** (or **At log on**).
5. On the **Actions** tab, click **New...**, keep **Start a program**, and fill in:
   - **Program/script:** `node`
   - **Add arguments:** `server\stash-server.js`
   - **Start in:** the full path to your BlocStash folder (for example `C:\Users\<you>\BlocStash`)
6. On the **Conditions** tab, uncheck **Start the task only if the computer is on AC power** if the server is a laptop.
7. Click **OK** to save the task.

> If you set `STASH_DIR` in `start-blocstash.bat`, set the same environment variable in [Windows](https://www.microsoft.com/windows) (*System Properties → Environment Variables*) when using [Task Scheduler](https://learn.microsoft.com/windows/win32/taskschd/task-scheduler-start-page) so `node` picks it up.

### Troubleshooting

- **The phone can't open the address:** check that both devices are on the same Wi-Fi, that the firewall allows [Node.js](https://nodejs.org/) on *Private networks*, and that the terminal window is still open. Guest Wi-Fi or "client/AP isolation" on the router stops devices from seeing each other.
- **The QR code doesn't appear:** [Python 3](https://www.python.org/downloads/) isn't installed or isn't on the PATH. Use the copyable invitation link instead, or [install Python 3](https://www.python.org/downloads/) and restart the server.
- **"Invitation invalid or expired":** create a new invitation (step 3 of Option B).
- **The address changes after a reboot:** routers can hand out a new address. Check the terminal for the current one, or reserve a fixed address for the PC in your router settings.
- **Browser says "Not secure":** expected. The home-network server uses plain HTTP, so only use it on a trusted private Wi-Fi (see *Local network and security* below).

## Chromebook and ChromeOS

### Using a Chromebook as a client

Nothing to install. On the [Chromebook](https://www.google.com/chromebook/), open [Chrome](https://www.google.com/chrome/) and go to the server's phone address (`http://<server-IP>:8787`, printed in the server's terminal), then sign in or join with an invitation link. Both devices must be on the same Wi-Fi. The invitation link can be pasted into [Chrome](https://www.google.com/chrome/)'s address bar if you can't scan the QR code.

### Running the server on a Chromebook

The server runs inside the [Chromebook](https://www.google.com/chromebook/)'s [Linux](https://www.linux.org/) environment. This needs a [Chromebook](https://www.google.com/chromebook/) that supports [Linux](https://www.linux.org/), and (if it is managed by a school or employer) [Linux](https://www.linux.org/) must be allowed by its administrator.

1. **Turn on [Linux](https://www.linux.org/):** *Settings → Advanced → Developers → [Linux](https://www.linux.org/) development environment → Turn on*.
2. **Install [Node.js](https://nodejs.org/) and [Python](https://www.python.org/downloads/).** Open the **[Terminal](https://support.google.com/chromebook/answer/9145439)** app and run:

   ```bash
   sudo apt update && sudo apt install -y nodejs python3 unzip
   node -v
   ```

   If `node -v` shows a version older than 18, install a newer [Node.js](https://nodejs.org/) from <https://nodejs.org/en/download>. [Python 3](https://www.python.org/downloads/) is only used to draw the invitation QR code.
3. **Put BlocStash in your [Linux](https://www.linux.org/) files.** In the Files app, copy the project zip into **[Linux](https://www.linux.org/) files**, then in the [Terminal](https://support.google.com/chromebook/answer/9145439):

   ```bash
   cd ~ && unzip blocstash-updated.zip -d blocstash && cd blocstash
   ./start-blocstash.sh
   ```

   (If you get "permission denied", run `sh start-blocstash.sh` instead.)
4. **Forward the port so other devices can reach it.** Phones cannot reach the [Linux](https://www.linux.org/) container directly. Go to *Settings → Advanced → Developers → [Linux](https://www.linux.org/) → Port forwarding*, add **TCP port 8787**, and make sure it is switched on.
5. **Find the [Chromebook](https://www.google.com/chromebook/)'s IP address:** *Settings → Network →* select your Wi-Fi network. Other devices open `http://<that IP address>:8787`.
6. Open `http://localhost:8787` in [Chrome](https://www.google.com/chrome/) on the [Chromebook](https://www.google.com/chromebook/) and create the administrator account as described above. To make invitation QR codes use the [Chromebook](https://www.google.com/chromebook/)'s address, stop the server and start it again with the address set:

   ```bash
   STASH_PUBLIC_HOST=192.168.1.50:8787 ./start-blocstash.sh
   ```

   (replace `192.168.1.50` with your [Chromebook](https://www.google.com/chromebook/)'s IP address).

Good to know:

- The server only works while the [Chromebook](https://www.google.com/chromebook/) is awake and [Linux](https://www.linux.org/) is running. Closing the lid or letting it sleep stops uploads and browsing from other devices. Keep the [Terminal](https://support.google.com/chromebook/answer/9145439) window open.
- The address shown by the server for the [Linux](https://www.linux.org/) container (`100.115.x.x`) is internal and is hidden for [ChromeOS](https://www.google.com/chromebook/). Use the [Chromebook](https://www.google.com/chromebook/)'s Wi-Fi address from step 5.
- Your Wi-Fi address can change after a reboot. Check *Settings → Network* again, or reserve a fixed address for the [Chromebook](https://www.google.com/chromebook/) in your router.
- [Chromebook](https://www.google.com/chromebook/) storage is often small. Use **Central storage folder** (below) to keep media on an external drive or SD card.
## Access from anywhere (free, with Tailscale)

By default BlocStash only works on your home Wi-Fi. To use it away from home, BlocStash supports [Tailscale](https://tailscale.com/), a free private network (VPN) for your own devices. Your computer and your phones join the same private network, so they can reach each other from anywhere, encrypted, **without opening any port on your router** and without putting BlocStash on the public internet.

**Cost:** [Tailscale](https://tailscale.com/)'s Personal plan is free. At the time of writing it allows up to 6 users and unlimited devices, and it is meant for non-commercial use such as a household photo library. Check [tailscale.com/pricing](https://tailscale.com/pricing) for the current terms.

### 1. Set up Tailscale

1. Create a free account at [login.tailscale.com](https://login.tailscale.com/start) (you can sign in with [Google](https://www.google.com/), [Microsoft](https://www.microsoft.com/), [Apple](https://www.apple.com/) or [GitHub](https://github.com/)).
2. Install [Tailscale](https://tailscale.com/) on **the computer that runs BlocStash** ([download](https://tailscale.com/download)), sign in, and leave it running.
3. Install [Tailscale](https://tailscale.com/) on each phone, tablet or [Chromebook](https://www.google.com/chromebook/) that will connect (App Store or [Google](https://www.google.com/) Play), and sign in to the same account.

### 2. Start BlocStash

Start the server as usual. If [Tailscale](https://tailscale.com/) is running, the terminal shows an extra line with the remote address:

```text
From anywhere (Tailscale): http://100.x.y.z:8787  or  http://your-pc.your-network.ts.net:8787
```

The administrator can also see it in the app: **Settings → Remote access**. Tap **Check again** if you installed [Tailscale](https://tailscale.com/) after starting BlocStash.

<img src="docs/screenshots/07-remote-access-button.png" alt="Settings dialog with an arrow pointing to the Remote access button" width="720">

<img src="docs/screenshots/08-remote-access-address.png" alt="Remote access dialog with an arrow pointing to the addresses that work at home and away" width="720">

*(The addresses in the screenshots are examples. Yours will be different.)*

### 3. Connect your own phone

With [Tailscale](https://tailscale.com/) switched on in the phone, open the address from the terminal (or the Remote access dialog) in the phone's browser and sign in. The same address works at home and away, and it does not change when your router hands out new Wi-Fi addresses.

### 4. Invite members

Every member uses the same address, so it works at home and away at the same time. Each person needs the [Tailscale](https://tailscale.com/) app on their phone (switched on) and access to your [Tailscale](https://tailscale.com/) network. Either:

- **add them to your [Tailscale](https://tailscale.com/) network** from the [Tailscale](https://tailscale.com/) admin console (this counts towards the free plan's user limit), or
- **let them keep their own free [Tailscale](https://tailscale.com/) account** and *share this computer* with them from the [Tailscale](https://tailscale.com/) admin console (open the computer's menu and choose Share). They only get access to that one computer.

Then in BlocStash choose **Settings → Invite member** and send the QR code or link. When remote access is set up, invitations automatically use your [Tailscale](https://tailscale.com/) address, so the same invitation works at home and away. As before, an invitation works once and expires after five minutes.

<img src="docs/screenshots/09-invite-remote.png" alt="Invitation dialog with arrows pointing to the QR code and the Tailscale address in the link" width="720">

At home, members can also keep signing in with the home Wi-Fi address from the terminal if their [Tailscale](https://tailscale.com/) app is off. Invitations created before [Tailscale](https://tailscale.com/) was set up use the Wi-Fi address and only work on your home network.

### Optional: an HTTPS address

[Tailscale](https://tailscale.com/) can put an HTTPS address in front of BlocStash, still private to your [Tailscale](https://tailscale.com/) network. Turn on **HTTPS Certificates** in the [Tailscale](https://tailscale.com/) admin console (DNS page), then run this on the BlocStash computer:

```bash
tailscale serve --bg 8787
```

It prints an address like `https://your-pc.your-network.ts.net`. BlocStash recognises it, and invitations created while you browse through it use `https://`. To make invitations use it as well, start BlocStash with `STASH_PUBLIC_URL=https://your-pc.your-network.ts.net`. Do **not** use `tailscale funnel`, which publishes the address on the public internet.

### Sign-in protection

BlocStash now limits password guessing: after **5** wrong passwords from the same device, that device is blocked for **15 minutes**. There is also a looser limit per username. This applies at home and away. To change the number of attempts, start the server with `STASH_LOGIN_MAX_FAILS=<number>`.

### Troubleshooting remote access

- **"Remote access is not set up on this computer":** [Tailscale](https://tailscale.com/) is not installed or not signed in on the BlocStash computer. Fix that, then open **Settings → Remote access** and tap **Check again**.
- **The phone cannot connect when away:** check that [Tailscale](https://tailscale.com/) shows *Connected* on the phone, that the BlocStash computer is awake (turn off sleep) with BlocStash running, and that the person has access to your [Tailscale](https://tailscale.com/) network or the shared computer. Try the numeric address if the name does not work.
- **Works on Wi-Fi but not through [Tailscale](https://tailscale.com/) ([Windows](https://www.microsoft.com/windows)):** [Windows Firewall](https://learn.microsoft.com/windows/security/operating-system-security/network-security/windows-firewall/) may treat the [Tailscale](https://tailscale.com/) network as *Public*. In *[Windows](https://www.microsoft.com/windows) Security → Firewall & network protection → Allow an app through firewall*, tick **Public** as well for **[Node.js](https://nodejs.org/) JavaScript Runtime**. Only devices on your [Tailscale](https://tailscale.com/) network can reach that connection.
- **Running the server on a [Chromebook](https://www.google.com/chromebook/):** remote access depends on [Tailscale](https://tailscale.com/) working inside the [Chromebook](https://www.google.com/chromebook/)'s [Linux](https://www.linux.org/) environment, which can vary by device. This has not been tested there; running the server on a [Windows](https://www.microsoft.com/windows) PC is the safest choice.

## Libraries and permissions

- **Personal:** each member can view and manage their own private library. The household administrator cannot read another member's private library.
- **Shared:** everyone can view the household collection. Members can modify and delete their own contributions. The administrator can manage all shared content.
- **Trash:** deleted items are recoverable for 30 days. The trash view follows the same privacy boundary: members see their own deleted items; the administrator can manage shared-library trash but not private-library trash.
- **Sessions:** each browser gets an individual server-side session. Signing out revokes that session.

The library selector in the app switches between Personal and Shared without signing out.

## Sharing from Personal to Shared

Open your **Personal** library, select photos or videos (or all the photos in an album), tap **Share**, and confirm.

- The items also appear in the **Shared** library for everyone in the household.
- **Nothing is copied.** Shared items point to the same files, so sharing uses no extra disk space.
- The item stays in your Personal library. Sharing an item that is already shared does nothing.

Deleting and unsharing:

- **Delete from Personal:** the item is removed from Personal and from Shared too, and its files move to the trash (recoverable for 30 days).
- **Delete from Shared:** the item leaves Shared and stays in Personal. Its files are kept.
- **Delete from Trash:** permanently deletes the item from storage (or automatically after 30 days).

To take an item out of Shared without deleting your copy, open **Shared**, select it, and tap **Unshare**. Unshare appears only for items you shared (or for the administrator). If the item is no longer in your Personal library either, unsharing sends its files to the trash, where they can be restored for 30 days.

Edits do not carry over between the two libraries. A favourite or album set on the Shared copy does not change the Personal copy, and the reverse.

## Selecting photos on a phone

- Tap **Select**, then tap photos to add or remove them, or tap **Select all**.
- **Press and hold** a photo for about a third of a second, then drag across others to select them. A quick swipe still scrolls the grid.
- Drag near the top or bottom edge of the screen to scroll while selecting. The closer to the edge, the faster it scrolls.
- The bar at the bottom offers **Album**, **Share**, **Unshare** (where it applies) and **Delete**.

## Zoom levels in Photos

Use the **−** and **+** buttons beside the search box, or pinch on the grid. Fingers closing together zoom out; spreading them apart zooms back in.

1. **Grid:** the normal view.
2. **Dense:** many small photos per screen, still grouped by month.
3. **Months:** one card per month, showing a cover photo and the count. Tap a card to open that month.
4. **Years:** one card per year. Tap a card to see its months.

A chip at the top shows the month or year you are in. Tap it to clear the filter. The zoom level is not kept when you reload the page.

## Photo viewer

- The photo or video fills the screen, with no frame.
- Swipe left or right. The photo moves with your finger, and the next or previous one is already on screen. On a computer, use the arrow keys or the side arrows.
- Tap the picture to show or hide the controls. Use **Close**, **Slideshow**, **Favourite**, **Info**, **Album** and **Delete** on the controls.

## First-time tour and warnings

- The first time you sign in on a device, a short tour highlights the main controls, one at a time. Use **Next** and **Back**. **Skip tour** is at the top right of the tour card, on every step. Press Escape to close it at any time.
- The tour does not open again once it is finished or skipped. To see it again, go to **Settings → Help → Show the tour**.
- Warnings you have hidden with "Don't show this again" come back after **Settings → Help → Reset warnings**.

## Cancelling or resuming a device import

- While an import runs, the progress panel shows what is happening. **Hide** keeps the import running in the background.
- If the app is closed or refreshed during an import, the next visit shows the panel as paused. Tap **Choose photos to resume** and select the same photos again. Only the unfinished photos are sent.
- **Cancel import** stops the import and clears the saved queue. Photos already saved stay in your library.
- A photo whose connection stops responding for about a minute is stopped and marked for retry. The rest of the import carries on.

## Data location

By default, BlocStash stores data in `./stash-data` next to the server:

```text
stash-data/
  files/             Original photos, videos and thumbnails
  trash/             Recoverable deleted media (30 days)
  household.json     Accounts, sessions, library indexes and trash metadata
  .token             Legacy compatibility token; household APIs use account sessions
  index.json         Legacy index retained after migration as a safety copy
```

Set `STASH_DIR` to move storage to another disk. For example, edit `start-blocstash.bat` to set it before starting Node:

```bat
@echo off
cd /d "%~dp0"
set STASH_DIR=D:\BlocStashData
node server\stash-server.js
pause
```

## Existing BlocStash data migration

On first administrator setup, if `stash-data/index.json` exists and contains a valid `items` array, BlocStash imports its entries into the administrator's Personal library. Existing media files are left in place. The old `index.json` is retained as a recovery copy; it is not deleted. Make a complete backup of the old `stash-data` folder before upgrading.

If the legacy index is invalid, setup refuses to overwrite it. Repair or restore the index from backup before retrying.

## Backups and recovery

Stop the server before backing up. Copy the entire `stash-data` directory (including `household.json`) and, if you selected a separate central storage folder, copy that entire folder too. The central folder contains the original media, thumbnails and recoverable trash; `household.json` contains account and library metadata. Do not back up only one of these locations.

Trash is automatically purged after 30 days. Keep independent backups if you need longer-term recovery.

A deleted browser cookie only signs that browser out; it does not delete the household account, library indexes, or media. Open BlocStash and sign in again. If you have lost the password, use **Recover account with a key** on the sign-in screen. Each member can generate a personal recovery key in **Settings → Recovery keys**. The administrator also receives a **master household recovery key**, which can reset any member account. Recovery keys are displayed only when generated. Store them securely outside BlocStash; generating a replacement invalidates the previous key.

Changing a password is available in **Settings → Change password**. Other active sessions for that account are signed out. Recovery keys reset account access only; they do not decrypt media or replace a full `stash-data` backup. If `household.json` or the media folder itself is lost or damaged, restore both the `stash-data` backup and the separate central storage folder (if configured). A media-only folder does not contain all library metadata, albums, ownership records or account details, so it cannot fully rebuild a household on its own.

## Local network and security

- The default local server uses HTTP. Traffic is not encrypted on the LAN; use a trusted private Wi-Fi network. For stronger protection against someone monitoring Wi-Fi traffic, use the HTTPS option below ([Tailscale](https://tailscale.com/) Serve) or configure your own certificate with `STASH_CERT` and `STASH_KEY`. The server prints a warning when running over HTTP.
- Do not expose port 8787 directly to the public internet (no router port forwarding, no `tailscale funnel`). For access away from home, use the private [Tailscale](https://tailscale.com/) route described in [Access from anywhere](#access-from-anywhere-free-with-tailscale).
- Repeated wrong passwords are rate limited (5 attempts, then a 15 minute block per device), with an additional per-username limit.
- Passwords are stored as salted scrypt hashes, not encrypted or stored as plain text. New accounts use a stronger scrypt work factor; existing accounts are upgraded automatically after their next successful login without changing their password.
- Session tokens are random and only their SHA-256 hashes are stored on the server. Browser session cookies are HttpOnly and SameSite=Strict; the Secure attribute is added when the connection is HTTPS. Each account is limited to 25 active sessions.
- Cross-origin API access is disabled by default. Unsafe API requests are checked against the request origin and Fetch Metadata headers.
- Personal and shared library updates, uploads, and deletions are checked against the server-side media ownership records. Private media responses are not stored in the browser cache.
- **Media and household metadata are not encrypted at rest.** Anyone with access to the PC account, selected storage drive, or an unprotected backup may be able to read them. Use full-disk encryption and protect [Windows](https://www.microsoft.com/windows)/macOS/[Linux](https://www.linux.org/) user accounts and backups.
- Core app, login, upload and browsing work locally. The map and EXIF helper currently use external libraries/tiles and may need internet access.
- Household metadata is currently stored in an atomic JSON database (`household.json`) to keep this build dependency-free. SQLite migration is a later hardening step; do not treat this first household build as a substitute for independent backups.

## Central household media folder

After signing in as the household administrator on the [Windows](https://www.microsoft.com/windows) PC, choose **Storage** in the toolbar or Settings → Central storage folder. On [Windows](https://www.microsoft.com/windows) the server opens a native folder picker; select the drive/folder that should hold the household's originals, thumbnails, and recoverable trash. On [Linux](https://www.linux.org/) and [ChromeOS](https://www.google.com/chromebook/) there is no picker, so BlocStash asks you to type the full folder path instead (for example `/mnt/chromeos/removable/MyDrive/BlocStash`).

The server copies existing media and trash into the selected folder before switching. The previous folder is retained as a backup. The selected path is stored in `stash-data/household.json`; all household uploads from the PC and phones are written by the server into that same folder. Personal and shared libraries remain separated by account metadata and permissions.

On [ChromeOS](https://www.google.com/chromebook/), folders and drives are only visible to [Linux](https://www.linux.org/) after you share them: in the Files app, right-click the folder or external drive and choose **Share with [Linux](https://www.linux.org/)**. Shared items appear under `/mnt/chromeos/` (for example `/mnt/chromeos/MyFiles/…` or `/mnt/chromeos/removable/<drive name>`). Only the administrator can change the central folder. Members cannot select a different destination. If the selected drive is disconnected or not writable, uploads and media access fail with a storage error; BlocStash does not silently fall back to another folder. The [Windows](https://www.microsoft.com/windows) folder picker requires the server to be running in an interactive [Windows](https://www.microsoft.com/windows) desktop session. The typed-path option has no such requirement.

## Invite-only household and QR invitations

- Registration is invite-only after the first administrator account is created. There is no public signup route.
- Only the administrator can create household invitations. Member accounts receive a `403` when attempting to create invitations.
- Invitations are one-use and expire after five minutes.
- The administrator's **Settings** menu has **Invite member**. It displays a real QR code and a copyable invite URL.
- QR images are generated locally by a bundled pure-Python QR generator; no third-party CDN is required. [Python 3](https://www.python.org/downloads/) must be available (`py -3` or `python` on [Windows](https://www.microsoft.com/windows); `python3` on [Linux](https://www.linux.org/)/macOS). If [Python](https://www.python.org/downloads/) is unavailable, the copyable invite URL remains available.
- The QR code encodes the invite URL using the local server's host address, so the invited phone must be on the same Wi-Fi/LAN. Once [Tailscale](https://tailscale.com/) is set up, it encodes your [Tailscale](https://tailscale.com/) address instead, so members can join from home or away (they need the [Tailscale](https://tailscale.com/) app; see [Access from anywhere](#access-from-anywhere-free-with-tailscale)).
- The QR image endpoint requires an authenticated administrator and checks that the invitation is still valid.

## Login, settings and local folders

- Household login keeps users signed in for 30 days by default. On the login screen, uncheck **Keep me signed in for 30 days** to use a shorter one-day session.
- Once logged in, the top-right **Settings** button is visible. It includes account/session duration, password changes, recovery-key generation, member list, invitations (admin), trash and sign out. Session duration can be changed to 30, 90 or 365 days.
- The **Storage** button is shown only to the household administrator. It selects the server-owned central media folder. The login page no longer offers browser-local folder mode, so selecting a folder cannot bypass household authentication.
- Passkey/biometric login is not yet enabled. WebAuthn needs a trusted secure origin for browser and phone support; the current LAN server uses plain HTTP. HTTPS/certificate setup is a prerequisite for the next authentication stage.

## Household media folder layout

New household uploads retain their original filenames on disk and are stored under `users/<username>/<year>/<month>/`. Capture date metadata is used when available; otherwise the file's last-modified date is used. Thumbnail files are stored alongside their original media with an internal dot-prefixed name. If the same account uploads two files with the same name on the same date, BlocStash adds a short unique suffix to the later stored copy; the filename shown in the library remains unchanged.

Duplicate detection compares filenames only (case-insensitive). It does not read or hash the contents of selected or existing media, so it is substantially quicker, but two different files with the same filename are treated as potential duplicates.


## Device media import (v4.1.6)

Use the **Import photos and videos** button to open the in-app import workspace first. Choose **Browse device photos** to open the platform file/photo picker. After selection, BlocStash displays selected items with thumbnails, file details and a comparison against filenames in the household master library. New items are selected by default; items already present are left unchecked. You can filter the review list, select new items, clear the selection, add another batch, and confirm any intentional duplicate imports.

A PWA cannot enumerate an iPhone/iPad Photos library or render its own replacement for [Apple](https://www.apple.com/)'s native picker. [iOS](https://www.apple.com/ios/) requires the user to select items in the system picker. BlocStash's custom workspace handles review, duplicate filtering and upload after that selection. Duplicate detection in this version is filename-based, not a cryptographic content comparison.

## Keeping the screen on during an import

While an import runs, BlocStash tries to keep the screen on:

- **HTTPS address:** the browser's [Wake Lock](https://developer.mozilla.org/docs/Web/API/Screen_Wake_Lock_API) is used. This is the reliable option, and on iPhone it needs [iOS](https://www.apple.com/ios/) 16.4 or later and an `https://` address (for example the [Tailscale](https://tailscale.com/) HTTPS address in the section above).
- **Plain `http://` address (home Wi-Fi):** the browser does not offer [Wake Lock](https://developer.mozilla.org/docs/Web/API/Screen_Wake_Lock_API) here, so BlocStash plays a live progress video instead. The progress panel shows the real percentage, the photo count and a bar. The video also carries a very quiet tone whose pitch rises as the import progresses. It starts when you tap **Browse device photos**, because iPhone only allows sound to start after a tap.

iPhone does not let a web page turn off the auto-lock setting. The progress video helps while the screen is on, but if the phone locks, the upload pauses. For an import of many photos, set **Settings → Display & Brightness → Auto-Lock** to a longer time (or Never), and change it back afterwards.

## iPhone HEIC photos

iPhones save photos as HEIC, which many PC browsers cannot show. BlocStash handles this without installing anything on the PC:

- **Uploads:** photos are saved exactly as the phone sends them, HEIC included. The phone does no conversion, which keeps large imports light.
- **Viewing:** a PC browser decodes HEIC itself with the bundled [libheif](https://github.com/strukturag/libheif) decoder, a [WebAssembly](https://webassembly.org/) build in `public/vendor/libheif` (see [libheif-js](https://github.com/catdad-experiments/libheif-js)). The first HEIC photo takes a moment while the decoder loads. The desktop download link gives the original file.
- **Thumbnails:** the computer makes them after an import. That needs [Python](https://www.python.org/downloads/) and [Pillow](https://python-pillow.org/), and for HEIC photos also the [pillow-heif](https://github.com/bigcat88/pillow_heif) package (`py -m pip install pillow-heif`). Without `pillow-heif`, HEIC thumbnails are decoded in the browser instead, which is slower on a large library.
- **Photos imported by older versions** were converted to JPEG on the phone and are unchanged.

## Update after v4.1.7 (HEIC)

- The server now converts HEIC photos for browsers that cannot show them. Earlier builds included the converter file but not the code that used it, so HEIC photos showed as broken in the viewer.
- If a HEIC photo still cannot be shown, the viewer shows the preview with a note, and the server window prints how to install pillow-heif.

## CHANGELOG

## v4.5 – Media filtering, view caching, and windowed dense layouts

- **Filter by media type.** The bar now has an **All / Photos / Videos** segment selector. Tapping the chosen option expands the list; tapping another option switches the filter and collapses the list. The active filter shows as a chip with a quick dismiss.
- **Native grid-style selector.** The zoom controls now include a `<select>` dropdown (Grid, Dense, Months, Years) that uses the platform's native picker on mobile, alongside the existing **−** / **+** buttons.
- **Views are cached when switching zoom levels.** Switching between Grid, Dense, Months and Years (and back) reuses the previously built view instead of rebuilding it from scratch. A cached view is dropped when the data, filters or search change. Up to five cached views are kept.
- **Windowed rendering for Dense layout too.** Both Grid and Dense now use the windowed renderer: the first screenful builds instantly, the next 500 tiles load ahead, and a spacer keeps the scrollbar length correct for the rest.
- **Map markers update only when needed.** Markers are only re-built when the underlying item list or epoch changes, avoiding unnecessary re-renders. Marker clusters now use chunked loading.
- **Loading tiles get a background colour.** Empty loading tiles now show a subtle background placeholder while images load.
- Updated the service-worker shell cache to v73.

## v4.4.3 – Mobile double-tap zoom and page-scroll handling

- Disabled browser double-tap zoom on the app surface using CSS `touch-action: manipulation`; this avoids relying on non-standard JavaScript touch-event cancellation.
- Prevented the document itself from scrolling or rubber-banding outside the app viewport.
- Kept the library and modal content areas independently scrollable, so normal browsing and long lists continue to work.
- Preserved the viewer's own gesture handling, including photo pinch-to-zoom and swipe navigation.
- Left the viewport meta tag unchanged so accessibility zoom settings are not globally disabled.
- Updated the service-worker shell cache to v71.

## v4.4.2 – iOS viewer controls and safe areas

- Fixed tap-to-toggle controls when a photo is zoomed. Tap handling now uses the click event while pointer events remain responsible for panning, swiping and pinch zoom.
- Applied the same tap behaviour to photo and video slides.
- Added iOS safe-area spacing for the top and bottom controls and for left/right edges in landscape orientation.
- Accounts for Dynamic Island/notch and status-bar insets when an iPhone is rotated sideways.
- Updated the service-worker cache version so devices fetch the revised viewer.


## v4.4.1 viewer controls and iOS full-screen update

- Unified mobile tap handling in the photo/video viewer so tapping the media area toggles the viewer controls for both photos and videos.
- Viewer controls are restored when opening the viewer and when moving to another item.
- Improved touch handling on video surfaces while retaining native video playback controls.
- Added Visual Viewport tracking so the viewer and full-resolution overlay follow the actually visible iOS screen area as Safari's browser bars move or the device rotates.
- Updated the viewer overlays to use the dynamic viewport dimensions while respecting the existing iOS safe-area insets.
- Bumped the service-worker shell cache to v69 so devices fetch the updated viewer.

## v4.4 update

- **Deleting from Personal removes from Shared too.** Deleting a photo or video from your Personal library now also removes it from the Shared library and moves its files to Trash (recoverable for 30 days). Deleting or unsharing from Shared still keeps your Personal copy.
- **Search by dates, locations, and stacked filter chips.** The Search bar now matches dates (e.g. `2025-12-05`, `December 2025`, `12/5/2025`) and photo locations (coordinates and cached place names). Pressing **Space** or **Enter** after a word (or tapping the **+ Filter** chip on mobile) turns it into an active filter chip alongside album and year/month filters, with the filtered item count and size shown on the right of the active filter line.
- **Mobile photo viewer gestures.** On mobile, you can pinch to zoom and pan around a photo, and tap once on a photo to hide or show the viewer controls (controls also hide automatically when zooming).
- **More responsive navigation & loading placeholders.** Tiles, album covers, year/month cards, and lightbox slides show lightweight loading animations while images load, and switching between Personal and Shared shows an instant skeleton grid instead of waiting on the previous view.
- **Gallery repair checks EXIF locations.** Admin gallery repair (`repair-check` / `repair`) now reads EXIF GPS coordinates and capture dates from photos on disk via `server/exif_gps.py` (including existing photos missing map locations), and works from any admin device including iPhone.
- **Server fixes.** Fixed Windows HEIC thumbnail/preview conversion to fall back from `py -3` to `python` when `py` has no registered Python, and fixed a `repairScan` / `repairApply` crash when an `assetOwners` entry had no `storedPath`.
- Updated the app version indicator and service-worker cache to v4.4 / v68.

## v4.3 update

- **Importing thousands of photos from a phone is lighter.** One file uploads at a time. The phone sends the original file and does no HEIC conversion and no thumbnail work. The computer makes the thumbnails afterwards, one at a time (it needs [Python](https://www.python.org/downloads/) and [Pillow](https://python-pillow.org/)). The library list is saved every few seconds during an import, and when the page is hidden or the import ends.
- **Faster start and a calmer progress panel.** Dates and locations are read from each photo just before it uploads, so the progress screen appears at once. The review list makes small previews only for the rows on screen. The progress panel shows the file name, the sizes, the transfer rate and the time left on separate lines that do not move.
- **HEIC photos show on a PC with nothing to install.** The browser decodes them with the bundled [libheif](https://github.com/strukturag/libheif) decoder, a [WebAssembly](https://webassembly.org/) build kept in `public/vendor/libheif`. See *iPhone HEIC photos* below.
- **Gallery loading.** Thumbnails load by position: the tiles on screen, the 200 after them and the 200 before them, and a loaded thumbnail stays loaded. A large library builds only the screen plus about 500 tiles ahead, with a spacer so the scrollbar keeps its length. The server makes a missing thumbnail once, saves it, and runs at most two conversions at a time.
- **Grid style is remembered.** Each user's Photos zoom level (Grid, Dense, Months, Years) is restored the next time they open the app.
- **Selection.** Dragging from a selected photo unselects what the drag covers, and Shift-click selects or unselects a range, depending on whether the photo you clicked last is selected.
- **Photo viewer.** The buttons stay visible when you tap the photo. The Info button is now **Info & download**. On phones, **Download full size** opens the full-resolution photo inside BlocStash with a Close button, and **Share or save** appears where the phone supports it.
- **Invitations use a reachable address.** The invitation link and the startup line use the PC's home-network address (Wi-Fi or Ethernet), and skip self-assigned `169.254.x.x` addresses and virtual adapters. The invitation dialog lists the PC's addresses, so the admin can pick another and get a new link and QR code.
- **Import review compares name and size**, not only the name, so different photos that share a file name such as `IMG_1234` are no longer called "already imported".
- **Gallery repair (admins).** After **Refresh**, and once after the app opens, BlocStash checks the storage folder for photos and videos the gallery does not list and offers to add them back. Nothing is deleted or moved, and a backup copy of the library record is saved first as `household.json.before-repair-<time>` in `stash-data`.
- The change-storage-folder dialog and the other dialogs use the BlocStash style and font.
- Updated the app version indicator and service-worker cache to v4.3 / v67.

## Update after v4.1.7

- Viewer zoom: **+** now makes the photo or video bigger and **−** makes it smaller. The viewer keeps its own zoom, so the Photos grid zoom is unchanged. A zoomed photo can be dragged to see other parts, and a new photo always opens at normal size.
- Viewer zoom buttons are the same size as the buttons next to them. On phones the zoom pill sits just above the bottom bar.
- Thumbnails load faster: the server works out who may see which files once per library change, not for every thumbnail. Browsers keep thumbnails for 30 days and photos for a day, so scrolling back does not download them again.
- Thumbnails start loading two screens before they come into view, so they are ready when you scroll.
- Photos in the viewer always fit the screen, including tall portrait photos and panoramas. On a computer they used to show at full size and run off the screen. Zoomed photos can be dragged to see the rest of the picture.

## v4.1.6 update

- Photo viewer rebuilt: photos and videos fill the whole screen with no frame. Controls float over the media and are larger. Swiping moves the photo with your finger, and the next or previous photo is already loaded and visible during the move. A tap shows or hides the controls.
- Sharing: Share adds an item to the Shared library without copying it. Unshare removes it from Shared, and keeps the Personal copy. Added the missing unshare endpoint.
- Selection bar: larger buttons with icons; the count sits on one line; a compact layout on phones.
- Selecting on phones: press and hold a photo, then drag across others to select them. Dragging near the top or bottom edge scrolls the grid. Taps update only the selected photos, not the whole grid.
- Photos section zoom: a **−** / **+** control and pinch gestures move between Grid, Dense, Months and Years. Tapping a month or year opens it.
- Timelapse and dark-start videos: the thumbnail is taken from a bright frame, not the first (often black) frame.
- First-time tour: a short spotlight tour of the main controls. Replay it from Settings → Help → Show the tour.
- Settings → Help → Reset warnings shows hidden warnings again.
- Import fixes: a restored import no longer blocks the camera button. The panel has **Choose photos to resume** and **Cancel import** buttons. A photo whose connection stops responding for about a minute is marked for retry and the import carries on. Cleanup requests have a timeout.

## v4.1.5 device media import update

- Added a device media import review dialog with All, New and Already imported filters.
- Selected media is checked against every household member's Personal library and the Shared library before upload.
- New files are preselected; files with matching filenames are left unchecked. You can review the list, choose more media, and import only your selection.
- The comparison sends selected filenames to the server and returns match flags only; it does not expose other members' filenames. Matching is case-insensitive filename-only, not a content comparison.
- The browser still requires you to select media in the device Photos/file picker; it cannot scan unselected items.
- Updated the app version indicator and service-worker cache to v4.1.5 / v38.

## v4.1.4 account recovery update

- Stronger scrypt password hashing for new accounts, with automatic upgrade of existing password hashes after successful sign-in.
- Stricter server-side ownership checks for personal and shared media, including upload, library-index and delete operations.
- Cross-origin requests blocked by default, with same-origin checks on state-changing API requests.
- HTTPS session cookies marked `Secure`; API responses and private media use no-store caching.
- Improved session cookie parsing, a single-use invitation redemption reservation, and a one-time administrator setup lock.
- Added password changes, personal recovery keys for every member, and an administrator master recovery key that can reset any household account.
- Recovery keys are shown once when generated; generating replacements invalidates the previous keys.
- Updated the app version indicator and service worker cache to v4.1.4 / v37.
