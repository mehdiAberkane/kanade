"""Draws the icons of the buttons of the window's thumbnail in the taskbar
(KAN-70, src/thumbs.rs): previous, play, pause, next.

White glyphs with a dark outline, read on the taskbar's dark and light
themes alike. Drawn on a grid of 16 units, at each size an icon may be
shown (Windows loads the one of its icon size, then scales it), then saved
as .ico next to this file. Run with Pillow:

    python draw.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
SIZES = [16, 20, 24, 32, 40, 48, 64]
# Drawn this many times larger, then reduced: smooth edges.
OVER = 8
FILL = (255, 255, 255, 255)
OUTLINE = (32, 32, 32, 255)

# Each glyph: rectangles (x0, y0, x1, y1) and triangles, on 16 units.
GLYPHS = {
    "previous": {
        "rects": [(3.5, 4, 5.5, 12)],
        "polys": [[(12.5, 4), (6, 8), (12.5, 12)]],
    },
    "play": {
        "rects": [],
        "polys": [[(5, 3), (13, 8), (5, 13)]],
    },
    "pause": {
        "rects": [(4, 3.5, 7, 12.5), (9, 3.5, 12, 12.5)],
        "polys": [],
    },
    "next": {
        "rects": [(10.5, 4, 12.5, 12)],
        "polys": [[(3.5, 4), (10, 8), (3.5, 12)]],
    },
}


def glyph(name: str, size: int) -> Image.Image:
    big = size * OVER
    unit = big / 16
    mask = Image.new("L", (big, big), 0)
    pen = ImageDraw.Draw(mask)
    for x0, y0, x1, y1 in GLYPHS[name]["rects"]:
        pen.rectangle([x0 * unit, y0 * unit, x1 * unit - 1, y1 * unit - 1], fill=255)
    for points in GLYPHS[name]["polys"]:
        pen.polygon([(x * unit, y * unit) for x, y in points], fill=255)
    # The outline: the glyph grown by one pixel of the final size.
    grown = mask.filter(ImageFilter.MaxFilter(2 * OVER + 1))
    image = Image.new("RGBA", (big, big), OUTLINE)
    image.putalpha(grown.point(lambda a: a * OUTLINE[3] // 255))
    white = Image.new("RGBA", (big, big), FILL)
    image.paste(white, (0, 0), mask)
    return image.resize((size, size), Image.LANCZOS)


def main() -> None:
    for name in GLYPHS:
        images = [glyph(name, size) for size in SIZES]
        largest = images[-1]
        largest.save(
            HERE / f"{name}.ico",
            format="ICO",
            sizes=[(size, size) for size in SIZES],
            append_images=images[:-1],
        )


if __name__ == "__main__":
    main()
