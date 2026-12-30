# Draws the pictures of Kanade's own palettes, as SVG beside this file: the
# maple branch of Momiji and the rainy street of Shibuya (KAN-130), the
# fireworks and the lanterns of Matsuri (KAN-152), the walnut and the dials
# of Hi-fi 70 (KAN-153), the northern lights and the firs of Aurore (KAN-154),
# the golden cracks of Kintsugi (KAN-151), the platform's edge of Dernier train
# (KAN-223), the tiles and the painted wall of Sentō (KAN-224), the stitches of
# Sashiko (KAN-226).
# Run it again after a change: `python src/assets/draw.py`. Nothing random
# from one run to the next (the seeds are fixed), so a change shows as itself
# in a diff.
#
# The street lies under text: no colour of it may be brighter than the grey
# the interface counts on (`scene.brightest` of PALETTES, lib/appearance.ts;
# appearance.test.ts reads the colours of the SVG).
import math
import random
from pathlib import Path

HERE = Path(__file__).parent


def num(value):
    """A coordinate, short: one decimal, no « .0 »."""
    text = f"{value:.1f}"
    return text[:-2] if text.endswith(".0") else text


def write(name, width, height, body, defs="", fills=None):
    fit = f" preserveAspectRatio='{fills}'" if fills else ""
    svg = (
        f"<svg xmlns='http://www.w3.org/2000/svg' width='{width}' height='{height}' "
        f"viewBox='0 0 {width} {height}'{fit}>\n"
    )
    if defs:
        svg += f"<defs>\n{defs}\n</defs>\n"
    svg += body + "\n</svg>\n"
    (HERE / name).write_text(svg, encoding="utf-8", newline="\n")
    print(name, len(svg) // 1024 + 1, "KB")


# --- Momiji: a branch of Japanese maple ----------------------------------

# The seven lobes of a leaf: their angle from its tip, their length.
LOBES = [(-132, 0.42), (-84, 0.72), (-42, 0.93), (0, 1.0), (42, 0.93), (84, 0.72), (132, 0.42)]


def leaf_path(size=50):
    """A leaf around its stem's end, its tip up."""

    def at(angle, radius):
        turn = math.radians(angle)
        return f"{num(size * radius * math.sin(turn))} {num(-size * radius * math.cos(turn))}"

    path = f"M{at(180, 0.08)}"
    for i, (angle, length) in enumerate(LOBES):
        wide = 13 if length > 0.5 else 15
        # Out along one side of the lobe, its widest at half its length…
        path += f"Q{at(angle - wide, length * 0.55)} {at(angle, length)}"
        # …and back to the hollow before the next.
        if i + 1 < len(LOBES):
            hollow = (angle + LOBES[i + 1][0]) / 2
            path += f"Q{at(angle + wide, length * 0.55)} {at(hollow, 0.24)}"
        else:
            path += f"Q{at(angle + wide, length * 0.55)} {at(180, 0.08)}"
    return path + "Z"


def veins(size=50):
    path = ""
    for angle, length in LOBES:
        turn = math.radians(angle)
        x, y = size * length * 0.8 * math.sin(turn), -size * length * 0.8 * math.cos(turn)
        path += f"M0 0L{num(x)} {num(y)}"
    # The stem.
    return path + f"M0 0Q{num(size * 0.06)} {num(size * 0.3)} {num(-size * 0.04)} {num(size * 0.55)}"


def momiji():
    defs = (
        f"<g id='l'><path d='{leaf_path()}'/>"
        f"<path d='{veins()}' fill='none' stroke='#2a100c' stroke-opacity='.35' stroke-width='1.1'/></g>"
    )
    wood = "#5a2f22"
    body = [
        # Text passes over it: as one, dim enough for the grey text to read
        # on its brightest leaf (appearance.test.ts).
        "<g opacity='.6'>",
        f"<g fill='none' stroke='{wood}' stroke-linecap='round'>"
        "<path d='M420 8C352 30 306 34 250 62S150 92 96 88' stroke-width='5'/>"
        "<path d='M330 34C318 62 300 86 270 112' stroke-width='3'/>"
        "<path d='M236 68C214 92 204 116 176 136' stroke-width='2.4'/>"
        "<path d='M392 16C390 60 380 96 356 132' stroke-width='3'/></g>"
    ]
    # x, y, turn, scale, colour: from the corner, deep red to orange.
    leaves = [
        (398, 52, 150, 0.92, "#8f2f16"),
        (352, 30, -160, 0.86, "#a03a16"),
        (366, 138, 186, 1.02, "#9c3616"),
        (318, 82, 205, 0.96, "#8a2c18"),
        (290, 46, 158, 0.74, "#a4431a"),
        (266, 118, 196, 0.9, "#a03a16"),
        (228, 70, 168, 0.8, "#8f2f16"),
        (214, 108, 214, 0.62, "#a4431a"),
        (172, 142, 190, 0.84, "#9c3616"),
        (160, 84, 172, 0.66, "#8a2c18"),
        (112, 92, 204, 0.72, "#a4431a"),
        (78, 84, 242, 0.5, "#8f2f16"),
        # Two that fall.
        (308, 196, 248, 0.46, "#8f2f16"),
        (206, 222, 130, 0.36, "#8a2c18"),
    ]
    for x, y, turn, scale, colour in leaves:
        body.append(
            f"<use href='#l' fill='{colour}' "
            f"transform='translate({x} {y}) rotate({turn}) scale({num(scale * 10)[:4]}) scale(.1)'/>"
        )
    body.append("</g>")
    write("momiji.svg", 420, 250, "\n".join(body), defs)


# --- Shibuya: a street in the rain, seen from a café ---------------------

WIDTH, HEIGHT = 1600, 900
CYAN, PINK, AMBER, GREEN, RED, BLUE = (
    "#48bcd4",
    "#d65aa6",
    "#dc9a48",
    "#3fae7c",
    "#cf4b4b",
    "#4a86d8",
)
GROUND = 660


def rect(x, y, w, h, fill, more=""):
    return f"<rect x='{num(x)}' y='{num(y)}' width='{num(w)}' height='{num(h)}' fill='{fill}'{more}/>"


def building(rng, x, w, top, fill, cell, lit, colours):
    """A tower and its windows, those lit as one path per colour."""
    out = [rect(x, top, w, GROUND - top, fill)]
    paths = {}
    cols, rows = int((w - cell) // cell), int((GROUND - top - cell) // (cell * 1.3))
    for col in range(cols):
        for row in range(rows):
            if rng.random() < lit:
                wx, wy = x + cell * (col + 0.75), top + cell * (1.3 * row + 0.8)
                colour = rng.choice(colours)
                paths[colour] = paths.get(colour, "") + f"M{num(wx)} {num(wy)}h{num(cell * 0.55)}v{num(cell * 0.7)}h{num(-cell * 0.55)}z"
    for colour, path in paths.items():
        out.append(f"<path d='{path}' fill='{colour}' opacity='.55'/>")
    return "".join(out)


def sign(x, y, w, h, colour, words, size):
    """A neon sign, its words down it, and its glow."""
    out = [
        rect(x - 10, y - 10, w + 20, h + 20, colour, " opacity='.45' filter='url(#glow)'"),
        rect(x, y, w, h, "#0c1a29", f" rx='6' stroke='{colour}' stroke-width='4'"),
    ]
    step = h / len(words)
    for i, letter in enumerate(words):
        middle = f"{num(x + w / 2)} {num(y + step * (i + 0.5))}"
        # The long vowel's bar stands, in words written down.
        turn = " rotate(90)" if letter == "ー" else ""
        out.append(
            f"<text transform='translate({middle}){turn}' y='{num(size * 0.36)}' "
            f"font-size='{size}' fill='{colour}'>{letter}</text>"
        )
    return "".join(out)


def umbrella(x, y, size, colour):
    """Someone in the rain, under an umbrella: a shadow."""
    s = size
    return (
        f"<path d='M{num(x - 0.16 * s)} {num(y)}L{num(x - 0.2 * s)} {num(y - 0.62 * s)}"
        f"Q{num(x)} {num(y - 0.86 * s)} {num(x + 0.2 * s)} {num(y - 0.62 * s)}L{num(x + 0.16 * s)} {num(y)}Z' fill='#0a1420'/>"
        f"<circle cx='{num(x)}' cy='{num(y - 0.86 * s)}' r='{num(0.12 * s)}' fill='#0a1420'/>"
        f"<path d='M{num(x - 0.56 * s)} {num(y - 0.9 * s)}Q{num(x)} {num(y - 1.62 * s)} {num(x + 0.56 * s)} {num(y - 0.9 * s)}"
        f"Q{num(x + 0.28 * s)} {num(y - 1.02 * s)} {num(x)} {num(y - 0.92 * s)}Q{num(x - 0.28 * s)} {num(y - 1.02 * s)} {num(x - 0.56 * s)} {num(y - 0.9 * s)}Z' fill='{colour}'/>"
    )


def shibuya():
    rng = random.Random(130)
    defs = "\n".join(
        [
            "<linearGradient id='sky' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#0a1526'/>"
            "<stop offset='.55' stop-color='#15324c'/><stop offset='1' stop-color='#2c5f7c'/></linearGradient>",
            "<linearGradient id='road' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#1d3d54'/>"
            "<stop offset='1' stop-color='#0b1724'/></linearGradient>",
            f"<linearGradient id='screen' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='{CYAN}'/>"
            f"<stop offset='.55' stop-color='#6a6fd0'/><stop offset='1' stop-color='{PINK}'/></linearGradient>",
            "<linearGradient id='wood' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#2a1a14'/>"
            "<stop offset='.5' stop-color='#4a2e20'/><stop offset='1' stop-color='#20130f'/></linearGradient>",
            "<linearGradient id='wall' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#2b1a15'/>"
            "<stop offset='1' stop-color='#3a231a'/></linearGradient>",
            f"<radialGradient id='lamp'><stop offset='0' stop-color='{AMBER}' stop-opacity='.75'/>"
            f"<stop offset='.4' stop-color='{AMBER}' stop-opacity='.28'/><stop offset='1' stop-color='{AMBER}' stop-opacity='0'/></radialGradient>",
            "<filter id='glow' x='-60%' y='-60%' width='220%' height='220%'><feGaussianBlur stdDeviation='22'/></filter>",
            "<filter id='wet' x='-60%' y='-20%' width='220%' height='140%'><feGaussianBlur stdDeviation='9 26'/></filter>",
        ]
    )
    body = [rect(0, 0, WIDTH, HEIGHT, "url(#sky)")]

    # The towers far away, then nearer and darker.
    cool = ["#3f7f9c", "#5a8fae", "#b98a4e"]
    for x, w, top in [(380, 120, 210), (500, 90, 300), (590, 130, 150), (730, 100, 260), (840, 150, 90), (1000, 110, 230), (1110, 130, 160), (1250, 100, 280), (1350, 150, 120), (1500, 120, 220)]:
        body.append(building(rng, x, w, top, "#16344c", 15, 0.3, cool))
    for x, w, top in [(440, 170, 360), (690, 120, 400), (930, 130, 350), (1180, 110, 390), (1300, 310, 250)]:
        body.append(building(rng, x, w, top, "#0f2233", 20, 0.34, ["#4d93ad", "#c08d4c", "#7a6bb8"]))

    # A big screen, and the signs.
    body.append(rect(1330, 290, 230, 150, CYAN, " opacity='.4' filter='url(#glow)'"))
    body.append(rect(1330, 290, 230, 150, "url(#screen)", " rx='4'"))
    body.append(
        "<g fill='#0d1c2c' opacity='.55'>"
        + "".join(rect(1352 + i * 21, 365 - h / 2, 10, h, "#0d1c2c", " rx='5'") for i, h in enumerate([22, 48, 84, 60, 104, 72, 40, 66, 28]))
        + "</g>"
    )
    body.append(
        "<g font-family=\"'Yu Gothic UI','Yu Gothic',Meiryo,sans-serif\" font-weight='700' text-anchor='middle'>"
        + sign(612, 384, 60, 200, PINK, "喫茶店", 44)
        + sign(828, 300, 66, 236, CYAN, "音楽堂", 52)
        + sign(1084, 372, 56, 190, AMBER, "ラーメン", 38)
        + sign(1236, 470, 48, 140, GREEN, "薬局", 36)
        + sign(1470, 478, 62, 150, RED, "居酒屋", 38)
        + "</g>"
    )
    # The shops' light along the pavement.
    for x, w, colour in [(440, 160, AMBER), (700, 110, CYAN), (930, 130, AMBER), (1180, 110, PINK), (1310, 280, BLUE)]:
        body.append(rect(x, 612, w, 48, colour, " opacity='.5'"))
        body.append(rect(x, 600, w, 70, colour, " opacity='.3' filter='url(#glow)'"))

    # The road, wet: every light again, upside down and drawn out.
    body.append(rect(0, GROUND, WIDTH, HEIGHT - GROUND, "url(#road)"))
    for x, w, colour in [(612, 60, PINK), (828, 66, CYAN), (1084, 56, AMBER), (1236, 48, GREEN), (1330, 120, "#6a6fd0"), (1470, 62, RED), (470, 90, AMBER), (950, 80, AMBER)]:
        body.append(rect(x, GROUND + 4, w, 210, colour, " opacity='.42' filter='url(#wet)'"))
    # The crossing.
    stripes = ""
    for i in range(11):
        x = 470 + i * 118
        stripes += f"M{num(x)} 735h64l{num((x - 900) * 0.16 + 26)} 110h-92z"
    body.append(f"<path d='{stripes}' fill='#7c9db2' opacity='.42'/>")
    for x, y, size, colour in [(560, 742, 92, "#b5485f"), (726, 716, 64, "#2f7f94"), (905, 752, 104, "#8a5a9c"), (1010, 712, 60, "#16283a"), (1170, 738, 86, "#b87a3c"), (1330, 716, 66, "#3a6cae"), (1500, 768, 118, "#2f8466")]:
        body.append(umbrella(x, y, size, colour))

    # The rain, slanted: nearer, longer and clearer.
    for count, length, width, opacity in [(150, 34, 1, 0.22), (70, 70, 1.6, 0.26)]:
        path = ""
        for _ in range(count):
            x, y = rng.uniform(360, WIDTH + 40), rng.uniform(-30, HEIGHT - 40)
            path += f"M{num(x)} {num(y)}l{num(-length * 0.16)} {num(length)}"
        body.append(f"<path d='{path}' fill='none' stroke='#8fb6c8' stroke-width='{num(width)}' opacity='{opacity}'/>")

    # The café: its wall on the left, the frame of its window, its lamps.
    body.append(rect(0, 0, 380, HEIGHT, "url(#wall)"))
    for y in (90, 180, 270, 360, 450, 540, 630, 720):
        body.append(rect(0, y, 380, 3, "#20130f", " opacity='.7'"))
    for x, y, w, h, colour in [(60, 400, 110, 150, "#7d3f2a"), (206, 366, 96, 128, "#2f6474")]:
        body.append(rect(x - 8, y - 8, w + 16, h + 16, "#1c110d"))
        body.append(rect(x, y, w, h, colour))
        body.append(f"<circle cx='{x + w / 2:g}' cy='{y + h / 2:g}' r='{w * 0.3:g}' fill='#c98f58' opacity='.6'/>")
    body.append(rect(368, 0, 34, HEIGHT, "url(#wood)"))
    body.append(rect(990, 0, 16, 900, "#1a2430", " opacity='.85'"))
    body.append(rect(0, 0, WIDTH, 34, "#1c110d"))
    body.append(rect(0, 846, WIDTH, 54, "#3b2419"))
    body.append(rect(0, 842, WIDTH, 5, "#6a4330"))
    for x, y in [(130, 210), (318, 150), (560, 190)]:
        body.append(rect(x - 1.5, 30, 3, y - 30, "#140c09"))
        body.append(f"<circle cx='{x}' cy='{y + 34}' r='190' fill='url(#lamp)'/>")
        body.append(f"<path d='M{x - 34} {y + 26}Q{x} {y - 34} {x + 34} {y + 26}Z' fill='#1b100c'/>")
        body.append(f"<ellipse cx='{x}' cy='{y + 30}' rx='25' ry='14' fill='#e0a860'/>")
    # A cup on the sill.
    body.append(
        "<g><ellipse cx='700' cy='858' rx='74' ry='10' fill='#1c110d'/>"
        "<path d='M650 800h92q-2 52-46 52t-46-52z' fill='#b9a894'/>"
        "<path d='M740 808q34 2 24 24-8 14-34 10' fill='none' stroke='#b9a894' stroke-width='8'/>"
        "<ellipse cx='696' cy='801' rx='46' ry='8' fill='#4a2a1a'/>"
        "<path d='M680 786q-12-20 2-38t0-36M712 786q-12-20 2-38t0-36' fill='none' stroke='#a9b6bd' stroke-width='5' stroke-linecap='round' opacity='.25'/></g>"
    )
    write("shibuya.svg", WIDTH, HEIGHT, "\n".join(body), defs)


# --- Matsuri: a summer festival at night ----------------------------------

# Text passes over both pictures: each colour is dark enough for the grey
# text, and for the palette's own orange, to read on it (appearance.test.ts).
LANTERN, GOLD, ROSE, VIOLET, WIRE = "#771e14", "#573800", "#721c4e", "#472d84", "#3b3965"
INK = "#250a12"


def burst(x, y, radius, rays, colours, inner=0.16):
    """A firework: trails that widen away from its heart, sparks past them."""
    paths = {colour: "" for colour in colours}
    for i in range(rays):
        colour = colours[i % len(colours)]
        turn = 2 * math.pi * (i + 0.5) / rays
        out = (math.sin(turn), -math.cos(turn))
        side = (-out[1], out[0])
        # One trail in two is shorter.
        reach = radius * (1 if i % 2 == 0 else 0.72)
        width = radius * 0.02 + 0.5

        def at(distance, aside=0.0):
            # The far end falls a little, as sparks do.
            fall = 0.1 * radius * (distance / radius) ** 3
            return f"{num(x + out[0] * distance + side[0] * aside)} {num(y + out[1] * distance + side[1] * aside + fall)}"

        paths[colour] += (
            f"M{at(radius * inner)}L{at(reach * 0.7, width)}L{at(reach * 0.78)}"
            f"L{at(reach * 0.7, -width)}Z"
        )
        for far, size in ((0.88, 0.022), (1.0, 0.03)):
            dot = radius * size + 0.4
            paths[colour] += (
                f"M{at(reach * far, dot)}a{num(dot)} {num(dot)} 0 1 0 {num(-2 * dot * side[0])} "
                f"{num(-2 * dot * side[1])}a{num(dot)} {num(dot)} 0 1 0 {num(2 * dot * side[0])} "
                f"{num(2 * dot * side[1])}z"
            )
    return "".join(f"<path fill='{colour}' d='{path}'/>" for colour, path in paths.items())


def fireworks():
    body = [
        burst(300, 118, 104, 28, [ROSE, GOLD]),
        burst(300, 118, 44, 14, [VIOLET], 0.3),
        burst(128, 78, 58, 20, [GOLD, VIOLET]),
        burst(196, 208, 40, 16, [ROSE]),
        # The trails they rose by.
        f"<path d='M300 262C303 226 302 190 300 160M130 214C126 180 126 150 128 116' fill='none' "
        f"stroke='{WIRE}' stroke-width='1.6' stroke-linecap='round' stroke-dasharray='1 7'/>",
    ]
    write("matsuri-fireworks.svg", 420, 270, "\n".join(body))


def lanterns():
    """One stretch of a garland, four lanterns on it; the next one takes up where it ends."""
    width, height, top, sag = 640, 150, 6, 62
    defs = (
        f"<radialGradient id='h'><stop offset='.35' stop-color='{LANTERN}' stop-opacity='.55'/>"
        f"<stop offset='1' stop-color='{LANTERN}' stop-opacity='0'/></radialGradient>\n"
        f"<radialGradient id='p' cy='.55' r='.62'><stop offset='.45' stop-color='{LANTERN}'/>"
        f"<stop offset='1' stop-color='#54121a'/></radialGradient>\n"
        # Its light, its paper, the hoops, the two rims, its tassel.
        "<g id='l'><circle cy='38' r='50' fill='url(#h)'/>"
        "<path d='M-15 12Q-31 38 -15 64H15Q31 38 15 12Z' fill='url(#p)'/>"
        f"<path d='M-19 20H19M-22 29H22M-23 38H23M-22 47H22M-19 56H19' stroke='{INK}' "
        "stroke-opacity='.55' stroke-width='1.2'/>"
        f"<path d='M-13 7H13V13H-13ZM-13 63H13V69H-13Z' fill='{GOLD}'/>"
        f"<path d='M0 0V7M0 69V80' stroke='{GOLD}' stroke-width='2'/>"
        f"<text y='46' font-size='24' fill='{INK}'>祭</text></g>"
    )
    body = [
        f"<path d='M0 {top}Q{width / 2:g} {top + 2 * sag} {width} {top}' fill='none' "
        f"stroke='{WIRE}' stroke-width='2.5'/>",
        "<g font-family=\"'Yu Gothic UI','Yu Gothic',Meiryo,sans-serif\" font-weight='700' "
        "text-anchor='middle'>",
    ]
    for i in range(4):
        x = width * (i + 0.5) / 4
        along = x / width
        y = top + 2 * along * (1 - along) * 2 * sag
        body.append(f"<use href='#l' x='{num(x)}' y='{num(y)}'/>")
    body.append("</g>")
    write("matsuri-lanterns.svg", width, height, "\n".join(body), defs)


# --- Hi-fi 70: an amplifier in its walnut case ----------------------------

# The text of the classic layout lies right on the wood, and the lists of the
# médiathèque pass over the dials: each colour is dark enough for the grey text
# to read on it (appearance.test.ts). The palette's page colour is the
# lightest of the grain: what reads on it reads on all of the wood.
WALNUT = "#4a2b14"
GRAIN = ["#3f2410", "#442712", "#442712", "#4f2e16"]
FRAME, NEEDLE = "#0d0907", "#120c08"
# The paper of the dials, its edge, the frame's line and the red zone: dim, or
# lit where no text ever passes.
DIM = ("#503610", "#33200c", "#49361f", "#6a1c10")
LIT = ("#f7dfa8", "#d9993f", "#8a6a3c", "#c0341d")


def walnut():
    """Its grain, level lines that waver; the picture repeats both ways."""
    width, height, step = 960, 320, 80
    rng = random.Random(153)
    paths = {}
    y = 2.0
    while y < height - 2:
        colour, thick = rng.choice(GRAIN), rng.choice([0.8, 1.2, 1.2, 2, 3.4])
        # Whole waves over the width: the end meets the start again.
        waves = [(rng.choice([1, 2, 3]), rng.uniform(0, 2 * math.pi), rng.uniform(0.5, 2.2)) for _ in range(2)]

        def at(x):
            return y + sum(a * math.sin(2 * math.pi * n * x / width + p) for n, p, a in waves)

        # Each stretch bends halfway between its ends (T goes on from Q).
        path = f"M0 {num(at(0))}Q{step / 2:g} {num(at(step / 2))} {step} {num(at(step))}"
        for x in range(2 * step, width + 1, step):
            path += f"T{x} {num(at(x))}"
        paths.setdefault((colour, thick), []).append(path)
        y += rng.uniform(2.6, 8.5)
    body = [rect(0, 0, width, height, WALNUT)]
    for (colour, thick), lines in sorted(paths.items()):
        body.append(f"<path d='{''.join(lines)}' fill='none' stroke='{colour}' stroke-width='{thick:g}'/>")
    write("hifi-walnut.svg", width, height, "\n".join(body))


def dial(x, name, level, light):
    """A VU meter, 250 by 140, its needle at `level`, from 0 to 1."""
    _, edge, brass, redline = light
    # Around the needle's foot, below the glass.
    cx, cy, radius, spread = x + 125, 168, 118, 48

    def at(place, reach):
        turn = math.radians(-spread + 2 * spread * place)
        return f"{num(cx + reach * math.sin(turn))} {num(cy - reach * math.cos(turn))}"

    def arc(start, end, reach):
        return f"M{at(start, reach)}A{reach} {reach} 0 0 1 {at(end, reach)}"

    zero = 0.72
    marks = [(0.0, "20"), (0.2, "10"), (0.34, "7"), (0.46, "5"), (0.58, "3"), (zero, "0"), (0.86, "2"), (1.0, "3")]
    ticks = "".join(f"M{at(place, radius)}L{at(place, radius + 7)}" for place, _ in marks)
    between = "".join(
        f"M{at((a + b) / 2, radius)}L{at((a + b) / 2, radius + 4)}" for (a, _), (b, _) in zip(marks, marks[1:])
    )
    out = [
        f"<rect x='{x}' y='0' width='250' height='140' rx='7' fill='{FRAME}' stroke='{brass}' stroke-width='1.5'/>",
        f"<rect x='{x + 9}' y='9' width='232' height='122' rx='3' fill='url(#lit)'/>",
        f"<g fill='none' stroke='{NEEDLE}'><path d='{arc(0, zero, radius)}' stroke-width='1.4'/>"
        f"<path d='{ticks}' stroke-width='1.8'/><path d='{between}' stroke-width='1'/></g>",
        f"<path d='{arc(zero, 1, radius)}' fill='none' stroke='{redline}' stroke-width='6'/>",
    ]
    for place, text in marks:
        px, py = at(place, radius + 13).split()
        turn = -spread + 2 * spread * place
        out.append(f"<text transform='translate({px} {py}) rotate({num(turn)})'>{text}</text>")
    out += [
        f"<text x='{cx}' y='96' font-size='17'>VU</text>",
        f"<text x='{x + 24}' y='122' font-size='11'>{name}</text>",
        # The needle, its shadow on the paper, and the hood over its foot.
        f"<path d='M{num(cx + 3)} {cy + 2}L{at(level + 0.012, radius + 5)}' stroke='{edge}' stroke-width='2.4'/>",
        f"<path d='M{cx} {cy}L{at(level, radius + 6)}' stroke='{NEEDLE}' stroke-width='1.8'/>",
        f"<path d='M{cx - 34} 131a34 20 0 0 1 68 0z' fill='{FRAME}'/>",
    ]
    return "".join(out)


def dials(file, light):
    defs = (
        "<radialGradient id='lit' cx='.5' cy='1' r='.95'>"
        f"<stop offset='.25' stop-color='{light[0]}'/><stop offset='1' stop-color='{light[1]}'/></radialGradient>"
    )
    body = [
        f"<g transform='translate(1 1)' font-family=\"'Segoe UI',Arial,sans-serif\" font-weight='600' "
        f"font-size='10' text-anchor='middle' fill='{NEEDLE}'>",
        dial(0, "L", 0.55, light),
        dial(268, "R", 0.66, light),
        "</g>",
    ]
    write(file, 520, 142, "\n".join(body), defs)


# --- Aurore: northern lights over the firs --------------------------------

# Lists and titles pass over them: each colour is dark enough for the grey
# text to read on it (appearance.test.ts).
VEIL_GREEN, VEIL_TEAL, VEIL_PURPLE, STAR = "#044a31", "#094751", "#492a93", "#33434e"
HILL, FAR_HILL, FIR = "#17464a", "#133740", "#040b11"


def curtain(rng, left, right, foot, tall, light):
    """A veil of light, ray by ray: `foot` and `tall` give the foot of each
    and its height, `light` the gradient it is painted with. It comes out of
    the dark from its left, where the title is."""
    step = 7
    rays = []
    folds = [(rng.uniform(0.05, 0.09), rng.uniform(0, 6)), (rng.uniform(0.15, 0.24), rng.uniform(0, 6))]
    for x in range(left, right, step):
        shine = 0.72 + sum(0.14 * math.sin(n * x + p) for n, p in folds) + rng.uniform(-0.06, 0.06)
        shown = min(1, (x - left) / (0.42 * (right - left)))
        shine = min(1, shine) * shown * shown * (3 - 2 * shown)
        height = tall(x) * (1 + 0.1 * math.sin(folds[1][0] * x) + rng.uniform(-0.05, 0.05))
        # A little wider than its step, so no gap shows between two of them.
        rays.append(
            f"<rect x='{x}' y='{num(foot(x) - height)}' width='{step + 0.4}' height='{num(height)}' "
            f"opacity='{shine:.2f}'/>"
        )
    return f"<g fill='url(#{light})'>{''.join(rays)}</g>"


def aurora():
    width, height = 760, 300
    rng = random.Random(154)
    defs = (
        # From the top of a ray to its foot, where it is the brightest.
        "<linearGradient id='g' x2='0' y2='1'>"
        f"<stop offset='0' stop-color='{VEIL_PURPLE}' stop-opacity='0'/><stop offset='.42' stop-color='{VEIL_PURPLE}'/>"
        f"<stop offset='.72' stop-color='{VEIL_TEAL}'/><stop offset='.92' stop-color='{VEIL_GREEN}'/>"
        f"<stop offset='1' stop-color='{VEIL_GREEN}' stop-opacity='0'/></linearGradient>\n"
        "<linearGradient id='v' x2='0' y2='1'>"
        f"<stop offset='0' stop-color='{VEIL_PURPLE}' stop-opacity='0'/><stop offset='.6' stop-color='{VEIL_PURPLE}'/>"
        f"<stop offset='.9' stop-color='{VEIL_TEAL}'/><stop offset='1' stop-color='{VEIL_TEAL}' stop-opacity='0'/>"
        "</linearGradient>"
    )
    stars = "".join(
        f"M{num(rng.uniform(20, width - 10))} {num(rng.uniform(8, 210))}h.01" for _ in range(34)
    )
    body = [
        f"<path d='{stars}' stroke='{STAR}' stroke-width='2' stroke-linecap='round'/>",
        curtain(
            rng, 190, width,
            lambda x: 118 + 34 * math.sin(x / 88 + 0.6) + 10 * math.sin(x / 31),
            lambda x: 150 + 26 * math.sin(x / 120),
            "v",
        ),
        curtain(
            rng, 20, width,
            lambda x: 196 + 40 * math.sin(x / 105 + 2.4) + 9 * math.sin(x / 37 + 1),
            lambda x: 168 + 34 * math.sin(x / 90 + 1),
            "g",
        ),
    ]
    write("aurore-lights.svg", width, height, "\n".join(body), defs)


def fir(x, foot, tall):
    """The outline of a fir, tier under tier."""
    tiers = 5 if tall > 44 else 4
    side = []
    for i in range(1, tiers + 1):
        down = tall * (0.1 + 0.84 * i / tiers)
        out = tall * 0.24 * (i / tiers) ** 0.85
        # The tip of a branch, then back towards the trunk, a little higher.
        side += [(out, down), (out * 0.52, down - tall * 0.035)]
    side[-1] = (tall * 0.035, tall * 0.94)
    side.append((tall * 0.035, tall + 4))
    top = foot - tall
    points = [(0, 0)] + side + [(-a, b) for a, b in reversed(side)]
    return "M" + "L".join(f"{num(x + a)} {num(top + b)}" for a, b in points) + "Z"


def firs():
    """One stretch of the horizon, its firs in a group over each end; the next
    one takes up where it ends."""
    width, height = 640, 150
    # Empty rows under the ground, left out of sight by the page: scaled, the
    # last row of a picture that repeats bleeds over its first, as a thin line
    # across the sky.
    spare = 2

    def near(x):
        turn = 2 * math.pi * x / width
        return 112 + 13 * math.cos(turn + 2.7) + 5 * math.sin(2 * turn)

    def far(x):
        turn = 2 * math.pi * x / width
        return 98 + 14 * math.sin(turn + 0.8) + 6 * math.cos(3 * turn)

    def ground(line, colour):
        points = "L".join(f"{x} {num(line(x))}" for x in range(0, width + 1, 16))
        return f"<path fill='{colour}' d='M{points}V{height}H0Z'/>"

    rng = random.Random(7)
    group, alone = "", ""
    for x in range(-150, 190, 19):
        # Taller towards the middle of the group.
        size = max(0.0, 1 - abs(x - 14) / 190)
        if rng.random() < 0.2:
            continue
        place = x + rng.uniform(-6, 6)
        high = 20 + 58 * size * rng.uniform(0.62, 1)
        # The group lies across the two ends of the stretch.
        for shift in (0, width):
            if -20 < place + shift < width + 20:
                group += fir(place + shift, near(place) + 5, high)
    for x in (262, 281, 296, 398, 412):
        alone += fir(x, near(x) + 4, rng.uniform(16, 27))
    body = [
        ground(far, FAR_HILL),
        ground(near, HILL),
        f"<path fill='{FIR}' d='{group}{alone}'/>",
    ]
    write("aurore-firs.svg", width, height + spare, "\n".join(body))


# --- Kintsugi: lacquer mended with gold -----------------------------------

# Lists and titles pass over the cracks: their gold is dim enough for the grey
# text, and for the palette's own gold, to read on it (appearance.test.ts).
MEND, MEND_EDGE = "#49300a", "#2e2010"


def crack(rng, points, start, end):
    """A crack through `points`, broken into short straight runs, as an
    outline: `start` and `end` give its width at each end (0: a point)."""
    # Each run breaks in two, a little aside, until they are short.
    line = list(points)
    for _ in range(2):
        broken = [line[0]]
        for (ax, ay), (bx, by) in zip(line, line[1:]):
            long = math.hypot(bx - ax, by - ay)
            if long > 30:
                part, aside = rng.uniform(0.3, 0.7), rng.uniform(-0.08, 0.08)
                broken.append((ax + (bx - ax) * part - (by - ay) * aside, ay + (by - ay) * part + (bx - ax) * aside))
            broken.append((bx, by))
        line = broken
    left, right = [], []
    for i, (x, y) in enumerate(line):
        (ax, ay), (bx, by) = line[max(0, i - 1)], line[min(len(line) - 1, i + 1)]
        long = math.hypot(bx - ax, by - ay)
        along = i / (len(line) - 1)
        # The gold gathers here and there.
        half = (start + (end - start) * along) / 2 * rng.uniform(0.7, 1.25)
        aside = (-(by - ay) / long * half, (bx - ax) / long * half)
        left.append((x + aside[0], y + aside[1]))
        right.append((x - aside[0], y - aside[1]))
    return "M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in left + right[::-1]) + "Z"


def mended(name, width, height, seed, cracks, drops):
    """The cracks, the gold of all of them as one shape, its edge under it."""
    rng = random.Random(seed)
    gold = "".join(crack(rng, *each) for each in cracks)
    # Where two of them meet, a drop of gold.
    for x, y, size in drops:
        gold += f"M{num(x - size)} {num(y)}l{num(size * 0.8)} {num(-size * 0.9)} {num(size)} {num(size * 0.5)} {num(-size * 0.5)} {num(size * 1.1)}z"
    write(
        name,
        width,
        height,
        f"<path fill='{MEND}' stroke='{MEND_EDGE}' stroke-width='1.6' stroke-linejoin='round' "
        f"paint-order='stroke' d='{gold}'/>",
    )


def kintsugi():
    # From the top edge down, a branch to the right edge, another back up: a
    # shard between them.
    mended(
        "kintsugi-corner.svg", 420, 250, 151,
        [
            ([(150, -4), (168, 46), (214, 78), (222, 128), (196, 178), (206, 236)], 4.6, 0),
            ([(214, 78), (276, 98), (330, 68), (372, 78), (424, 38)], 3.4, 4.6),
            ([(330, 68), (320, 32), (344, -4)], 2.6, 2.6),
            ([(222, 128), (270, 156), (300, 206)], 2.6, 0),
        ],
        [(214, 78, 5), (330, 68, 4)],
    )
    # A long one from the right edge, thinner and thinner to the left.
    mended(
        "kintsugi-long.svg", 1200, 190, 1510,
        [
            (
                [(1204, 58), (1130, 88), (1064, 68), (962, 120), (900, 104), (772, 58), (716, 84),
                 (612, 72), (520, 128), (440, 116), (330, 82), (268, 100), (150, 76), (60, 106), (0, 98)],
                5.4, 0,
            ),
            ([(962, 120), (946, 152), (976, 194)], 3.6, 3.2),
            ([(946, 152), (902, 170), (868, 160)], 2.2, 0),
            ([(1064, 68), (1086, 38), (1070, 8)], 2.8, 0),
            ([(772, 58), (746, 32), (762, 4)], 2.6, 0),
            ([(520, 128), (538, 158), (510, 186)], 2.6, 0),
        ],
        [(962, 120, 5.4), (772, 58, 4), (520, 128, 3.6), (1064, 68, 3.6)],
    )


# --- Dernier train: the yellow blocks along a platform's edge -------------


def tactile():
    """One block of the paving, its studs lit from above: it repeats."""
    body = "<rect width='40' height='20' fill='#e3b516'/>"
    body += "<path d='M0 0h40M0 0v20' stroke='#b48d08' stroke-width='1.6'/>"
    for y in (5.5, 14.5):
        for x in (5, 15, 25, 35):
            body += f"<circle cx='{x}' cy='{num(y + 0.7)}' r='3' fill='#a98407'/>"
            body += f"<circle cx='{x}' cy='{num(y)}' r='2.8' fill='#ffdb4d'/>"
    write("train-tactile.svg", 40, 20, body)


# --- Sentō: the tiles of a public bath, and the wall painted over them -----


def tiles(name, one, other, joint, shine):
    """Four glazed tiles, which repeat."""
    side = 30
    body = f"<rect width='60' height='60' fill='{joint}'/>"
    for row in range(2):
        for column in range(2):
            x, y = column * side, row * side
            fill = one if (row + column) % 2 else other
            body += f"<rect x='{x + 1}' y='{y + 1}' width='28' height='28' rx='2' fill='{fill}'/>"
            body += f"<path d='M{x + 4} {num(y + 4.5)}h18' stroke='{shine}' stroke-width='1.6'/>"
    write(name, 60, 60, body)


def pine(x, y, size, needles, trunk):
    """A pine bent by the wind: its trunk, four layers of needles."""
    s = size
    body = (
        f"<path d='M{num(x)} {num(y)}q{num(-4 * s)} {num(-22 * s)} {num(3 * s)} {num(-44 * s)}' "
        f"stroke='{trunk}' stroke-width='{num(4 * s)}' fill='none'/>"
    )
    for dx, dy, wide in ((-13, -26, 17), (13, -34, 18), (-5, -46, 19), (6, -56, 13)):
        body += (
            f"<path d='M{num(x + (dx - wide) * s)} {num(y + dy * s)}"
            f"q{num(wide * s)} {num(-17 * s)} {num(2 * wide * s)} 0"
            f"q{num(-wide * s)} {num(5 * s)} {num(-2 * wide * s)} 0z' fill='{needles}'/>"
        )
    return body


def cloud(x, y, size, fill):
    """A flat cloud, as sign painters do them."""
    s = size
    return (
        f"<path d='M{num(x)} {num(y)}h{num(150 * s)}"
        f"a{num(11 * s)} {num(11 * s)} 0 0 0 0 {num(-22 * s)}h{num(-20 * s)}"
        f"a{num(20 * s)} {num(20 * s)} 0 0 0 {num(-38 * s)} {num(-8 * s)}"
        f"a{num(15 * s)} {num(15 * s)} 0 0 0 {num(-27 * s)} {num(8 * s)}h{num(-60 * s)}"
        f"a{num(11 * s)} {num(11 * s)} 0 0 0 0 {num(22 * s)}z' fill='{fill}'/>"
    )


def mural(name, c):
    """Mount Fuji over the sea. Its right end stays in sight, whatever the width."""
    wide, high, shore = 1200, 380, 258
    defs = (
        f"<linearGradient id='s' x2='0' y2='1'><stop stop-color='{c['sky']}'/>"
        f"<stop offset='.75' stop-color='{c['haze']}'/></linearGradient>"
    )
    body = f"<rect width='{wide}' height='{high}' fill='url(#s)'/>"
    for x, y, size in ((560, 92, 1), (1010, 70, 0.8), (300, 150, 0.7)):
        body += cloud(x, y, size, c["cloud"])
    # Its long slopes, the side in the shade, the snow in tongues.
    body += (
        "<path d='M470 262C640 246 740 150 822 62q10-8 22-5 16 5 32 0 12-3 21 5"
        f"C980 150 1080 246 1250 262z' fill='{c['fuji']}'/>"
        f"<path d='M860 57C930 120 990 220 1250 262L897 262Q868 160 860 57z' fill='{c['shade']}'/>"
        "<path d='M822 62q10-8 22-5 16 5 32 0 12-3 21 5 28 31 56 58l-17 26-15-22-13 40-19-46-15 32"
        f"-16-34-18 44-14-38-20 24-10-24q24-28 46-60z' fill='{c['snow']}'/>"
    )
    for x, y, size in ((640, 196, 0.9), (930, 214, 1.05)):
        body += cloud(x, y, size, c["cloud"])
    body += f"<rect y='{shore}' width='{wide}' height='{high - shore}' fill='{c['sea']}'/>"
    waves = (
        (60, 284, 90), (210, 300, 60), (380, 278, 120), (560, 308, 80), (700, 286, 110),
        (880, 312, 70), (1010, 290, 100), (130, 330, 110), (330, 346, 70), (500, 338, 100),
        (760, 344, 120), (980, 340, 80), (1100, 318, 60),
    )
    path = "".join(f"M{x} {y}h{length}" for x, y, length in waves)
    body += f"<path d='{path}' stroke='{c['foam']}' stroke-width='3'/>"
    body += f"<path d='M1020 300q50-26 120-20t90 14v46H1010z' fill='{c['rock']}'/>"
    body += pine(1070, 286, 1.25, c["pine"], c["trunk"]) + pine(1135, 284, 1.5, c["pine"], c["trunk"])
    body += f"<path d='M500 276q26-12 64-8t44 10z' fill='{c['rock']}'/>"
    body += pine(556, 270, 0.62, c["pine"], c["trunk"])
    # The joints of the tiles it is painted on.
    joints = "".join(f"M{x} 0V{high}" for x in range(38, wide, 38))
    joints += "".join(f"M0 {y}H{wide}" for y in range(38, high, 38))
    body += f"<path d='{joints}' stroke='{c['joint']}' stroke-width='1.4' stroke-opacity='.5'/>"
    write(name, wide, high, body, defs, "xMaxYMin slice")


def sento():
    # The text of the page passes over the painting: each colour is as near to
    # a real one as the grey, the errors, the successes and the main colour let
    # it be (4.5:1, appearance.test.ts).
    tiles("sento-tiles-light.svg", "#9fd3de", "#93cbd8", "#eaf6f7", "#c5e7ed")
    tiles("sento-tiles-dark.svg", "#16444f", "#133d48", "#0a242c", "#205260")
    mural("sento-mural-light.svg", dict(
        sky="#cdeaf3", haze="#eef8f8", cloud="#ffffff", fuji="#a9cfe6", shade="#9ac4df",
        snow="#ffffff", sea="#a8dbe3", foam="#e8f8fa", rock="#c6d3c4", pine="#9ec9a7",
        trunk="#cbbcae", joint="#ffffff",
    ))
    mural("sento-mural-dark.svg", dict(
        sky="#0f2740", haze="#1d4152", cloud="#2c4f60", fuji="#1c3d63", shade="#163352",
        snow="#3d5663", sea="#17454f", foam="#295a63", rock="#24423c", pine="#285445",
        trunk="#4a3a30", joint="#0c2028",
    ))


# --- Sashiko: hemp leaves (asanoha), in running stitches ------------------


def hemp_leaves(name, thread):
    """A lattice of triangles, each joined to its middle, which repeats."""
    side = 56
    high = side * math.sqrt(3)
    lines = set()

    def line(a, b):
        lines.add(tuple(sorted((round(x, 2), round(y, 2)) for x, y in (a, b))))

    for row in range(-1, 3):
        for column in range(-1, 3):
            x, y = column * side + (row % 2) * side / 2, row * high / 2
            corner, beside = (x, y), (x + side, y)
            below, before = (x + side / 2, y + high / 2), (x - side / 2, y + high / 2)
            for end in (beside, below, before):
                line(corner, end)
            for triangle in ((corner, beside, below), (corner, before, below)):
                middle = (sum(p[0] for p in triangle) / 3, sum(p[1] for p in triangle) / 3)
                for end in triangle:
                    line(end, middle)
    path = ""
    for a, b in sorted(lines):
        # Whole stitches, and a hole kept where the lines meet.
        long = math.dist(a, b)
        across, down = (b[0] - a[0]) / long, (b[1] - a[1]) / long
        count = max(2, round(long / 8))
        step = (long - 4) / count
        stitch = step * 0.62
        for i in range(count):
            start = 2 + step * i + (step - stitch) / 2
            end = start + stitch
            ends = [(a[0] + across * t, a[1] + down * t) for t in (start, end)]
            # Only what the tile shows.
            if all(x < -2 or x > side + 2 or y < -2 or y > high + 2 for x, y in ends):
                continue
            path += "M{} {}L{} {}".format(*(num(v) for point in ends for v in point))
    body = f"<path d='{path}' stroke='{thread}' stroke-width='1.7' stroke-linecap='round'/>"
    write(name, side, num(high), body)


def sashiko():
    # Text passes over them: threads dim enough for it (4.5:1).
    hemp_leaves("sashiko-dark.svg", "#3a507d")
    hemp_leaves("sashiko-light.svg", "#c0cce1")


if __name__ == "__main__":
    momiji()
    shibuya()
    fireworks()
    lanterns()
    walnut()
    dials("hifi-dials.svg", DIM)
    dials("hifi-dials-lit.svg", LIT)
    aurora()
    firs()
    kintsugi()
    tactile()
    sento()
    sashiko()
