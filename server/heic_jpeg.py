"""Converts a HEIC/HEIF photo to a JPEG for display in browsers that cannot show HEIC (most PC browsers).
Usage: heic_jpeg.py <source> [max_side]. Writes JPEG bytes to stdout. Needs: pip install pillow-heif
Nothing is written to disk: the server keeps the result in memory only, so no extra space is used."""
import io
import sys

from PIL import Image, ImageOps

src = sys.argv[1]
side = int(sys.argv[2]) if len(sys.argv) > 2 else 0
if src.lower().endswith((".heic", ".heif")):
    try:
        from pillow_heif import register_heif_opener
        register_heif_opener()
    except ImportError:
        sys.stderr.write("No module named pillow_heif\n")
        sys.exit(3)
image = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
if side:
    image.thumbnail((side, side))
buffer = io.BytesIO()
image.save(buffer, "JPEG", quality=82 if side else 90)
sys.stdout.buffer.write(buffer.getvalue())
