// @vitest-environment jsdom
// jsdom draws nothing: the image and the canvas are stand-ins, the colours
// are worked out on pixels written here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../dev/sheets";
import { accentColors, DEFAULT_APPEARANCE, PALETTES, surfacesOf } from "./appearance";
import { contrast, mix, parseHex, toHex, type Rgb } from "./color";
import { EDGE, HOVER, mainColour, tintOf } from "./coverTint";

/** The pixels of a picture: so many of each colour. */
const picture = (...colours: [string, number][]) =>
  colours.flatMap(([hex, count]) =>
    Array.from({ length: count }, () => [...parseHex(hex), 255]).flat(),
  );

describe("the main colour of a cover (KAN-221)", () => {
  it("is the one of a plain cover, white and black included", () => {
    for (const hex of ["#ffffff", "#000000", "#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff"])
      expect(mainColour(picture([hex, 50])), hex).toBe(hex);
    for (const hex of ["#ff00ff", "#c0392b", "#2b6fc0", "#7f8c8d"])
      expect(mainColour(picture([hex, 50])), hex).toBe(hex);
  });

  it("is its most present hue, not the grey around it nor the mean of them all", () => {
    expect(mainColour(picture(["#101010", 60], ["#c02020", 30], ["#2020c0", 10]))).toBe("#c02020");
    // Two reds, one on each side of the wheel's start, are one hue.
    expect(mainColour(picture(["#ff0008", 20], ["#ff0800", 20], ["#00c000", 30]))).toBe("#ff0404");
    // A vivid blue says more than a larger dull brown.
    expect(mainColour(picture(["#4a3a30", 50], ["#1040ff", 20]))).toBe("#1040ff");
  });

  it("is the grey of a cover with next to no colour", () => {
    expect(mainColour(picture(["#202020", 98], ["#ff0000", 2]))).toBe("#241f1f");
  });
});

describe("the tint it gives (KAN-221)", () => {
  const SHOWN = PALETTES.flatMap((palette) =>
    palette.modes.map((mode) => ({
      mode,
      look: {
        ...DEFAULT_APPEARANCE,
        palette: palette.id,
        accent: palette.accent.light,
      },
      at: `${palette.id} ${mode}`,
    })),
  );
  /** White, black, very saturated ones, and quieter ones. */
  const COVERS = [
    "#ffffff",
    "#000000",
    "#808080",
    "#ff0000",
    "#00ff00",
    "#0000ff",
    "#ffff00",
    "#00ffff",
    "#ff00ff",
    "#ff8800",
    "#8b4513",
    "#123a2c",
    "#f5d0c5",
    // The most vivid and a paler one, all round the wheel.
    ...[0, 1, 2].flatMap((from) =>
      [0, 64, 128, 192].flatMap((next) => {
        const turned = (rgb: number[]) =>
          toHex([rgb[from], rgb[(from + 1) % 3], rgb[(from + 2) % 3]]);
        return [turned([255, next, 0]), turned([255, 0, next]), turned([255, 128 + next / 2, 128])];
      }),
    ),
  ];

  it("leaves all that is written on it readable, from its top to its foot, under the mouse too", () => {
    for (const { look, mode, at } of SHOWN) {
      const { text, muted, error, ok, panel, bg } = surfacesOf(look, mode);
      const { accent } = accentColors(look, mode);
      for (const cover of COVERS) {
        const tint = tintOf(cover, look, mode);
        for (const ground of [panel, bg])
          for (const left of [1, 0.75, 0.5, 0.25]) {
            const there = mix(tint, ground, left);
            const where = `${at} ${cover} ${left * 100} % on ${ground}`;
            for (const colour of [text, muted, error, ok]) {
              expect(contrast(colour, there), `${where} ${colour}`).toBeGreaterThanOrEqual(4.5);
              // Or as readable as on the bare page, where that is less.
              const bare = contrast(colour, mix(text, ground, HOVER));
              expect(
                contrast(colour, mix(text, there, HOVER)),
                `${where} ${colour} under the mouse`,
              ).toBeGreaterThanOrEqual(Math.min(4.5, bare));
            }
            expect(contrast(accent, there), `${where} accent`).toBeGreaterThanOrEqual(3);
            const edge = mix(text, panel, EDGE[mode]);
            expect(contrast(edge, there), `${where} edge`).toBeGreaterThanOrEqual(3);
          }
      }
    }
  });

  it("is the cover's own colour where it can be, and otherwise as near as can be", () => {
    // Dark enough for the dark theme, pale enough for the light one.
    expect(tintOf("#0d2b21", DEFAULT_APPEARANCE, "dark")).toBe("#0d2b21");
    expect(tintOf("#fdf6ee", DEFAULT_APPEARANCE, "light")).toBe("#fdf6ee");
    // Too bright, or too dark: still its hue, and far from the panel.
    for (const [cover, strongest] of [
      ["#ff0000", 0],
      ["#00ff00", 1],
      ["#0000ff", 2],
    ] as const) {
      const dark = parseHex(tintOf(cover, DEFAULT_APPEARANCE, "dark"));
      expect(Math.max(...dark), cover).toBe(dark[strongest]);
      expect(dark[strongest], cover).toBeGreaterThan(50);
      const light = parseHex(tintOf(cover, DEFAULT_APPEARANCE, "light"));
      expect(light[strongest], cover).toBe(255);
      expect(Math.min(...light), cover).toBeLessThan(240);
    }
  });

  it("counts on what the style sheet draws: the buttons' edge, the row under the mouse", () => {
    const share = (rule: RegExp) => Number(rule.exec(app)?.[1]) / 100;
    expect(share(/--hover: color-mix\(in srgb, var\(--text\) (\d+)%/)).toBe(HOVER);
    expect(share(/:root \{\s*--edge-share: (\d+)%/)).toBe(EDGE.light);
    expect(share(/:root\[data-theme="dark"\] \{\s*--edge-share: (\d+)%/)).toBe(EDGE.dark);
  });
});

describe("the cover read", () => {
  let drawn: Rgb = [200, 30, 30];
  let decoded = 0;
  let context = true;

  beforeEach(() => {
    drawn = [200, 30, 30];
    decoded = 0;
    context = true;
    vi.resetModules();
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        decode() {
          decoded += 1;
          return this.src.includes("broken")
            ? Promise.reject(new Error("not an image"))
            : Promise.resolve();
        }
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        (context
          ? {
              drawImage: vi.fn(),
              getImageData: () => ({
                data: Uint8ClampedArray.from([...drawn, 255, ...drawn, 255]),
              }),
            }
          : null) as never,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("gives its colour, worked out once for each cover", async () => {
    const { coverColour } = await import("./coverTint");
    expect(await coverColour("blob:one")).toBe("#c81e1e");
    drawn = [30, 30, 200];
    expect(await coverColour("blob:one")).toBe("#c81e1e");
    expect(await coverColour("blob:two")).toBe("#1e1ec8");
    expect(decoded).toBe(2);
  });

  it("gives none for a cover that cannot be read, nor drawn", async () => {
    const { coverColour } = await import("./coverTint");
    expect(await coverColour("blob:broken")).toBeNull();
    context = false;
    expect(await coverColour("blob:one")).toBeNull();
  });

  it("keeps the last 500", async () => {
    const { coverColour } = await import("./coverTint");
    for (let i = 0; i <= 500; i += 1) await coverColour(`blob:${i}`);
    expect(decoded).toBe(501);
    await coverColour("blob:500");
    await coverColour("blob:1");
    expect(decoded).toBe(501);
    await coverColour("blob:0");
    expect(decoded).toBe(502);
  });
});
