// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import firsDrawing from "../assets/aurore-firs.svg?raw";
import lightsDrawing from "../assets/aurore-lights.svg?raw";
import dialsDrawing from "../assets/hifi-dials.svg?raw";
import walnutDrawing from "../assets/hifi-walnut.svg?raw";
import cornerDrawing from "../assets/kintsugi-corner.svg?raw";
import longDrawing from "../assets/kintsugi-long.svg?raw";
import fireworksDrawing from "../assets/matsuri-fireworks.svg?raw";
import lanternsDrawing from "../assets/matsuri-lanterns.svg?raw";
import momijiDrawing from "../assets/momiji.svg?raw";
import nightMural from "../assets/sento-mural-dark.svg?raw";
import dayMural from "../assets/sento-mural-light.svg?raw";
import nightTiles from "../assets/sento-tiles-dark.svg?raw";
import dayTiles from "../assets/sento-tiles-light.svg?raw";
import whiteThread from "../assets/sashiko-dark.svg?raw";
import blueThread from "../assets/sashiko-light.svg?raw";
import shibuyaDrawing from "../assets/shibuya.svg?raw";
import { app } from "../dev/sheets";
import themes from "../themes.css?raw";
import {
  ACCENTS,
  accentColors,
  alwaysDark,
  applyAppearance,
  cacheAppearance,
  cachedAppearance,
  choosePalette,
  coverLook,
  DEFAULT_APPEARANCE,
  fontFamily,
  FONTS,
  GLASS_SATURATE,
  glassOf,
  NEON_COLORS,
  neonSeconds,
  offeredAccent,
  overlayAccent,
  overlayOf,
  PALETTES,
  paletteOf,
  presetOf,
  PRESETS,
  resolveTheme,
  sceneOf,
  shownPalette,
  surfacesOf,
  themeOf,
  wavesOf,
  ROW_HEIGHTS,
  rowHeight,
  selectedRow,
  stepZoom,
  TEXT_SIZES,
  textRatio,
  TRANSPARENCIES,
  veilColor,
  ZOOM_LEVELS,
  type Appearance,
  type FontChoice,
  type NeonSpeed,
  type PaletteId,
  type Theme,
  type Transparency,
} from "./appearance";
import { contrast, luminance, mix, toHex, type Rgb } from "./color";
import type { Modules } from "./modules";

/** The text colours of App.css, per theme and contrast. */
const TEXT = {
  light: {
    normal: { text: "#1f1f1f", muted: "#5f5f5f", panel: "#ffffff", bg: "#f6f6f6" },
    high: { text: "#000000", muted: "#262626", panel: "#ffffff", bg: "#ffffff" },
  },
  dark: {
    normal: { text: "#f0f0f0", muted: "#a8a8a8", panel: "#282828", bg: "#1e1e1e" },
    high: { text: "#ffffff", muted: "#e0e0e0", panel: "#000000", bg: "#000000" },
  },
};
const THEMES: Theme[] = ["light", "dark"];
/** The text of the panels, the base palette's: text, grey text, errors, successes. */
const panelText = (theme: Theme, palette: PaletteId = "base") => {
  const c = surfacesOf({ palette, highContrast: false }, theme);
  return [c.text, c.muted, c.error, c.ok];
};
/** Colours a user might pick, the hard ones included. */
const FREE = [
  "#ffff00",
  "#ffffff",
  "#000000",
  "#00ff00",
  "#00ffff",
  "#ff0000",
  "#808080",
  "#1e3a8a",
];

describe("main colour", () => {
  for (const theme of THEMES) {
    for (const high of [false, true]) {
      const level = high ? "high" : "normal";
      const ratio = textRatio(high);
      const colours = TEXT[theme][level];
      it(`keeps buttons, links and selected rows readable (${theme}, ${level} contrast)`, () => {
        for (const accent of [...ACCENTS.map((a) => a.light), ...FREE]) {
          const shown = accentColors({ accent, highContrast: high }, theme);
          expect(contrast(shown.accent, shown.accentText), accent).toBeGreaterThanOrEqual(ratio);
          expect(contrast(shown.accent, colours.panel), accent).toBeGreaterThanOrEqual(ratio);
          const row = selectedRow(shown.accent, theme, high);
          expect(contrast(colours.text, row), accent).toBeGreaterThanOrEqual(ratio);
        }
      });
    }
  }

  it("shows the offered colours as they are, each theme its variant", () => {
    for (const a of ACCENTS) {
      expect(accentColors({ accent: a.light, highContrast: false }, "light").accent).toBe(a.light);
      expect(accentColors({ accent: a.light, highContrast: false }, "dark").accent).toBe(a.dark);
    }
    expect(accentColors(DEFAULT_APPEARANCE, "dark")).toEqual({
      accent: "#a78bfa",
      accentText: "#141414",
    });
  });
});

