# Copyright (c) 2026 Maître Poisson.
# All rights reserved except under the conditions of the LICENSE file.
import sys
from PIL import Image

top, bottom, out = sys.argv[1:4]
a = Image.open(top).convert("RGB")
b = Image.open(bottom).convert("RGB")
if b.width != a.width:
    b = b.resize((a.width, round(b.height * a.width / b.width)), Image.LANCZOS)
sheet = Image.new("RGB", (a.width, a.height + b.height))
sheet.paste(a, (0, 0))
sheet.paste(b, (0, a.height))
width = 1100
sheet = sheet.resize((width, round(sheet.height * width / sheet.width)), Image.LANCZOS)
sheet.save(out, optimize=True)
