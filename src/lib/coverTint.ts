// The colour of a cover (KAN-221), on the page and the « En cours » column
// when Apparence › Thème asks for it: the one a cover is mostly of, then as
// much of it as leaves everything written there readable.
import { accentColors, surfacesOf, type Appearance, type Theme } from "./appearance";
import { contrast, mix, toHex } from "./color";

/** The side of the picture looked at, in pixels: a cover that small keeps its colours. */
const SIDE = 32;
/** Kinds of red, of yellow, of green…, half of one on each side of pure red. */
const HUES = 12;
/** Under it, from 0 to 255, a pixel is a grey. */
const GREY = 24;
/** A cover with fewer coloured pixels is a grey one. */
const COLOURED = 0.05;

/**
 * The colour a picture is mostly of, `#rrggbb`: the average of its most
 * present hue, the vivid pixels counting more; of all of it when it is grey.
 * `pixels`: red, green, blue and opacity, as a canvas gives them.
 */
export function mainColour(pixels: ArrayLike<number>): string {
  const count = pixels.length / 4;
  const all = [0, 0, 0];
  /** Of each hue: its weight, then its red, its green and its blue. */
  const hues = Array.from({ length: HUES }, () => [0, 0, 0, 0]);
  let coloured = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const [r, g, b] = rgb;
    const most = Math.max(r, g, b);
    const chroma = most - Math.min(r, g, b);
    rgb.forEach((c, at) => (all[at] += c));
    if (chroma < GREY) continue;
    coloured += 1;
    // From 0 to 6 round the wheel, red at 0.
    let turn = 4 + (r - g) / chroma;
    if (most === r) turn = 6 + (g - b) / chroma;
    else if (most === g) turn = 2 + (b - r) / chroma;
    const hue = hues[Math.floor((((turn + 3 / HUES) % 6) * HUES) / 6)];
    hue[0] += chroma;
    rgb.forEach((c, at) => (hue[at + 1] += c * chroma));
  }
  if (coloured < count * COLOURED) return toHex([all[0] / count, all[1] / count, all[2] / count]);
  const [weight, r, g, b] = hues.reduce((a, c) => (c[0] > a[0] ? c : a));
  return toHex([r / weight, g / weight, b / weight]);
}

/** Covers whose colour is kept, by URL: a few bytes each, the oldest gives way. */
const MOST = 500;
const known = new Map<string, Promise<string | null>>();

/** The main colour of the cover at `url`, worked out once; null when it cannot be read. */
export function coverColour(url: string): Promise<string | null> {
  const before = known.get(url);
  if (before) return before;
  const colour = read(url).catch(() => null);
  known.set(url, colour);
  if (known.size > MOST) known.delete(known.keys().next().value as string);
  return colour;
}

async function read(url: string): Promise<string | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = SIDE;
  canvas.height = SIDE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, SIDE, SIDE);
  return mainColour(context.getImageData(0, 0, SIDE, SIDE).data);
}

/** How much of the text is in the foot of a button and in a row under the mouse (base.css). */
export const EDGE = { light: 0.58, dark: 0.53 };
export const HOVER = 0.08;

/** Over the 4.5 of AA: on its way to the page, a pale tint gets slightly darker than both. */
const WORDS = 4.6;

/**
 * The tint a cover of this colour gives: the colour itself, darkened on the
 * dark theme, lightened on the light one, just enough for what lies on it.
 * The text, the grey text, errors and successes read on it, and on a row
 * under the mouse there (AA); the buttons and the main colour show (3:1),
 * down to where it has gone.
 */
export function tintOf(colour: string, appearance: Appearance, theme: Theme): string {
  const { text, muted, error, ok, panel, bg } = surfacesOf(appearance, theme);
  const words = [text, muted, error, ok];
  const drawings = [mix(text, panel, EDGE[theme]), accentColors(appearance, theme).accent];
  const reads = (tint: string) =>
    [tint, mix(text, tint, HOVER)].every((on) => words.every((c) => contrast(c, on) >= WORDS)) &&
    [panel, bg].every((page) =>
      [1, 0.75, 0.5, 0.25].every((left) =>
        drawings.every((c) => contrast(c, mix(tint, page, left)) >= 3),
      ),
    );
  const away = theme === "dark" ? "#000000" : "#ffffff";
  let percent = 100;
  let tint = colour;
  while (percent > 0 && !reads(tint)) {
    percent -= 1;
    tint = mix(colour, away, percent / 100);
  }
  return tint;
}
