# Copyright (c) 2026 Maître Poisson.
# All rights reserved except under the conditions of the LICENSE file.
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

EDGE = [p for p in ("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe") if os.path.exists(p)]
root = Path(__file__).resolve().parent.parent
sprite = (root / "src/theme/icons.svg").read_text(encoding="utf-8")
ids = re.findall(r'<symbol id="(i-[a-z]+)"', sprite)
out = Path(sys.argv[1] if len(sys.argv) > 1 else root / "docs/screenshots/icons.png").resolve()
sizes = (16, 20, 32, 64)
rows = "".join(
    f'<div class="r"><b>{i[2:]}</b>' + "".join(f'<svg width="{s}" height="{s}"><use href="icons.svg#{i}"/></svg>' for s in sizes) + "</div>"
    for i in ids
)
html = f'''<!doctype html><meta charset="utf-8"><style>
body{{margin:0;background:#fbf6ec;color:#14233a;font:12px Segoe UI,sans-serif;display:grid;grid-template-columns:repeat(4,max-content);gap:6px 28px;padding:14px}}
.r{{display:flex;align-items:center;gap:14px;width:230px}}b{{width:62px;font-weight:600}}svg{{color:#14233a}}
.r:nth-child(n+9) svg{{color:#08605a}}</style>{"".join(rows)}'''
with tempfile.TemporaryDirectory() as tmp:
    (Path(tmp) / "icons.svg").write_text(sprite, encoding="utf-8")
    (Path(tmp) / "sheet.html").write_text(html, encoding="utf-8")
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([EDGE[0], "--headless", "--disable-gpu", "--allow-file-access-from-files", f"--user-data-dir={tmp}/p", "--window-size=1060,520", f"--screenshot={out}", (Path(tmp) / "sheet.html").as_uri()], check=True, timeout=90, capture_output=True)
print(out, len(ids), "icons")
