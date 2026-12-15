"""Reads EXIF GPS coordinates (and DateTimeOriginal) from image files.
Reads file paths from stdin (one per line) and writes JSON lines to stdout."""
import json
import math
import sys
from datetime import datetime

from PIL import Image, ExifTags

try:
    from pillow_heif import register_heif_opener
    register_heif_opener()
except ImportError:
    pass


def _to_float(v):
    try:
        return float(v)
    except Exception:
        return float(v[0]) / float(v[1]) if isinstance(v, (tuple, list)) and len(v) == 2 and v[1] else float("nan")


def _dms_to_deg(dms, ref):
    if not dms or len(dms) < 3:
        return None
    val = _to_float(dms[0]) + _to_float(dms[1]) / 60.0 + _to_float(dms[2]) / 3600.0
    if math.isnan(val) or math.isinf(val):
        return None
    if str(ref).upper() in ("S", "W"):
        val = -val
    return val


def read_exif(path):
    out = {"path": path, "lat": None, "lng": None, "taken": None}
    try:
        with Image.open(path) as img:
            exif = img.getexif()
            if not exif:
                return out
            gps = exif.get_ifd(0x8825) or {}
            lat = _dms_to_deg(gps.get(2), gps.get(1, "N"))
            lng = _dms_to_deg(gps.get(4), gps.get(3, "E"))
            if lat is not None and lng is not None and -90 <= lat <= 90 and -180 <= lng <= 180 and (lat != 0 or lng != 0):
                out["lat"] = round(lat, 6)
                out["lng"] = round(lng, 6)
            exif_ifd = exif.get_ifd(0x8769) or {}
            dt_str = exif_ifd.get(0x9003) or exif.get(0x0132)
            if isinstance(dt_str, str):
                dt_str = dt_str.strip().rstrip("\x00")
                for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
                    try:
                        out["taken"] = int(datetime.strptime(dt_str[:19], fmt).timestamp() * 1000)
                        break
                    except Exception:
                        pass
    except Exception:
        pass
    return out


for line in sys.stdin:
    p = line.rstrip("\r\n")
    if p:
        sys.stdout.write(json.dumps(read_exif(p)) + "\n")
