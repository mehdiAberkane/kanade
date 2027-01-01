// The scales of the interface (KAN-195, docs/interface.md): a rule takes the
// size of its text, its spaces, its corners, its shadow, its level and its
// durations among a few. The sheets are read as text.
import { describe, expect, it } from "vitest";
import app from "./App.css?raw";
import mini from "./mini.css?raw";
import stage from "./stage.css?raw";
import themes from "./themes.css?raw";

const SHEETS = [app, themes, stage, mini].map((sheet) => sheet.replace(/\/\*[^]*?\*\//g, ""));

interface Family {
  /** The properties whose values it reads. */
  property: RegExp;
  /** What it looks at in a value: each length, or the value as a whole. */
  parts: (value: string) => string[];
  /** The steps of the scale; a variable is always one. */
  steps: string[];
  /** Values from before the scale, and how many times each is there. They only
      go: a new one takes a step, and one less is one less here. */
  before: Record<string, number>;
  /** Values that keep their own: a palette's drawing, the Scene, whose sizes
      follow the screen, the size of the page's text itself. */
  own?: Record<string, number>;
}

/** Each length, inside a calc() too. What follows the window (vw, %…) has no step. */
const lengths = (value: string) =>
  (value.match(/(?<![\w.-])-?(?:\d*\.)?\d+(?:rem|px|em)\b/g) ?? []).map((length) =>
    length.replace("-", ""),
  );
const whole = (value: string) => (value.startsWith("var(--") ? [] : [value]);
const durations = (value: string) => value.match(/(?<![\w.-])(?:\d*\.)?\d+m?s\b/g) ?? [];

const FAMILIES = {
  text: {
    property: /^font-size$/,
    parts: lengths,
    steps: ["0.75rem", "0.8125rem", "0.875rem", "1rem", "1.25rem", "1.75rem", "2.5rem"],
    before: {},
    own: {
      // The page's own, which the others follow.
      "16px": 1,
      // The drawings: the summary kept as an image, the months of a chart.
      "12px": 1,
      "14px": 1,
      "20px": 1,
      "28px": 2,
      // The Scene.
      "0.9rem": 2,
      "1.4rem": 1,
      "1.6rem": 1,
      "2rem": 2,
      "3.4rem": 1,
    },
  },
  weights: {
    property: /^font-weight$/,
    parts: whole,
    steps: ["400", "600"],
    before: {},
    // The title on the Scene.
    own: { "800": 1 },
  },
  spaces: {
    property: /^(?:(?:row-|column-)?gap|(?:padding|margin)(?:-[a-z-]+)?)$/,
    parts: lengths,
    // By the variables only (KAN-209).
    steps: [],
    before: {},
    own: {
      // A tab over the line under it.
      "1px": 1,
      // A field's text, after the glass drawn in it.
      "2.75rem": 2,
      // The widest margins, where the rest follows the window.
      "4rem": 1,
      "6rem": 2,
      // The drawings: Manga's hard shadows, Papier's tape, Kabuki's curtain,
      // Sashiko's seam.
      "4px": 5,
      "36px": 1,
      "7px": 5,
    },
  },
  corners: {
    property: /^border(?:-[a-z]+-[a-z]+)?-radius$/,
    parts: lengths,
    // By the variables only: « Coins » of Apparence changes them all (KAN-205).
    steps: [],
    before: {},
    // Manga's panels and tabs, drawn by hand.
    own: { "1px": 1, "2px": 1, "3px": 1, "6px": 1, "7px": 1, "9px": 3 },
  },
  shadows: {
    property: /^box-shadow$/,
    // Drawn inside, it is a line or a wash, not a shadow.
    parts: (value) => whole(value).filter((shadow) => !shadow.startsWith("inset ")),
    steps: ["none"],
    before: {
      "0 1px 4px rgb(0 0 0 / 18%)": 1,
    },
    own: {
      "0 0 0 5px #4a1612": 1,
      "0 0 24px rgb(233 140 70 / 0.35), 0 8px 28px rgb(0 0 0 / 0.45)": 1,
      "0 0 7px color-mix(in srgb, var(--neon-cyan) 38%, transparent)": 1,
      "0 0 7px color-mix(in srgb, var(--neon-violet) 38%, transparent)": 1,
      "0 1.5vh 6vh rgb(0 0 0 / 0.35)": 1,
      "0 1px 1px rgb(60 45 10 / 0.2)": 1,
      "0 2px 14px rgb(0 0 0 / 0.55)": 1,
      "4px 4px 0 var(--manga-ink)": 1,
    },
  },
  levels: {
    property: /^z-index$/,
    parts: whole,
    steps: ["-1", "0", "1"],
    before: { "2": 3, "3": 1, "5": 3 },
    own: { "9999": 1 },
  },
  durations: {
    property: /^(?:transition|animation)(?:-duration|-delay)?$/,
    parts: durations,
    steps: [],
    before: {},
    own: { "500ms": 1, "900ms": 2 },
  },
} satisfies Record<string, Family>;

/** The values of a family that are on no step, and how many times each is there. */
function offScale({ property, parts, steps }: Family): Record<string, number> {
  const found: Record<string, number> = {};
  for (const sheet of SHEETS)
    for (const [, name = "", value = ""] of sheet.matchAll(
      /(?<=[{;]\s*)([a-z-]+):\s*([^;{}]+);/g,
    )) {
      if (!property.test(name)) continue;
      for (const part of parts(value.replace(/\s+/g, " ").replace(" !important", "").trim()))
        if (!steps.includes(part)) found[part] = (found[part] ?? 0) + 1;
    }
  return found;
}

/** « Affichage compact » (KAN-210): the scales it takes a step down. */
const COMPACT = /:root\[data-density="compact"\] \{([^}]*)\}/;

/** What a block sets, by variable, in rem. */
const sizesOf = (block: string) =>
  new Map(
    [...block.matchAll(/(--[a-z0-9-]+): ([\d.]+)rem;/g)].map(([, name = "", size]) => [
      name,
      Number(size),
    ]),
  );

describe("the scales", () => {
  // A value of its own fails here: take the step nearest to it, by its variable
  // (docs/interface.md). A value from before that is gone goes from `before` too.
  it.each(Object.entries<Family>(FAMILIES))("hold the %s", (_, family) => {
    expect(offScale(family)).toEqual({ ...family.before, ...family.own });
  });

  it("are all smaller compact, in the same order, and no control under 24 px (KAN-210)", () => {
    const [app = ""] = SHEETS;
    const compact = sizesOf(COMPACT.exec(app)?.[1] ?? "");
    const usual = sizesOf(app.slice(0, app.search(COMPACT)));
    expect([...compact.keys()]).toEqual(
      expect.arrayContaining(["--type-title", "--space-3", "--space-4", "--control"]),
    );
    for (const [name, size] of compact) expect(size, name).toBeLessThan(usual.get(name) ?? 0);
    for (const family of ["--type-", "--space-", "--control"]) {
      const sizes = [...usual].filter(([name]) => name.startsWith(family));
      const shown = sizes.map(([name, size]) => compact.get(name) ?? size);
      expect(shown, family).toEqual([...shown].sort((a, b) => a - b));
    }
    expect(compact.get("--control-small")).toBeGreaterThanOrEqual(1.5);
  });

  // A block has no density of its own: what it is made of has one. Only the
  // entries of the left column change shape, on one line.
  it("carry the density alone (KAN-210)", () => {
    const named = SHEETS.flatMap((sheet) => [
      ...sheet.matchAll(/:root\[data-density="compact"\] ([^{,]+?)\s*[{,]/g),
    ]).map(([, selector]) => selector);
    expect(named.filter((selector) => !/side-|pages-nav/.test(selector))).toEqual([]);
  });

  it("have no italic: the fonts Kanade brings have none", () => {
    for (const sheet of SHEETS) expect(sheet).not.toContain("italic");
  });

  it("are the variables of App.css", () => {
    const [app = ""] = SHEETS;
    // Compact has its own (KAN-210), read below.
    const sheet = app.replace(COMPACT, "");
    const variables = (prefix: string) =>
      [...sheet.matchAll(new RegExp(`--${prefix}(?:-[a-z0-9]+)?: ([^;]+);`, "g"))].map(
        ([, value]) => value,
      );
    expect(variables("type")).toEqual(FAMILIES.text.steps);
    expect(variables("space")).toEqual([
      ...["0.125rem", "0.25rem", "0.5rem", "0.75rem", "1rem", "1.5rem", "2rem"],
    ]);
    expect(variables("round")).toEqual([
      "min(4px, var(--frame-radius))",
      "min(8px, var(--frame-radius))",
      "var(--frame-radius)",
      // A pill, a round button; then both straight, when chosen.
      ...["999px", "50%", "0px", "0px"],
    ]);
    expect(variables("shadow")).toHaveLength(6);
    expect(variables("time")).toEqual(["120ms", "180ms", "240ms"]);
    expect(variables("control")).toEqual(["1.75rem", "2rem"]);
    const layers = variables("layer").map(Number);
    expect(layers).toEqual([...layers].sort((a, b) => a - b));
  });
});
