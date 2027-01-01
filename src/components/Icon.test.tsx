// @vitest-environment jsdom
// The icons are drawn (KAN-206): a character in their place would be the
// font's, and another one in each of those Apparence offers.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Icon } from "./Icon";

/** Signs no font draws alike: media keys, stars, hearts, ticks, emojis, triangles. */
const SIGNS = /[\u2300-\u23ff\u25a0-\u27bf\u2b00-\u2bff\u{1f000}-\u{1faff}\u21ba\u266a]/u;
/** An arrow, a cross or a chevron by itself: a sign too. In a sentence, a text. */
const ALONE = /(?:>|content: "|^)\s*[←→↑↓×‹›]\s*(?:<|"|$)/m;

/** The files of the interface, without their comments and their tests. */
const SOURCES = Object.entries(
  import.meta.glob<string>(["../*.{ts,tsx,css}", "./*.tsx", "../lib/*.ts", "!../**/*.test.*"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
).map(([file, text]): [string, string] => [
  file,
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""),
]);

afterEach(cleanup);

describe("the icons", () => {
  it("are never a character of the font", () => {
    expect(SOURCES.length).toBeGreaterThan(150);
    const signs = SOURCES.filter(([, text]) => SIGNS.test(text) || ALONE.test(text));
    expect(signs.map(([file]) => file)).toEqual([]);
    // What the search would find.
    for (const sign of ["<b>♥</b>", '"▲"', "🔊", "▶"]) expect(sign).toMatch(SIGNS);
    for (const sign of ["<b>×</b>", 'content: "›";', "  ↑\n"]) expect(sign).toMatch(ALONE);
    expect("Artiste → artiste de l'album").not.toMatch(ALONE);
  });

  it("have three sizes, which follow the text's", () => {
    const sizes = ([16, 20, 24] as const).map((size) => {
      const { container } = render(<Icon name="heart" size={size} />);
      const icon = container.querySelector("svg");
      return [icon?.getAttribute("width"), icon?.getAttribute("height")];
    });
    expect(sizes).toEqual([
      ["1rem", "1rem"],
      ["1.25rem", "1.25rem"],
      ["1.5rem", "1.5rem"],
    ]);
  });
});
