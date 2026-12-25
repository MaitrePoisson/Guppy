# Copyright (c) 2026 Maître Poisson.
# All rights reserved except under the conditions of the LICENSE file.
import sys
from PIL import Image, ImageDraw

def shrink(paths, colors):
    for path in paths:
        image = Image.open(path).convert("RGB")
        image.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)

def sheet(out, columns, tile_width, paths):
    tiles = []
    for path in paths:
        image = Image.open(path).convert("RGB")
        height = round(image.height * tile_width / image.width)
        tiles.append((path, image.resize((tile_width, height), Image.LANCZOS)))
    row_height = max(tile.height for _, tile in tiles) + 18
    rows = -(-len(tiles) // columns)
    canvas = Image.new("RGB", (columns * (tile_width + 8) + 8, rows * (row_height + 8) + 8), "#808080")
    draw = ImageDraw.Draw(canvas)
    for index, (path, tile) in enumerate(tiles):
        x = 8 + (index % columns) * (tile_width + 8)
        y = 8 + (index // columns) * (row_height + 8)
        draw.text((x, y), path.replace("\\", "/").rsplit("/", 1)[-1], fill="white")
        canvas.paste(tile, (x, y + 16))
    canvas.save(out, optimize=True)

command, *args = sys.argv[1:]
if command == "shrink":
    shrink(args[1:], int(args[0]))
elif command == "sheet":
    sheet(args[0], int(args[1]), int(args[2]), args[3:])
elif command == "compare":
    from PIL import ImageChops
    out, before, after, *_ = args
    a, b = Image.open(before).convert("RGB"), Image.open(after).convert("RGB")
    r, g, bl = ImageChops.difference(a, b).split()
    diff = ImageChops.lighter(ImageChops.lighter(r, g), bl).point(lambda v: 255 if v > 8 else 0)
    share = 100 * diff.histogram()[255] / (a.width * a.height)
    ratio = 900 / a.width
    size = (900, round(a.height * ratio))
    board = Image.new("RGB", (1816, size[1] + 24), "#808080")
    draw = ImageDraw.Draw(board)
    draw.text((8, 6), "before (1.15.2)", fill="white")
    draw.text((916, 6), "after (Lagon)", fill="white")
    board.paste(a.resize(size, Image.LANCZOS), (8, 24))
    board.paste(b.resize(size, Image.LANCZOS), (908, 24))
    board.save(out, optimize=True)
    print(f"{share:.1f}% of the pixels differ")
elif command == "share":
    from PIL import ImageChops
    theme, *rest = args
    differ = total = 0
    for name in sorted(path.rsplit("/", 1)[-1] for path in rest if path.rsplit("/", 1)[-1].startswith(theme + "-") and "/before/" in path.replace("\\", "/")):
        a = Image.open(f"docs/screenshots/before/{name}").convert("RGB")
        b = Image.open(f"docs/screenshots/after/{name}").convert("RGB")
        r, g, bl = ImageChops.difference(a, b).split()
        diff = ImageChops.lighter(ImageChops.lighter(r, g), bl).point(lambda v: 255 if v > 8 else 0)
        differ += diff.histogram()[255]
        total += a.width * a.height
    print(f"{theme}: {100 * differ / total:.1f}% of the pixels of the {theme} captures differ")