describe("in the médiathèque (KAN-66)", () => {
  /** Its panels on the dark theme, darker than the classic ones (App.css). */
  const PANEL = "#181818";

  it("keeps buttons, links, selected rows and grey text readable on its darker panels", () => {
    for (const accent of [...ACCENTS.map((a) => a.light), ...FREE]) {
      const shown = accentColors({ accent, highContrast: false }, "dark");
      expect(contrast(shown.accent, PANEL), accent).toBeGreaterThanOrEqual(4.5);
      const row = mix(shown.accent, PANEL, 0.22);
      expect(contrast(TEXT.dark.normal.text, row), accent).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(TEXT.dark.normal.muted, PANEL)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("over a background", () => {
  /** Grey text on a panel at 84 % (App.css, --glass) over what is behind. */
  const onGlass = (theme: Theme, behind: string) => {
    const { muted, panel } = TEXT[theme].normal;
    return contrast(muted, mix(panel, behind, 0.84));
  };

  it("keeps grey text at 4.5:1 on a white or black image under the default veil", () => {
    const dim = DEFAULT_APPEARANCE.backgroundDim / 100;
    expect(onGlass("dark", mix("#000000", "#ffffff", dim))).toBeGreaterThanOrEqual(4.5);
    expect(onGlass("light", mix("#ffffff", "#000000", dim))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps grey text at 4.5:1 where the neon is brightest", () => {
    const lights = [
      ...NEON_COLORS.map((c) => c.color),
      ...ACCENTS.flatMap((a) => [a.light, a.dark]),
    ];
    for (const theme of THEMES) {
      for (const light of lights) {
        // The neon's heart: 85 % of its colour on the page (App.css).
        const behind = mix(light, TEXT[theme].normal.bg, 0.85);
        expect(onGlass(theme, behind), `${theme} ${light}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("veils the image dark on the dark theme, light on the light one", () => {
    expect(veilColor("dark", 40)).toBe("rgb(0 0 0 / 40%)");
    expect(veilColor("light", 0)).toBe("rgb(255 255 255 / 0%)");
  });
});

/** CSS saturate() in sRGB, as the Filter Effects spec writes it: the image under the glass. */
function saturated(c: Rgb): string {
  const s = GLASS_SATURATE;
  const matrix = [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
  return toHex(
    matrix.map((row) =>
      Math.min(255, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2])),
    ) as unknown as Rgb,
  );
}

/**
 * Every colour a drawing names. What it draws between them (gradients, blur,
 * see-through shapes) is a mix of them: never brighter than the brightest.
 */
function coloursOf(svg: string): string[] {
  return [...new Set(svg.match(/#[0-9a-f]{6}\b/gi) ?? [])].map((c) => c.toLowerCase());
}

describe("the glass of the panels (KAN-116)", () => {
  const DIMS = Array.from({ length: 19 }, (_, i) => i * 5);
  const ACCENT_CHOICES = [...ACCENTS.map((a) => a.light), ...FREE];
  /** What may be behind: an image (or the cover), with the neon or not, the neon alone, Mica. */
  const BEHIND = [
    { image: true, mica: false, neon: false },
    { image: true, mica: false, neon: true },
    { image: false, mica: false, neon: true },
    { image: false, mica: true, neon: false },
  ];
  const glassFor = (
    theme: Theme,
    transparency: Transparency,
    dim: number,
    behind: (typeof BEHIND)[number] = BEHIND[0],
  ) =>
    glassOf(
      {
        ...DEFAULT_APPEARANCE,
        transparency,
        backgroundDim: dim,
        neon: { ...DEFAULT_APPEARANCE.neon, enabled: behind.neon },
      },
      theme,
      behind,
    );
  /**
   * The panel over the worst under it: a white image under the dark veil, a
   * black one under the light veil; the neon or Mica as bright, or as dark,
   * as can be.
   */
  const worstPanel = (
    theme: Theme,
    glass: { tint: string; opacity: number },
    dim: number,
    behind: (typeof BEHIND)[number],
  ) => {
    const anything = behind.neon || behind.mica;
    const [veil, image] = theme === "dark" ? ["#000000", "#ffffff"] : ["#ffffff", "#000000"];
    const under = anything ? image : mix(veil, image, dim / 100);
    return mix(glass.tint, under, glass.opacity);
  };

  it("keeps all the text of the panels and the main colour readable on Verre, whatever is behind", () => {
    for (const theme of THEMES) {
      for (const dim of DIMS) {
        for (const behind of BEHIND) {
          const glass = glassFor(theme, "glass", dim, behind);
          if (!glass) throw new Error("Verre has a glass");
          const panel = worstPanel(theme, glass, dim, behind);
          const at = `${theme} ${String(dim)} % ${JSON.stringify(behind)}`;
          expect(panel, at).toBe(glass.worst);
          for (const colour of panelText(theme)) {
            expect(contrast(colour, panel), `${at} ${colour}`).toBeGreaterThanOrEqual(4.5);
          }
          for (const accent of ACCENT_CHOICES) {
            const shown = accentColors({ accent, highContrast: false }, theme, glass);
            expect(contrast(shown.accent, panel), `${at} ${accent}`).toBeGreaterThanOrEqual(4.5);
            // Still on the solid panel, and under the text of its buttons.
            const solid = TEXT[theme].normal.panel;
            expect(contrast(shown.accent, solid), `${at} ${accent}`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(shown.accent, shown.accentText), accent).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it("keeps the titles readable on Forte, and lets more through than Verre", () => {
    for (const theme of THEMES) {
      for (const dim of DIMS) {
        for (const behind of BEHIND) {
          const strong = glassFor(theme, "high", dim, behind);
          const glass = glassFor(theme, "glass", dim, behind);
          if (!strong || !glass) throw new Error("Forte and Verre have a glass");
          const panel = worstPanel(theme, strong, dim, behind);
          const at = `${theme} ${String(dim)} %`;
          expect(contrast(panelText(theme)[0], panel), at).toBeGreaterThanOrEqual(4.5);
          expect(strong.opacity, at).toBeLessThanOrEqual(glass.opacity);
          // The main colour stays as it is: the halo carries it (App.css).
          const shown = accentColors(DEFAULT_APPEARANCE, theme, strong);
          expect(shown).toEqual(accentColors(DEFAULT_APPEARANCE, theme));
        }
      }
    }
  });

  it("shows much more of the image than Légère under the default veil", () => {
    const dim = DEFAULT_APPEARANCE.backgroundDim;
    expect(glassFor("dark", "glass", dim)?.opacity).toBe(0.61);
    expect(glassFor("dark", "high", dim)?.opacity).toBe(0.29);
    expect(glassFor("light", "glass", dim)?.opacity).toBe(0.76);
    expect(glassFor("light", "high", dim)?.opacity).toBe(0.21);
    expect(glassFor("dark", "glass", dim)?.tint).toBe("#000000");
    expect(glassFor("light", "glass", dim)?.tint).toBe("#ffffff");
    // Under a strong veil, the panels still show.
    expect(glassFor("dark", "glass", 90)?.opacity).toBe(0.3);
    expect(glassFor("dark", "high", 90)?.opacity).toBe(0.15);
  });

  it("leaves the panel at 84 % on Légère and in high contrast", () => {
    for (const theme of THEMES) {
      expect(glassFor(theme, "low", 40)).toBeNull();
      const high = { ...DEFAULT_APPEARANCE, highContrast: true };
      expect(glassOf(high, theme, { image: true, mica: false })).toBeNull();
    }
    expect(TRANSPARENCIES.map((t) => t.id)).toEqual(["low", "glass", "high"]);
    expect(DEFAULT_APPEARANCE.transparency).toBe("glass");
  });

  it("never lets a saturated image get brighter than a white one, or darker than a black one", () => {
    const steps = Array.from({ length: 18 }, (_, i) => i * 15);
    for (const dim of [0, 20, 40, 60, 90]) {
      // The veil laid on the image, in whole levels, as the page draws it.
      const darkVeil = (c: number) => Math.round(c * (1 - dim / 100));
      const lightVeil = (c: number) => Math.round(255 * (dim / 100) + c * (1 - dim / 100));
      const brightest = luminance(toHex([darkVeil(255), darkVeil(255), darkVeil(255)]));
      const darkest = luminance(toHex([lightVeil(0), lightVeil(0), lightVeil(0)]));
      for (const r of steps) {
        for (const g of steps) {
          for (const b of steps) {
            const onDark = saturated([darkVeil(r), darkVeil(g), darkVeil(b)]);
            const onLight = saturated([lightVeil(r), lightVeil(g), lightVeil(b)]);
            expect(luminance(onDark), onDark).toBeLessThanOrEqual(brightest);
            expect(luminance(onLight), onLight).toBeGreaterThanOrEqual(darkest);
          }
        }
      }
    }
  });

  it("sets the glass on <html>, and takes it off for the panel at 84 %", () => {
    const root = document.createElement("html");
    const glass = glassFor("dark", "high", 40);
    applyAppearance(root, DEFAULT_APPEARANCE, "dark", glass);
    expect(root.dataset.glass).toBe("high");
    expect(root.style.getPropertyValue("--glass")).toBe("29%");
    expect(root.style.getPropertyValue("--glass-tint")).toBe("#000000");
    applyAppearance(root, DEFAULT_APPEARANCE, "dark");
    expect(root.dataset.glass).toBeUndefined();
    expect(root.style.getPropertyValue("--glass")).toBe("");
    expect(root.style.getPropertyValue("--glass-tint")).toBe("");
  });
});

describe("the Scène over the cover (KAN-158)", () => {
  /** What the glass lies on at worst: a white cover under the veil, or a black one. */
  const under = (theme: Theme, dim: number) =>
    theme === "dark" ? mix("#000000", "#ffffff", dim / 100) : mix("#ffffff", "#000000", dim / 100);

  it("keeps the text at 4.5:1 and the buttons at 3:1 on any cover, whatever is chosen", () => {
    for (const palette of PALETTES) {
      for (const theme of palette.modes) {
        for (const dim of [0, 30, 60, 90]) {
          for (const accent of [palette.accent.light, ...FREE]) {
            const chosen: Appearance = {
              ...DEFAULT_APPEARANCE,
              palette: palette.id,
              accent,
              backgroundDim: dim,
              // Neither changes it: the cover hides what is behind the window.
              transparency: "low",
              neon: { ...DEFAULT_APPEARANCE.neon, enabled: true },
            };
            const look = coverLook(chosen, theme);
            const [, tint, percent] = /(#\w{6}) (\d+)%/.exec(look?.glass ?? "") ?? [];
            const worst = mix(tint, under(theme, dim), Number(percent) / 100);
            const at = `${palette.id} ${theme} ${String(dim)} % ${accent}`;
            const { text } = surfacesOf({ palette: palette.id, highContrast: false }, theme);
            expect(contrast(text, worst), at).toBeGreaterThanOrEqual(4.5);
            expect(contrast(look?.accent ?? "", worst), at).toBeGreaterThanOrEqual(3);
            expect(contrast(look?.accent ?? "", look?.accentText ?? ""), at).toBeGreaterThanOrEqual(
              4.5,
            );
          }
        }
      }
    }
  });

  it("shows no cover in high contrast", () => {
    expect(coverLook({ ...DEFAULT_APPEARANCE, highContrast: true }, "dark")).toBeNull();
  });
});

describe("the palettes (KAN-117)", () => {
  /** Each palette in each of its modes. */
  const SHOWN = PALETTES.flatMap((palette) => palette.modes.map((mode) => ({ palette, mode })));
  /** The médiathèque's panels and page in the base palette (App.css, KAN-66). */
  const LIBRARY = {
    dark: { panel: "#181818", bg: "#0b0b0d" },
    light: { panel: "#ffffff", bg: "#e9e8ee" },
  };
  /** Every colour the main colour may be: offered, the palettes' own, picked. */
  const CHOICES = [...ACCENTS.map((a) => a.light), ...PALETTES.map((p) => p.accent.light), ...FREE];

  it("are Todoom's, but Verre and Contraste élevé, which Kanade has as settings, then Kanade's own", () => {
    expect(PALETTES.map((p) => p.id)).toEqual([
      "base",
      "foret",
      "neon",
      "manga",
      "papier",
      "terminal",
      "sakura",
      "ocean",
      "momiji",
      "shibuya",
      "matsuri",
      "hifi",
      "aurore",
      "kintsugi",
      "train",
      "sento",
      "kabuki",
      "sashiko",
    ]);
    expect(PALETTES[0].id).toBe(DEFAULT_APPEARANCE.palette);
    for (const p of PALETTES) {
      expect(p.modes.length, p.id).toBeGreaterThan(0);
      for (const mode of p.modes) expect(p.surfaces[mode], `${p.id} ${mode}`).toBeDefined();
    }
    expect(paletteOf("neon").modes).toEqual(["dark"]);
    expect(paletteOf("terminal").modes).toEqual(["dark"]);
    expect(paletteOf("papier").modes).toEqual(["light"]);
    expect(paletteOf("momiji").modes).toEqual(["dark"]);
    expect(paletteOf("shibuya").modes).toEqual(["dark"]);
    expect(paletteOf("matsuri").modes).toEqual(["dark"]);
    expect(paletteOf("hifi").modes).toEqual(["dark"]);
    expect(paletteOf("aurore").modes).toEqual(["dark"]);
    expect(paletteOf("kintsugi").modes).toEqual(["dark"]);
    expect(paletteOf("train").modes).toEqual(["dark"]);
    expect(paletteOf("sento").modes).toEqual(["dark", "light"]);
    expect(paletteOf("kabuki").modes).toEqual(["dark"]);
    expect(paletteOf("sashiko").modes).toEqual(["dark", "light"]);
  });

  it("keep their colours of their own: one main colour each, never one of ACCENTS", () => {
    const own = PALETTES.slice(1).map((p) => p.accent.light);
    expect(new Set(own).size).toBe(own.length);
    for (const colour of own)
      expect(
        ACCENTS.some((a) => a.light === colour),
        colour,
      ).toBe(false);
    // The base palette offers Kanade's violet, as before.
    expect(PALETTES[0].accent).toEqual({ light: ACCENTS[0].light, dark: ACCENTS[0].dark });
  });

  it("keep the text, grey text, errors and successes readable on their panels and page", () => {
    for (const { palette, mode } of SHOWN) {
      const c = surfacesOf({ palette: palette.id, highContrast: false }, mode);
      const at = `${palette.id} ${mode}`;
      for (const colour of [c.text, c.muted, c.error, c.ok]) {
        expect(contrast(colour, c.panel), `${at} ${colour}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(colour, c.bg), `${at} ${colour}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(c.text, c.warningBg), at).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.text, c.errorBg), at).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.dangerText, c.error), at).toBeGreaterThanOrEqual(4.5);
    }
  });

  // The shares are read where they are: App.css, « What floats ».
  it("keep a menu readable, apart from its panel, and under the mouse too (KAN-172, KAN-201)", () => {
    const share = (rule: RegExp) => Number(rule.exec(app)?.[1]) / 100;
    const lighter = share(/--surface-overlay: color-mix\(in srgb, var\(--text\) (\d+)%/);
    const grey = share(/--overlay-muted: color-mix\(in srgb, var\(--text\) (\d+)%/);
    const red = share(/--overlay-error: color-mix\(in srgb, var\(--text\) (\d+)%/);
    const hover = share(/--hover: color-mix\(in srgb, var\(--text\) (\d+)%/);
    for (const { palette, mode } of SHOWN) {
      const shown = { palette: palette.id, highContrast: false };
      const c = surfacesOf(shown, mode);
      const dark = mode === "dark";
      expect(overlayOf(shown, mode)).toBe(dark ? mix(c.text, c.panel, lighter) : c.panel);
      for (const panel of palette.id === "base" ? [c.panel, LIBRARY[mode].panel] : [c.panel]) {
        const at = `${palette.id} ${mode} ${panel}`;
        const ground = dark ? mix(c.text, panel, lighter) : panel;
        if (dark) expect.soft(contrast(ground, panel), at).toBeGreaterThanOrEqual(1.25);
        const words = [c.text, c.muted, c.error].map((colour, place) =>
          dark ? mix(c.text, colour, [0, grey, red][place]) : colour,
        );
        for (const colour of words)
          for (const under of [ground, mix(c.text, ground, hover)])
            expect.soft(contrast(colour, under), `${at} ${colour}`).toBeGreaterThanOrEqual(4.5);
        for (const accent of [palette.accent.light, ...ACCENTS.map((a) => a.light)]) {
          const main = accentColors({ ...shown, accent }, mode).accent;
          const there = overlayAccent(shown, mode, main);
          expect.soft(contrast(there, ground), `${at} ${accent}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    const high = { highContrast: true };
    for (const mode of THEMES) expect(overlayOf(high, mode)).toBe(surfacesOf(high, mode).panel);
  });

  // The shares are read where they are: App.css, « What floats » and
  // « Controls ». A field is filled with the page's colour wherever it is.
  it("show the edge of a field at 3:1, its example at 4.5:1, floating too (KAN-208)", () => {
    const share = (rule: RegExp) => Number(rule.exec(app)?.[1]) / 100;
    const [light, dark] = [...app.matchAll(/--edge-share: (\d+)%/g)].map(
      ([, s]) => Number(s) / 100,
    );
    const grey = share(/--overlay-muted: color-mix\(in srgb, var\(--text\) (\d+)%/);
    for (const { palette, mode } of SHOWN) {
      const shown = { palette: palette.id, highContrast: false };
      const c = surfacesOf(shown, mode);
      const night = mode === "dark";
      for (const page of palette.id === "base" ? [c, LIBRARY[mode]] : [c]) {
        const over = overlayOf(shown, mode);
        for (const [panel, example] of [
          [page.panel, c.muted],
          [over, night ? mix(c.text, c.muted, grey) : c.muted],
        ]) {
          const at = `${palette.id} ${mode} ${panel}`;
          const edge = mix(c.text, panel, night ? dark : light);
          for (const under of [page.bg, panel, mix(c.text, panel, 0.06)])
            expect.soft(contrast(edge, under), at).toBeGreaterThanOrEqual(3);
          expect.soft(contrast(example, page.bg), at).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  // The shares are read where they are: App.css, « What floats » and « The
  // three states ».
  it("keep what is active, selected and playing readable (KAN-202, KAN-204)", () => {
    const share = (rule: RegExp) => Number(rule.exec(app)?.[1]) / 100;
    const active = share(/--active-ground: color-mix\(in srgb, var\(--text\) (\d+)%, transparent/);
    const grey = share(/--active-muted: color-mix\(in srgb, var\(--text\) (\d+)%, var\(--muted\)/);
    const selected = share(/--selected-ground: color-mix\(in srgb, var\(--accent\) (\d+)%/);
    const tint = share(/--playing-ground: color-mix\(in srgb, var\(--accent\) (\d+)%/);
    const [title, both] = [
      ...app.matchAll(/--playing-words: color-mix\(in srgb, var\(--text\) (\d+)%/g),
    ].map(([, words]) => Number(words) / 100);
    const hover = share(/--hover: color-mix\(in srgb, var\(--text\) (\d+)%/);
    expect(selectedRow("#ffffff", "dark", false)).toBe(
      mix("#ffffff", surfacesOf({ palette: "base", highContrast: false }, "dark").panel, selected),
    );
    for (const { palette, mode } of SHOWN) {
      const shown = { palette: palette.id, highContrast: false };
      const c = surfacesOf(shown, mode);
      for (const panel of palette.id === "base" ? [c.panel, LIBRARY[mode].panel] : [c.panel]) {
        for (const offered of [palette.accent.light, ...ACCENTS.map((a) => a.light)]) {
          const { accent } = accentColors({ ...shown, accent: offered }, mode);
          const ground = mix(accent, panel, tint);
          for (const colour of [c.text, c.muted, mix(c.text, accent, title)]) {
            const at = `${palette.id} ${mode} ${offered} ${colour}`;
            expect.soft(contrast(colour, ground), at).toBeGreaterThanOrEqual(4.5);
          }
          const under = mix(c.text, ground, hover);
          expect
            .soft(contrast(mix(c.text, accent, title), under), `${palette.id} ${mode} under`)
            .toBeGreaterThanOrEqual(4.5);
          // Its grey nearer the text, on what is active or selected; the title
          // of the track playing too, when it is selected.
          const row = mix(accent, panel, selected);
          const muted = mix(c.text, c.muted, grey);
          for (const [colour, on] of [
            [muted, mix(c.text, panel, active)],
            [muted, row],
            [muted, mix(c.text, row, hover)],
            [mix(c.text, accent, both), row],
            [mix(c.text, accent, both), mix(c.text, row, hover)],
          ])
            expect
              .soft(contrast(colour, on), `${palette.id} ${mode} ${offered} ${colour} on ${on}`)
              .toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("keep the text of a card readable, on a panel and in a window (KAN-205)", () => {
    const step = Number(/--raised: color-mix\(in srgb, var\(--text\) (\d+)%/.exec(app)?.[1]) / 100;
    for (const { palette, mode } of SHOWN) {
      const shown = { palette: palette.id, highContrast: false };
      const c = surfacesOf(shown, mode);
      for (const panel of palette.id === "base" ? [c.panel, LIBRARY[mode].panel] : [c.panel]) {
        const { accent } = accentColors({ ...shown, accent: palette.accent.light }, mode);
        for (const colour of [c.text, c.muted, c.error, c.ok, accent])
          expect
            .soft(contrast(colour, mix(c.text, panel, step)), `${palette.id} ${mode} ${colour}`)
            .toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // The shares are read where they are: App.css, « Buttons ».
  it("keep a button apart from what it is on, and its words readable (KAN-199)", () => {
    const shares = (rule: RegExp) =>
      [...app.matchAll(rule)].map(([, share]) => Number(share) / 100);
    const [light, dark] = shares(/--edge-share: (\d+)%/g);
    const [ground] = shares(
      /--button: color-mix\(in srgb, var\(--text\) (\d+)%, var\(--panel\)\)/g,
    );
    const [hover] = shares(/--hover: color-mix\(in srgb, var\(--text\) (\d+)%, transparent\)/g);
    const [red, redUnder] = shares(
      /\n {2}color: color-mix\(in srgb, var\(--error\) (\d+)%, var\(--text\)\)/g,
    );
    for (const { palette, mode } of SHOWN) {
      const c = surfacesOf({ palette: palette.id, highContrast: false }, mode);
      for (const page of palette.id === "base" ? [c, LIBRARY[mode]] : [c]) {
        const at = `${palette.id} ${mode} ${page.panel}`;
        // The line at its foot, on a panel, on the page and on a card.
        const edge = mix(c.text, page.panel, mode === "dark" ? dark : light);
        for (const under of [page.panel, page.bg, mix(c.text, page.panel, 0.06)])
          expect.soft(contrast(edge, under), at).toBeGreaterThanOrEqual(3);
        // Its words, in red too, then under the mouse.
        const button = mix(c.text, page.panel, ground);
        const pointed = mix(c.text, button, hover);
        for (const words of [c.text, mix(c.error, c.text, red)])
          expect.soft(contrast(words, button), at).toBeGreaterThanOrEqual(4.5);
        for (const words of [c.text, mix(c.error, c.text, redUnder)])
          expect.soft(contrast(words, pointed), at).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // The shares are read where they are: App.css, « Scroll bars ».
  it("show a scroll bar at 3:1, over an image too (KAN-198)", () => {
    const [light, dark, onGlass] = [
      ...app.matchAll(/--scroll-thumb: color-mix\(in srgb, var\(--text\) (\d+)%, transparent\)/g),
    ].map(([, share]) => Number(share) / 100);
    for (const { palette, mode } of SHOWN) {
      const c = surfacesOf({ palette: palette.id, highContrast: false }, mode);
      const share = mode === "dark" ? dark : light;
      const seen = (under: string, of: number, at: string) => {
        const thumb = mix(c.text, under, of);
        expect
          .soft(contrast(thumb, under), `${palette.id} ${mode} ${at}`)
          .toBeGreaterThanOrEqual(3);
      };
      for (const page of palette.id === "base" ? [c, LIBRARY[mode]] : [c])
        for (const under of [page.panel, page.bg, mix(c.text, page.panel, 0.06)])
          seen(under, share, under);
      const [veil, image] = mode === "dark" ? ["#000000", "#ffffff"] : ["#ffffff", "#000000"];
      for (let dim = 0; dim <= 90; dim += 10) {
        const look = { ...DEFAULT_APPEARANCE, palette: palette.id, backgroundDim: dim };
        const behind = { image: true, mica: false };
        const glass = glassOf(look, mode, behind);
        const forte = glassOf({ ...look, transparency: "high" }, mode, behind);
        if (!glass || !forte) throw new Error("Verre and Forte have a glass");
        seen(glass.worst, onGlass, `Verre ${String(dim)} %`);
        seen(forte.worst, onGlass, `Forte ${String(dim)} %`);
      }
      // Légère: the panel at 84 % (App.css), under the default veil.
      const dim = DEFAULT_APPEARANCE.backgroundDim / 100;
      seen(mix(c.panel, mix(veil, image, dim), 0.84), share, "Légère");
    }
    for (const mode of THEMES)
      expect(contrast(TEXT[mode].high.muted, TEXT[mode].high.panel)).toBeGreaterThanOrEqual(7);
  });

  /** How much of the main colour lights the corner of the window (App.css). */
  const LAMP = Number(/--lamp:[^;]*var\(--accent\) (\d+)%/.exec(app)?.[1]) / 100;

  it("keep buttons, links, selected rows, the top of the window and the player readable, whatever the colour", () => {
    for (const { palette, mode } of SHOWN) {
      const c = surfacesOf({ palette: palette.id, highContrast: false }, mode);
      for (const accent of CHOICES) {
        const at = `${palette.id} ${mode} ${accent}`;
        const shown = accentColors({ accent, highContrast: false, palette: palette.id }, mode);
        expect(shown.accentText, at).toBe(c.onAccent);
        expect(contrast(shown.accent, shown.accentText), at).toBeGreaterThanOrEqual(4.5);
        expect(contrast(shown.accent, c.panel), at).toBeGreaterThanOrEqual(4.5);
        // Links right on the classic page: Hi-fi 70's is lighter than its panels.
        expect(contrast(shown.accent, c.bg), at).toBeGreaterThanOrEqual(4.5);
        const row = selectedRow(shown.accent, mode, false, palette.id);
        expect(contrast(c.text, row), at).toBeGreaterThanOrEqual(4.5);
        // The médiathèque: the base palette's own darker panels there (App.css).
        const page = palette.id === "base" ? LIBRARY[mode] : c;
        // The light of the main colour at the top of the window (KAN-207),
        // where its name is, and the player's bar when it is put there, its
        // panel at 70 %.
        const lit = mix(shown.accent, page.bg, LAMP);
        expect(contrast(c.text, lit), at).toBeGreaterThanOrEqual(4.5);
        const bar = mix(page.panel, lit, 0.7);
        expect(contrast(c.muted, bar), at).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("show their own colour as it is, in each of their modes", () => {
    for (const { palette, mode } of SHOWN) {
      const shown = accentColors(
        { accent: palette.accent.light, highContrast: false, palette: palette.id },
        mode,
      );
      expect(shown.accent, `${palette.id} ${mode}`).toBe(palette.accent[mode]);
    }
  });

  it("keep the text of their panels readable over a background, on Légère and Verre", () => {
    const dim = DEFAULT_APPEARANCE.backgroundDim;
    for (const { palette, mode } of SHOWN) {
      const c = surfacesOf({ palette: palette.id, highContrast: false }, mode);
      const [veil, image] = mode === "dark" ? ["#000000", "#ffffff"] : ["#ffffff", "#000000"];
      const under = mix(veil, image, dim / 100);
      // Légère: the panel at 84 % (App.css).
      const light = mix(c.panel, under, 0.84);
      expect(contrast(c.muted, light), `${palette.id} ${mode}`).toBeGreaterThanOrEqual(4.5);
      // Verre: the tint the text needs, worked out from the palette's own.
      for (const behind of [
        { image: true, mica: false },
        { image: false, mica: true },
      ]) {
        const glass = glassOf(
          { ...DEFAULT_APPEARANCE, palette: palette.id, backgroundDim: dim },
          mode,
          behind,
        );
        if (!glass) throw new Error("Verre has a glass");
        for (const colour of panelText(mode, palette.id)) {
          const at = `${palette.id} ${mode} ${colour} ${JSON.stringify(behind)}`;
          expect(contrast(colour, glass.worst), at).toBeGreaterThanOrEqual(4.5);
        }
        const shown = accentColors(
          { accent: palette.accent.light, highContrast: false },
          mode,
          glass,
        );
        expect(contrast(shown.accent, glass.worst), palette.id).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("show their one mode whatever the theme, and the theme's when they have both", () => {
    const look = (palette: PaletteId, theme: Appearance["theme"], highContrast = false) => ({
      ...DEFAULT_APPEARANCE,
      palette,
      theme,
      highContrast,
    });
    expect(themeOf(look("neon", "light"), false)).toBe("dark");
    expect(themeOf(look("terminal", "system"), false)).toBe("dark");
    expect(themeOf(look("papier", "dark"), true)).toBe("light");
    expect(themeOf(look("sakura", "light"), true)).toBe("light");
    expect(themeOf(look("sakura", "system"), true)).toBe("dark");
    expect(themeOf(look("base", "system"), false)).toBe("light");
    // High contrast comes first: the palette gives way, the theme is the one chosen.
    expect(themeOf(look("papier", "dark", true), false)).toBe("dark");
    expect(shownPalette(look("papier", "dark", true)).id).toBe("base");
    expect(surfacesOf(look("papier", "dark", true), "dark").panel).toBe("#000000");
  });

  it("offer their colour, and Terminal its font, when chosen", () => {
    expect(choosePalette(DEFAULT_APPEARANCE, "foret")).toEqual({
      palette: "foret",
      accent: "#276b33",
      font: "segoe",
    });
    const terminal = { ...DEFAULT_APPEARANCE, ...choosePalette(DEFAULT_APPEARANCE, "terminal") };
    expect(terminal).toMatchObject({ palette: "terminal", accent: "#8a5a00", font: "mono" });
    // Its font gives way when another palette comes, one chosen by hand stays.
    expect(choosePalette(terminal, "ocean").font).toBe("segoe");
    expect(choosePalette({ ...terminal, font: "nunito" }, "ocean").font).toBe("nunito");
    expect(choosePalette({ ...DEFAULT_APPEARANCE, font: "mono" }, "ocean").font).toBe("mono");
    expect(choosePalette({ ...DEFAULT_APPEARANCE, palette: "ocean" }, "base").accent).toBe(
      "#7c3aed",
    );
  });

  it("set data-palette on <html>, except the base one and in high contrast", () => {
    const root = document.createElement("html");
    applyAppearance(root, { ...DEFAULT_APPEARANCE, palette: "manga" }, "light");
    expect(root.dataset.palette).toBe("manga");
    expect(root.style.getPropertyValue("--accent-text")).toBe("#ffffff");
    applyAppearance(root, { ...DEFAULT_APPEARANCE, palette: "manga", highContrast: true }, "light");
    expect(root.dataset.palette).toBeUndefined();
    applyAppearance(root, { ...DEFAULT_APPEARANCE, palette: "terminal" }, "dark");
    expect(root.dataset.palette).toBe("terminal");
    expect(root.style.getPropertyValue("--accent-text")).toBe("#031003");
    applyAppearance(root, DEFAULT_APPEARANCE, "dark");
    expect(root.dataset.palette).toBeUndefined();
  });

  it("give the mini player, always dark, a palette that has a dark mode", () => {
    expect(alwaysDark({ ...DEFAULT_APPEARANCE, palette: "papier" }).palette).toBe("base");
    expect(alwaysDark({ ...DEFAULT_APPEARANCE, palette: "sakura" }).palette).toBe("sakura");
  });

  it("colour the waves of the sound, the base palette's in high contrast", () => {
    expect(wavesOf({ palette: "terminal", highContrast: false })).toEqual(
      paletteOf("terminal").waves,
    );
    expect(wavesOf({ palette: "terminal", highContrast: true })).toEqual(PALETTES[0].waves);
    expect(paletteOf("aurora").id).toBe("base");
  });
});

describe("Momiji and Shibuya (KAN-130)", () => {
  const CHOICES = [...ACCENTS.map((a) => a.light), ...PALETTES.map((p) => p.accent.light), ...FREE];
  const momiji = surfacesOf({ palette: "momiji", highContrast: false }, "dark");
  const shibuya = paletteOf("shibuya");
  /** What the panels of a palette show: its text, grey text, errors and successes. */
  const readable = (c: typeof momiji) => [c.text, c.muted, c.error, c.ok];
  /** Momiji's page, darker than its panels (themes.css). */
  const page = (() => {
    const rule = themes.slice(
      themes.indexOf(':root[data-palette="momiji"] .app-library .center-column {'),
    );
    const found = /--panel: (#[0-9a-f]{6});/.exec(rule.slice(0, rule.indexOf("}")));
    if (!found) throw new Error("Momiji's page has its own panel");
    return found[1];
  })();

  it("keep the text readable on Momiji's page, darker than its panels", () => {
    for (const colour of readable(momiji))
      expect(contrast(colour, page), colour).toBeGreaterThanOrEqual(4.5);
    for (const accent of CHOICES) {
      const shown = accentColors({ accent, highContrast: false, palette: "momiji" }, "dark");
      expect(contrast(shown.accent, page), accent).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keep grey text readable over the maple leaves, in either layout", () => {
    // The branch is drawn at two thirds (src/assets/draw.py).
    const opacity = /<g opacity='([.\d]+)'>/.exec(momijiDrawing);
    if (!opacity) throw new Error("the branch is drawn see-through");
    const colours = coloursOf(momijiDrawing);
    expect(colours.length).toBeGreaterThan(3);
    for (const colour of colours) {
      // At the top of the médiathèque's page; behind the classic one's panels.
      for (const under of [page, momiji.bg]) {
        const leaf = mix(colour, under, Number(opacity[1]));
        expect(contrast(momiji.muted, leaf), colour).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("show Shibuya's street behind the panels, not in high contrast", () => {
    expect(sceneOf({ palette: "shibuya", highContrast: false })).toBe(shibuya.scene);
    expect(sceneOf({ palette: "shibuya", highContrast: true })).toBeNull();
    expect(sceneOf({ palette: "momiji", highContrast: false })).toBeNull();
    expect(sceneOf({ highContrast: false })).toBeNull();
  });

  it("never draw the street brighter than the grey its glass counts on", () => {
    if (!shibuya.scene) throw new Error("Shibuya has a scene");
    const { brightest } = shibuya.scene;
    const grey = luminance(toHex([brightest, brightest, brightest]));
    for (const colour of coloursOf(shibuyaDrawing)) {
      const rgb = [1, 3, 5].map((i) =>
        Number.parseInt(colour.slice(i, i + 2), 16),
      ) as unknown as Rgb;
      expect(luminance(colour), colour).toBeLessThanOrEqual(grey);
      expect(luminance(saturated(rgb)), colour).toBeLessThanOrEqual(grey);
    }
  });

  it("keep the text of Shibuya's glass readable on every colour of the street, whatever the veil", () => {
    const scene = shibuya.scene;
    if (!scene) throw new Error("Shibuya has a scene");
    const colours = coloursOf(shibuyaDrawing);
    const c = surfacesOf({ palette: "shibuya", highContrast: false }, "dark");
    for (let dim = 0; dim <= 90; dim += 5) {
      const look = { ...DEFAULT_APPEARANCE, palette: "shibuya" as const, backgroundDim: dim };
      const glass = glassOf(look, "dark", { image: true, mica: false, scene });
      const strong = glassOf({ ...look, transparency: "high" }, "dark", {
        image: true,
        mica: false,
        scene,
      });
      if (!glass || !strong) throw new Error("Verre and Forte have a glass");
      expect(glass.tint).toBe(scene.tint);
      expect(strong.opacity).toBeLessThanOrEqual(glass.opacity);
      const accent = accentColors(
        { accent: shibuya.accent.light, highContrast: false, palette: "shibuya" },
        "dark",
        glass,
      ).accent;
      for (const colour of colours) {
        // The veil on the image, in whole levels, then saturated by the glass.
        const veiled = [1, 3, 5].map((i) =>
          Math.round(Number.parseInt(colour.slice(i, i + 2), 16) * (1 - dim / 100)),
        ) as unknown as Rgb;
        const under = saturated(veiled);
        const at = `${String(dim)} % ${colour}`;
        const panel = mix(glass.tint, under, glass.opacity);
        for (const text of readable(c))
          expect(contrast(text, panel), `${at} ${text}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(accent, panel), at).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(c.text, mix(strong.tint, under, strong.opacity)),
          at,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("let more of the street through than of any image, under the default veil", () => {
    const scene = shibuya.scene;
    const look = { ...DEFAULT_APPEARANCE, palette: "shibuya" as const };
    const own = glassOf(look, "dark", { image: true, mica: false, scene });
    const image = glassOf(look, "dark", { image: true, mica: false });
    expect(own).toMatchObject({ tint: "#071426", opacity: 0.39 });
    expect(image?.tint).toBe("#000000");
    expect(own?.opacity).toBeLessThan(image?.opacity ?? 0);
    // The neon over it may be anything: the glass of any image.
    const neon = glassOf({ ...look, neon: { ...look.neon, enabled: true } }, "dark", {
      image: true,
      mica: false,
      scene,
    });
    expect(neon?.tint).toBe("#000000");
  });

  it("are made in one click from the ready-made themes, as Kanade's others are", () => {
    const own = PALETTES.filter((p) => p.own).map((p) => p.id);
    expect(own).toEqual([
      "momiji",
      "shibuya",
      "matsuri",
      "hifi",
      "aurore",
      "kintsugi",
      "train",
      "sento",
      "kabuki",
      "sashiko",
    ]);
    for (const id of own) {
      const preset = PRESETS.find((p) => p.id === id);
      expect(preset?.set.palette).toBe(id);
      expect(preset?.set.accent).toBe(paletteOf(id).accent.light);
    }
  });
});

describe("Matsuri (KAN-152)", () => {
  const matsuri = paletteOf("matsuri");
  const c = surfacesOf({ palette: "matsuri", highContrast: false }, "dark");

  it.each([
    ["the fireworks", fireworksDrawing, 4],
    ["the lanterns", lanternsDrawing, 4],
  ])("keeps grey text and its own orange readable over %s", (_, drawing, least) => {
    const colours = coloursOf(drawing);
    expect(colours.length).toBeGreaterThanOrEqual(least);
    // Drawn as they are on the night sky or the panel, whose colours are
    // checked with the other palettes'. What is see-through is a mix of the
    // two, never brighter than the brighter one.
    for (const colour of colours)
      for (const text of [c.muted, matsuri.accent.dark])
        expect(contrast(text, colour), `${text} on ${colour}`).toBeGreaterThanOrEqual(4.5);
  });

  it("has its drawings on its page, not a scene behind the panels", () => {
    expect(sceneOf({ palette: "matsuri", highContrast: false })).toBeNull();
    const rule = themes.slice(themes.indexOf(':root[data-palette="matsuri"] {'));
    const own = rule.slice(0, rule.indexOf("}"));
    expect(own).toContain("matsuri-fireworks.svg");
    expect(own).toContain("matsuri-lanterns.svg");
  });
});

describe("Hi-fi 70 (KAN-153)", () => {
  const hifi = paletteOf("hifi");
  const c = surfacesOf({ palette: "hifi", highContrast: false }, "dark");

  it("has a page colour no part of its wood is lighter than", () => {
    // What the other tests read on the page, they read on the whole of it.
    const colours = coloursOf(walnutDrawing);
    expect(colours).toContain(c.bg);
    expect(colours.length).toBeGreaterThanOrEqual(4);
    for (const colour of colours)
      expect(luminance(colour), colour).toBeLessThanOrEqual(luminance(c.bg));
    // Nothing see-through nor any other way to write a colour.
    expect(walnutDrawing).not.toMatch(/opacity|rgb|hsl/);
  });

  it("keeps grey text and its own amber readable over the dials of its page", () => {
    const colours = coloursOf(dialsDrawing);
    expect(colours.length).toBeGreaterThanOrEqual(6);
    for (const colour of colours)
      for (const text of [c.muted, hifi.accent.dark])
        expect(contrast(text, colour), `${text} on ${colour}`).toBeGreaterThanOrEqual(4.5);
  });

  it("lights its dials only in a place of their own, where no text passes", () => {
    // Cream: grey text would not read on them.
    expect(themes.split("hifi-dials-lit.svg")).toHaveLength(2);
    expect(themes).toMatch(/\.topbar::after \{\s*content: "";[^}]*hifi-dials-lit\.svg/);
  });
});

describe("Aurore (KAN-154)", () => {
  const aurore = paletteOf("aurore");
  const c = surfacesOf({ palette: "aurore", highContrast: false }, "dark");

  it.each([
    ["the northern lights", lightsDrawing, 4],
    ["the hills and the firs", firsDrawing, 3],
  ])("keeps grey text and its own green readable over %s", (_, drawing, least) => {
    const colours = coloursOf(drawing);
    expect(colours.length).toBeGreaterThanOrEqual(least);
    // A veil is see-through, and one lies over the other: a mix of its colours
    // and the sky's, never brighter than the brightest of them.
    for (const colour of colours)
      for (const text of [c.muted, aurore.accent.dark])
        expect(contrast(text, colour), `${text} on ${colour}`).toBeGreaterThanOrEqual(4.5);
  });

  it("tells a success from its main colour, both green", () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const most = Math.max(r, g, b);
      expect(g, hex).toBe(most);
      return 120 + (60 * (b - r)) / (most - Math.min(r, g, b));
    };
    expect(Math.abs(hue(c.ok) - hue(aurore.accent.dark))).toBeGreaterThan(50);
  });

  it("goes on with the ground of its firs under the bar of the player", () => {
    // The classic layout: a band of the colour of the hill, under the drawing.
    const hill = /linear-gradient\((#[0-9a-f]{6}), \1\) center bottom/.exec(themes)?.[1];
    expect(coloursOf(firsDrawing)).toContain(hill);
    // Two empty rows end the drawing, kept out of sight: without them, its
    // ground showed as a thin line over the firs.
    expect(firsDrawing).toContain("viewBox='0 0 640 152'");
    expect(firsDrawing.match(/V150H0Z/g)).toHaveLength(2);
    expect(themes).toContain('url("./assets/aurore-firs.svg") center bottom -2px');
  });
});

describe("Kintsugi (KAN-151)", () => {
  const kintsugi = paletteOf("kintsugi");
  const c = surfacesOf({ palette: "kintsugi", highContrast: false }, "dark");

  it.each([
    ["the corner's crack", cornerDrawing],
    ["the long crack", longDrawing],
  ])("keeps grey text and its own gold readable over %s", (_, drawing) => {
    // The gold and its edge, and no other way to write a colour.
    const colours = coloursOf(drawing);
    expect(colours).toHaveLength(2);
    expect(drawing).not.toMatch(/opacity|rgb|hsl|currentColor/);
    for (const colour of colours)
      for (const text of [c.muted, kintsugi.accent.dark])
        expect(contrast(text, colour), `${text} on ${colour}`).toBeGreaterThanOrEqual(4.5);
  });

  it("has cracks that show on its lacquer, and end past the edges they run to", () => {
    for (const [drawing, right] of [
      [cornerDrawing, 420],
      [longDrawing, 1200],
    ] as const) {
      const gold = Math.max(...coloursOf(drawing).map(luminance));
      expect((gold + 0.05) / (luminance(c.panel) + 0.05)).toBeGreaterThan(1.4);
      const across = [...drawing.matchAll(/[ML](-?[\d.]+) -?[\d.]+/g)].map((m) => Number(m[1]));
      expect(Math.max(...across)).toBeGreaterThan(right);
    }
  });

  it("has a page darker than its panels", () => {
    expect(luminance(c.bg)).toBeLessThan(luminance(c.panel));
  });
});

/** A panel at the brightest of the light its palette puts at its top. */
function litPanel(rules: string, shape: string, panel: string): string {
  const light = new RegExp(`${shape}, rgb\\((\\d+) (\\d+) (\\d+) / ([\\d.]+)\\)`).exec(rules);
  if (!light) throw new Error("the page has its light");
  const parts = light.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, "0"));
  return mix(`#${parts.join("")}`, panel, Number(light[4]));
}

describe("Dernier train (KAN-223)", () => {
  const train = paletteOf("train");
  const c = surfacesOf({ palette: "train", highContrast: false }, "dark");
  const rules = themes.slice(themes.indexOf(':root[data-palette="train"] {'));
  const valueOf = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(rules)?.[1] ?? "";

  it("has a white sign its text reads on, whatever the size", () => {
    expect(luminance(valueOf("sign"))).toBeGreaterThan(0.9);
    expect(contrast(valueOf("sign-text"), valueOf("sign"))).toBeGreaterThanOrEqual(7);
  });

  it("keeps its text readable under the lights of the platform", () => {
    // Over the page's panel, then at the top of the window.
    const lit = litPanel(rules, "ellipse 55% 13rem at 50% 0", c.panel);
    const top = /linear-gradient\(to bottom, (#[0-9a-f]{6}), transparent 9rem\)/.exec(rules)?.[1];
    if (!top) throw new Error("the window has its light");
    for (const ground of [lit, top])
      for (const text of [c.text, c.muted, c.error, c.ok, train.accent.dark])
        expect(contrast(text, ground), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Sentō (KAN-224)", () => {
  const sento = paletteOf("sento");

  it.each([
    ["the painting by day", "light", dayMural, 10],
    ["the painting by night", "dark", nightMural, 10],
    // The classic layout's lists lie on them.
    ["the tiles by day", "light", dayTiles, 4],
    ["the tiles by night", "dark", nightTiles, 4],
  ] as const)("keeps every text of the page readable over %s", (_, mode, drawing, least) => {
    const colours = coloursOf(drawing);
    expect(colours.length).toBeGreaterThanOrEqual(least);
    const c = surfacesOf({ palette: "sento", highContrast: false }, mode);
    for (const colour of colours)
      for (const text of [c.text, c.muted, c.error, c.ok, sento.accent[mode]])
        expect(contrast(text, colour), `${text} on ${colour}`).toBeGreaterThanOrEqual(4.5);
  });

  it("has a yellow pail to play, by day and by night", () => {
    const rules = themes.slice(themes.indexOf(':root[data-palette="sento"] {'));
    const own = rules.slice(0, rules.indexOf("}"));
    const [pail, sign] = ["play", "play-text"].map(
      (name) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(own)?.[1] ?? "",
    );
    expect(contrast(sign, pail)).toBeGreaterThanOrEqual(7);
    // The same in both: its light block does not change it.
    const day = rules.slice(rules.indexOf('[data-theme="light"] {'));
    expect(day.slice(0, day.indexOf("}"))).not.toContain("--play");
  });
});

describe("Kabuki (KAN-225)", () => {
  it("keeps its text readable under the light of the stage", () => {
    const rules = themes.slice(themes.indexOf(':root[data-palette="kabuki"] {'));
    const c = surfacesOf({ palette: "kabuki", highContrast: false }, "dark");
    const lit = litPanel(rules, "ellipse 60% 15rem at 50% 0", c.panel);
    for (const text of [c.text, c.muted, c.error, c.ok, paletteOf("kabuki").accent.dark])
      expect(contrast(text, lit), `${text} on ${lit}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Sashiko (KAN-226)", () => {
  it.each([
    ["dark", whiteThread],
    ["light", blueThread],
  ] as const)("keeps every text of the page readable over its stitches: %s", (mode, drawing) => {
    const threads = coloursOf(drawing);
    expect(threads).toHaveLength(1);
    const c = surfacesOf({ palette: "sashiko", highContrast: false }, mode);
    for (const text of [c.text, c.muted, c.error, c.ok, paletteOf("sashiko").accent[mode]])
      expect(contrast(text, threads[0]), `${text} on ${threads[0]}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("choices", () => {
  it("follows Windows unless a theme is chosen", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("knows each font, Segoe UI otherwise", () => {
    for (const f of FONTS) expect(fontFamily(f.id)).toBe(f.family);
    expect(fontFamily("comic" as FontChoice)).toBe(FONTS[0].family);
    expect(neonSeconds("fast")).toBeLessThan(neonSeconds("medium"));
    expect(neonSeconds("medium")).toBeLessThan(neonSeconds("slow"));
    expect(neonSeconds("warp" as NeonSpeed)).toBe(neonSeconds("medium"));
  });

  it("names the preset an appearance matches", () => {
    expect(presetOf(DEFAULT_APPEARANCE)).toBe("kanade");
    for (const p of PRESETS) {
      expect(offeredAccent(p.set.accent), p.id).toBeDefined();
      expect(presetOf({ ...DEFAULT_APPEARANCE, ...p.set })).toBe(p.id);
      // Each one chooses a palette too (KAN-117), its own colour with it.
      const other: PaletteId = p.set.palette === "base" ? "foret" : "base";
      expect(presetOf({ ...DEFAULT_APPEARANCE, ...p.set, palette: other })).toBeNull();
    }
    for (const [preset, palette] of [
      ["neon", "neon"],
      ["papier", "papier"],
      ["foret", "foret"],
      ["kanade", "base"],
      ["lisible", "base"],
    ] as const) {
      const set = PRESETS.find((p) => p.id === preset)?.set;
      expect(set?.palette, preset).toBe(palette);
      if (palette !== "base") expect(set?.accent, preset).toBe(paletteOf(palette).accent.light);
    }
    // A neon left off matches whatever its colour and speed.
    const off = {
      ...DEFAULT_APPEARANCE,
      neon: { enabled: false, color: "#22d3ee", speed: "fast" },
    };
    expect(presetOf(off as Appearance)).toBe("kanade");
    const lit = { ...DEFAULT_APPEARANCE, neon: { enabled: true, color: "", speed: "medium" } };
    expect(presetOf(lit as Appearance)).toBeNull();
    expect(presetOf({ ...DEFAULT_APPEARANCE, accent: "#123456" })).toBeNull();
  });

  it("zooms by a browser's steps, from 50 to 300 %", () => {
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(104, 0)).toBe(100);
    expect(stepZoom(300, 1)).toBe(300);
    expect(stepZoom(50, -1)).toBe(50);
    expect(stepZoom(1000, 0)).toBe(ZOOM_LEVELS[ZOOM_LEVELS.length - 1]);
  });

  it("grows the lists' rows with the text, in whole pixels (KAN-46)", () => {
    expect(TEXT_SIZES.map((t) => t.size)).toEqual([90, 100, 115, 130]);
    expect(TEXT_SIZES.map((t) => t.label)).toEqual(["Petite", "Normale", "Grande", "Très grande"]);
    expect(rowHeight("track", { compact: false, textSize: 100 })).toBe(ROW_HEIGHTS.track.normal);
    expect(rowHeight("track", { compact: true, textSize: 100 })).toBe(ROW_HEIGHTS.track.compact);
    expect(rowHeight("track", { compact: false, textSize: 130 })).toBe(36);
    expect(rowHeight("track", { compact: true, textSize: 90 })).toBe(22);
    expect(rowHeight("airy", { compact: false, textSize: 115 })).toBe(
      Math.round(ROW_HEIGHTS.airy.normal * 1.15),
    );
    // Never less than the text at any size: each row keeps its line.
    for (const { size } of TEXT_SIZES) {
      for (const compact of [false, true]) {
        expect(rowHeight("track", { compact, textSize: size })).toBeGreaterThanOrEqual(
          Math.ceil((size / 100) * 16 * 1.2),
        );
      }
    }
  });
});

describe("on the page", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("sets the attributes and the variables App.css reads", () => {
    const root = document.createElement("html");
    const chosen: Appearance = {
      ...DEFAULT_APPEARANCE,
      accent: "#2563eb",
      font: "nunito",
      compact: true,
      highContrast: true,
      reduceMotion: true,
      backgroundDim: 70,
      neon: { enabled: true, color: "#22d3ee", speed: "fast" },
    };
    applyAppearance(root, chosen, "dark");
    expect(root.dataset).toMatchObject({
      theme: "dark",
      contrast: "high",
      density: "compact",
      motion: "reduce",
    });
    const variable = (name: string) => root.style.getPropertyValue(name);
    expect(variable("--accent")).toBe(accentColors(chosen, "dark").accent);
    expect(variable("--accent-text")).toBe("#000000");
    expect(variable("--font")).toBe(fontFamily("nunito"));
    expect(variable("--veil")).toBe("rgb(0 0 0 / 70%)");
    expect(variable("--neon")).toBe("#22d3ee");
    expect(variable("--neon-duration")).toBe(`${String(neonSeconds("fast"))}s`);
    expect(variable("--track-row-height")).toBe("24px");
    expect(variable("--artist-row-height")).toBe("50px");
    expect(root.dataset.layout).toBe("library");
    expect(root.dataset.corners).toBeUndefined();
    applyAppearance(root, { ...chosen, corners: "square" }, "dark");
    expect(root.dataset.corners).toBe("square");

    // The widths of the médiathèque's columns, once chosen (KAN-155).
    expect(variable("--now-chosen")).toBe("");
    const arrangement = { ...DEFAULT_APPEARANCE.arrangement, nowWidth: 400 };
    applyAppearance(root, { ...chosen, arrangement }, "dark");
    expect(variable("--now-chosen")).toBe("400px");

    applyAppearance(root, { ...DEFAULT_APPEARANCE, layout: "classic" }, "light");
    expect(variable("--now-chosen")).toBe("");
    expect(root.dataset.corners).toBeUndefined();
    expect(root.dataset.layout).toBe("classic");
    expect(root.dataset.contrast).toBeUndefined();
    expect(root.dataset.density).toBeUndefined();
    expect(root.dataset.motion).toBeUndefined();
    expect(variable("--neon")).toBe("#7c3aed");
    expect(variable("--track-row-height")).toBe("28px");
    expect(variable("--text-scale")).toBe("1");

    // The text alone (KAN-46): the root's size, and the rows with it.
    applyAppearance(root, { ...DEFAULT_APPEARANCE, textSize: 115 }, "dark");
    expect(variable("--text-scale")).toBe("1.15");
    expect(variable("--track-row-height")).toBe("32px");
    expect(variable("--artist-row-height")).toBe("64px");
  });

  it("remembers the last appearance in the browser for the next launch", () => {
    expect(cachedAppearance()).toEqual(DEFAULT_APPEARANCE);
    cacheAppearance({ ...DEFAULT_APPEARANCE, theme: "dark" });
    expect(cachedAppearance().theme).toBe("dark");
    localStorage.setItem("kanade.appearance", "{not json");
    expect(cachedAppearance()).toEqual(DEFAULT_APPEARANCE);
    // Changed by hand, or left by another version (KAN-84).
    for (const odd of ["null", "[]", '"dark"', "4"]) {
      localStorage.setItem("kanade.appearance", odd);
      expect(cachedAppearance()).toEqual(DEFAULT_APPEARANCE);
    }
    localStorage.setItem(
      "kanade.appearance",
      JSON.stringify({
        theme: "pink",
        accent: "red",
        font: 3,
        compact: "yes",
        backgroundDim: 500,
        neon: null,
        zoom: Number.NaN,
        layout: "grid",
        textSize: 0,
        waves: false,
      }),
    );
    expect(cachedAppearance()).toEqual({ ...DEFAULT_APPEARANCE, backgroundDim: 90, waves: false });
    // A palette this version does not know gives way to the base one (KAN-117).
    localStorage.setItem("kanade.appearance", JSON.stringify({ palette: "aurora" }));
    expect(cachedAppearance().palette).toBe("base");
    cacheAppearance({ ...DEFAULT_APPEARANCE, palette: "sakura", font: "mono" });
    expect(cachedAppearance()).toMatchObject({ palette: "sakura", font: "mono" });
    // Corners it does not know, or none kept yet, are round (KAN-150).
    for (const odd of [{ corners: "bevelled" }, { palette: "manga" }]) {
      localStorage.setItem("kanade.appearance", JSON.stringify(odd));
      expect(cachedAppearance().corners).toBe("round");
    }
    cacheAppearance({ ...DEFAULT_APPEARANCE, corners: "square" });
    expect(cachedAppearance().corners).toBe("square");
    // The blocks where they were at first, unless moved (KAN-155).
    expect(cachedAppearance().arrangement).toEqual(DEFAULT_APPEARANCE.arrangement);
    const arrangement = {
      ...DEFAULT_APPEARANCE.arrangement,
      player: "top",
      menuWidth: 250,
    } as const;
    cacheAppearance({ ...DEFAULT_APPEARANCE, arrangement });
    expect(cachedAppearance().arrangement).toEqual(arrangement);
    // Those of Modules too, an arrangement damaged giving way (KAN-157).
    expect(cachedAppearance().modules).toEqual(DEFAULT_APPEARANCE.modules);
    const modules: Modules = {
      columns: [["library"], ["queue", "player", "equalizer"]],
      folded: ["queue"],
      hidden: ["equalizer"],
    };
    cacheAppearance({ ...DEFAULT_APPEARANCE, layout: "modules", modules });
    expect(cachedAppearance()).toMatchObject({ layout: "modules", modules });
    localStorage.setItem(
      "kanade.appearance",
      JSON.stringify({ layout: "modules", modules: { ...modules, columns: [["library"]] } }),
    );
    expect(cachedAppearance()).toMatchObject({
      layout: "modules",
      modules: DEFAULT_APPEARANCE.modules,
    });
    localStorage.setItem(
      "kanade.appearance",
      JSON.stringify({
        ...DEFAULT_APPEARANCE,
        accent: "#2563EB",
        neon: { enabled: true, color: "#22D3EE", speed: "warp" },
        zoom: 1000,
        textSize: 130,
        backgroundDim: -3,
      }),
    );
    expect(cachedAppearance()).toEqual({
      ...DEFAULT_APPEARANCE,
      accent: "#2563eb",
      neon: { enabled: true, color: "#22d3ee", speed: "medium" },
      zoom: 300,
      textSize: 130,
      backgroundDim: 0,
    });
    // What the window shows keeps a row height.
    expect(rowHeight("track", cachedAppearance())).toBeGreaterThan(0);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(() => {
      cacheAppearance(DEFAULT_APPEARANCE);
    }).not.toThrow();
  });
});
