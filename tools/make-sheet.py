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
