// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCENTS,
  accentColors,
  applyAppearance,
  cacheAppearance,
  cachedAppearance,
  DEFAULT_APPEARANCE,
  fontFamily,
  FONTS,
  GLASS_SATURATE,
  glassOf,
  PANEL_TEXT,
  NEON_COLORS,
  neonSeconds,
  presetOf,
  PRESETS,
  resolveTheme,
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
  type Theme,
  type Transparency,
} from "./appearance";
import { contrast, luminance, mix, toHex, type Rgb } from "./color";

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
  /** The main colour at the top of the page, over its panel (App.css). */
  const BAND = 0.14;

  it("keeps buttons, links, selected rows and grey text readable on its darker panels", () => {
    for (const accent of [...ACCENTS.map((a) => a.light), ...FREE]) {
      const shown = accentColors({ accent, highContrast: false }, "dark");
      expect(contrast(shown.accent, PANEL), accent).toBeGreaterThanOrEqual(4.5);
      const row = mix(shown.accent, PANEL, 0.22);
      expect(contrast(TEXT.dark.normal.text, row), accent).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(TEXT.dark.normal.muted, PANEL)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps grey text at 4.5:1 on the band of the main colour, whatever the colour", () => {
    for (const theme of THEMES) {
      const { muted, panel } = TEXT[theme].normal;
      const under = theme === "dark" ? PANEL : panel;
      for (const accent of [...ACCENTS.map((a) => a.light), ...FREE]) {
        const shown = accentColors({ accent, highContrast: false }, theme).accent;
        const band = mix(shown, under, BAND);
        expect(contrast(muted, band), `${theme} ${accent}`).toBeGreaterThanOrEqual(4.5);
      }
    }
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
          for (const colour of Object.values(PANEL_TEXT[theme])) {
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
          expect(contrast(PANEL_TEXT[theme].text, panel), at).toBeGreaterThanOrEqual(4.5);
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
    // CSS saturate() in sRGB, as the Filter Effects spec writes it.
    const s = GLASS_SATURATE;
    const matrix = [
      [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
      [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
      [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
    ];
    const saturated = (c: Rgb): string =>
      toHex(
        matrix.map((row) =>
          Math.min(255, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2])),
        ) as unknown as Rgb,
      );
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
      expect(
        ACCENTS.some((a) => a.light === p.set.accent),
        p.id,
      ).toBe(true);
      expect(presetOf({ ...DEFAULT_APPEARANCE, ...p.set })).toBe(p.id);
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

    applyAppearance(root, { ...DEFAULT_APPEARANCE, layout: "classic" }, "light");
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
