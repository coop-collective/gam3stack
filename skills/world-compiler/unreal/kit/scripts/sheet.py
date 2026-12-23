#!/usr/bin/env python3
"""Contact sheet from studio pictures. Needs Pillow. sheet.py out.jpg columns tile_width picture [picture ...]"""
import os, sys
from PIL import Image, ImageDraw, ImageFont
out, cols, w, pics = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4:]
h = w * 9 // 16; rows = -(-len(pics) // cols)
sheet = Image.new("RGB", (cols * w, rows * (h + 18)), "white"); d = ImageDraw.Draw(sheet)
try: font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 13)
except OSError: font = None
for i, p in enumerate(pics):
    x, y = i % cols * w, i // cols * (h + 18)
    sheet.paste(Image.open(p).convert("RGB").resize((w, h), Image.LANCZOS), (x, y + 18))
    d.text((x + 4, y + 2), os.path.basename(p)[:-4][-int(w / 7):], "black", font=font)
sheet.save(out, quality=88)
