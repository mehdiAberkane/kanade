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
    steps: ["0.25rem", "0.5rem", "0.75rem", "1rem", "1.5rem", "2rem"],
    before: {
      "0.05em": 1,
      "0.05rem": 3,
      "1px": 2,
      "0.1rem": 10,
      "2px": 1,
      "0.15rem": 9,
      "0.2rem": 17,
      "4px": 10,
      "0.3em": 1,
      "0.3rem": 21,
      "0.35rem": 37,
      "0.4rem": 42,
      "7px": 5,
      "0.45rem": 5,
      "8px": 6,
      "0.55rem": 2,
      "0.6rem": 34,
      "0.65rem": 1,
      "0.7rem": 8,
      "12px": 3,
      "0.8rem": 4,
      "0.85rem": 2,
      "0.9rem": 15,
      "16px": 2,
      "1.1rem": 1,
      "1.2rem": 6,
      "1.25rem": 15,
      "1.35rem": 1,
      "1.6rem": 3,
      "1.75rem": 3,
      "1.8rem": 1,
      "36px": 1,
      "2.75rem": 2,
      "4rem": 1,
      "6rem": 2,
    },
  },
  corners: {
    property: /^border(?:-[a-z]+-[a-z]+)?-radius$/,
    parts: lengths,
    steps: ["4px", "8px", "12px", "999px"],
    before: {
      "1px": 1,
      "2px": 2,
      "3px": 2,
      "6px": 24,
      "7px": 4,
      "9px": 3,
      "10px": 12,
      "14px": 1,
    },
  },
  shadows: {
    property: /^box-shadow$/,
    // Drawn inside, it is a line or a wash, not a shadow.
    parts: (value) => whole(value).filter((shadow) => !shadow.startsWith("inset ")),
    steps: ["none"],
    before: {
      "0 12px 40px rgb(0 0 0 / 50%)": 1,
      "0 1px 4px rgb(0 0 0 / 18%)": 1,
      "0 2px 10px rgb(0 0 0 / 35%)": 3,
      "0 4px 16px rgb(0 0 0 / 15%)": 2,
      "0 4px 16px rgb(0 0 0 / 25%)": 1,
      "0 6px 18px rgb(0 0 0 / 30%)": 1,
      "0 8px 24px rgb(0 0 0 / 25%)": 1,
      "0 8px 28px rgb(0 0 0 / 35%)": 2,
      "0 8px 30px rgb(0 0 0 / 45%)": 1,
    },
    own: {
      "0 0 0 5px #4a1612": 1,
      "0 0 24px rgb(233 140 70 / 0.35), 0 8px 28px rgb(0 0 0 / 0.45)": 1,
      "0 0 7px color-mix(in srgb, var(--accent) 38%, transparent)": 1,
      "0 0 7px color-mix(in srgb, var(--neon-cyan) 38%, transparent)": 1,
      "0 1.5vh 6vh rgb(0 0 0 / 0.35)": 1,
      "0 1px 1px rgb(60 45 10 / 0.2)": 1,
      "0 2px 14px rgb(0 0 0 / 0.55)": 1,
      "3px 3px 0 var(--manga-ink)": 1,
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

describe("the scales", () => {
  // A value of its own fails here: take the step nearest to it, by its variable
  // (docs/interface.md). A value from before that is gone goes from `before` too.
  it.each(Object.entries<Family>(FAMILIES))("hold the %s", (_, family) => {
    expect(offScale(family)).toEqual({ ...family.before, ...family.own });
  });

  it("have no italic: the fonts Kanade brings have none", () => {
    for (const sheet of SHEETS) expect(sheet).not.toContain("italic");
  });

  it("are the variables of App.css", () => {
    const [sheet = ""] = SHEETS;
    const variables = (prefix: string) =>
      [...sheet.matchAll(new RegExp(`--${prefix}(?:-[a-z0-9]+)?: ([^;]+);`, "g"))].map(
        ([, value]) => value,
      );
    expect(variables("type")).toEqual(FAMILIES.text.steps);
    expect(variables("space")).toEqual(FAMILIES.spaces.steps);
    expect([...variables("round"), "999px"]).toEqual(FAMILIES.corners.steps);
    expect(variables("shadow")).toHaveLength(3);
    expect(variables("time")).toEqual(["120ms", "180ms", "240ms"]);
    expect(variables("control")).toEqual(["1.75rem", "2rem"]);
    const layers = variables("layer").map(Number);
    expect(layers).toEqual([...layers].sort((a, b) => a - b));
  });
});
