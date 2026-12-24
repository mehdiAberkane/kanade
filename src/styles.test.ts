// @vitest-environment jsdom
// The stylesheets themselves, on a page made by hand: what a palette
// (themes.css), the layout (App.css) and the mini player (mini.css) come to
// together, which none of them says alone. jsdom follows their order and
// how specific each rule is; it draws nothing.
import { afterEach, describe, expect, it } from "vitest";
import app from "./App.css?raw";
import mini from "./mini.css?raw";
import themes from "./themes.css?raw";
import {
  DEFAULT_APPEARANCE,
  LAYOUTS,
  PALETTES,
  alwaysDark,
  applyAppearance,
  choosePalette,
  type Appearance,
  type Layout,
  type Theme,
} from "./lib/appearance";
import {
  columnsOf,
  FIRST_ARRANGEMENT,
  MENU_PLACES,
  placesOf,
  PLAYER_PLACES,
} from "./lib/arrangement";
import { COLUMNS } from "./lib/tracks";

const root = document.documentElement;

/** What a browser gives a button, and jsdom does not. */
const BUTTONS = "button { text-shadow: none; }";

/** A page in this appearance, with the stylesheets in their order. */
function show(html: string, sheets: string[], appearance: Appearance, theme: Theme) {
  document.head.innerHTML = "";
  for (const sheet of sheets) {
    const style = document.createElement("style");
    style.textContent = sheet;
    document.head.append(style);
  }
  document.body.innerHTML = html;
  applyAppearance(root, appearance, theme);
}

function styleOf(selector: string): CSSStyleDeclaration {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Nothing matches ${selector}`);
  return getComputedStyle(element);
}

/** Every palette in each layout. */
const LOOKS = PALETTES.flatMap((palette) =>
  LAYOUTS.map((layout) => ({
    palette: palette.id,
    layout: layout.id,
    modes: palette.modes,
    appearance: {
      ...DEFAULT_APPEARANCE,
      ...choosePalette(DEFAULT_APPEARANCE, palette.id),
      layout: layout.id,
    },
  })),
);

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  root.removeAttribute("style");
  for (const name of root.getAttributeNames()) root.removeAttribute(name);
});

describe("the blocks of the médiathèque", () => {
  // KAN-155: a block the grid has no place for would break it.
  const cases = [600, 1000, 1300].flatMap((width) =>
    PLAYER_PLACES.flatMap((player) =>
      MENU_PLACES.flatMap((menu) =>
        [true, false].map((plays) => ({ width, player: player.id, menu: menu.id, plays })),
      ),
    ),
  );

  /** App.css in a window this wide: jsdom's own keeps its first width. */
  const inWindow = (width: number) =>
    app.replace(/@media \(width (<|>=) (\d+)px\)/g, (_, than: string, limit: string) =>
      (than === "<" ? width < Number(limit) : width >= Number(limit))
        ? "@media all"
        : "@media not all",
    );

  it.each(cases)(
    "each have their place: $player, menu $menu, $width px, playing: $plays",
    ({ width, player, menu, plays }) => {
      const places = placesOf({ ...FIRST_ARRANGEMENT, player, menu }, width < 960);
      const column = places.player === "column";
      const bar = plays && !column ? '<section class="now-playing"></section>' : "";
      const now = plays ? `<aside class="now-column ${column ? "now-tall" : ""}"></aside>` : "";
      const blocks = columnsOf(places).map(
        (name) =>
          ({
            menu: '<aside class="library-side"></aside><i class="column-edge" data-column="menu"></i>',
            page: '<div class="center-column"></div>',
            now: now && `${now}<i class="column-edge" data-column="now"></i>`,
          })[name],
      );
      show(
        `<div class="app app-library" data-player="${places.player}" data-menu="${places.menu}" data-now="${places.now}">
          <header class="topbar"></header>${places.player === "top" ? bar : ""}
          ${blocks.join("")}${places.player === "bottom" ? bar : ""}
        </div>`,
        [inWindow(width), themes],
        DEFAULT_APPEARANCE,
        "dark",
      );
      const grid = styleOf(".app");
      const rows = [...grid.gridTemplateAreas.matchAll(/"([^"]+)"/g)].map((row) =>
        row[1].split(" "),
      );
      // From top to bottom, then from left to right, as the elements come.
      const shown = [...document.querySelectorAll<HTMLElement>(".app > *")]
        .filter((block) => getComputedStyle(block).display !== "none")
        .map((block) => getComputedStyle(block).gridArea.split(" ")[0]);
      const seen = [...new Set(rows.flat())];
      expect(seen.filter((area) => area !== "player" || bar)).toEqual([...new Set(shown)]);
      // As many widths as columns, and the page takes what is left.
      const widths = grid.gridTemplateColumns.match(/minmax\([^)]*\)|\S+/g) ?? [];
      const columns = rows.find((row) => row.includes("center")) ?? [];
      expect(rows.every((row) => row.length === widths.length)).toBe(true);
      expect(widths[columns.indexOf("center")]).toMatch(/^minmax/);
      expect(grid.gridTemplateRows.match(/minmax\([^)]*\)|\S+/g)).toHaveLength(rows.length);
      // « En cours » gives way in a narrow window, the player never does.
      expect(shown.includes("now")).toBe(plays && (column || width >= 1100));
    },
  );
});

describe("the tabs of a page", () => {
  // KAN-122: Manga's ink border covered the line under the tab chosen.
  const modes = LOOKS.flatMap((look) => look.modes.map((theme) => ({ ...look, theme })));

  it.each(modes)("show the one chosen: $palette, $theme, $layout", (look) => {
    show(
      `<div class="${look.layout === "library" ? "app app-library" : "app"}">
        <div class="view-tabs" role="tablist">
          <button role="tab" aria-selected="true">Morceaux</button>
          <button role="tab" aria-selected="false">Albums</button>
        </div>
      </div>`,
      [app, themes],
      look.appearance,
      look.theme,
    );
    const chosen = styleOf('[aria-selected="true"]');
    const other = styleOf('[aria-selected="false"]');
    // By its surface or the line under it: bolder text alone is easy to miss.
    expect([chosen.backgroundColor, chosen.borderBottomColor]).not.toEqual([
      other.backgroundColor,
      other.borderBottomColor,
    ]);
  });
});

describe("a button that deletes", () => {
  const modes = LOOKS.flatMap((look) => look.modes.map((theme) => ({ ...look, theme })));

  // KAN-102: the médiathèque's outline took its red surface, and left its
  // dark text on the dark panel.
  it.each(modes)("keeps its surface under its text: $palette, $theme, $layout", (look) => {
    show(
      `<div class="${look.layout === "library" ? "app app-library" : "app"}">
        <button class="btn btn-danger">Envoyer</button>
      </div>`,
      [app, themes],
      look.appearance,
      look.theme,
    );
    // Read before the page changes: what jsdom gives follows its element.
    const { backgroundColor, color } = styleOf(".btn-danger");
    const colour = (name: string) => styleOf(":root").getPropertyValue(name).trim();
    document.body.innerHTML = `<p style="background: ${colour("--error")}; color: ${colour("--danger-text")}"></p>`;
    const wanted = styleOf("p");
    expect([backgroundColor, color]).toEqual([wanted.backgroundColor, wanted.color]);
  });
});

describe("the tabs over an image", () => {
  const TABS = `<div class="app"><main>
    <div class="view-tabs" role="tablist">
      <button role="tab" aria-selected="true">Morceaux</button>
      <button role="tab" aria-selected="false">Albums</button>
    </div>
  </main></div>`;

  // KAN-122: right on the image in the classic layout, as the titles are,
  // but a button takes no shadow from the text around it.
  it.each(LOOKS.filter((look) => look.layout === "classic"))(
    "have the halo of the text around them: $palette",
    (look) => {
      show(TABS, [BUTTONS, app, themes], look.appearance, "dark");
      root.setAttribute("data-backdrop", "");
      const halo = styleOf("main").textShadow;
      expect(halo).not.toBe("");
      expect(styleOf('[aria-selected="false"]').textShadow).toBe(halo);
      // Manga's is filled: no halo blurs the text on it.
      const own = look.palette === "manga" ? "none" : halo;
      expect(styleOf('[aria-selected="true"]').textShadow).toBe(own);
    },
  );
});

describe("the mini player's window", () => {
  // KAN-122: the page's background filled the corners its card rounds.
  it.each(LOOKS)("is clear around its card: $palette, $layout", (look) => {
    // As mini.tsx does.
    show(`<div id="root"></div>`, [app, themes, mini], alwaysDark(look.appearance), "dark");
    for (const selector of ["html", "body", "#root"]) {
      const { backgroundColor, backgroundImage } = styleOf(selector);
      expect([selector, backgroundColor]).toEqual([selector, "rgba(0, 0, 0, 0)"]);
      expect([selector, backgroundImage]).toEqual([selector, "none"]);
    }
  });
});

describe("the headers of the list", () => {
  /** How wide a letter of Cascadia Mono is, to its size. */
  const MONO_LETTER = 1200 / 2048;
  /** Their size and the room on each side (App.css, .track-scroll, .track-row). */
  const SIZE = 14.4;
  const SIDES = 16;

  // KAN-122: « Favori » read « Favo… » in Terminal.
  it("fit their column in the fixed-width font", () => {
    const terminal = { ...DEFAULT_APPEARANCE, ...choosePalette(DEFAULT_APPEARANCE, "terminal") };
    show(`<button class="sort-btn">Favori</button>`, [app, themes], terminal, "dark");
    const spacing = parseFloat(styleOf(".sort-btn").letterSpacing) || 0;
    const cut = COLUMNS.filter(
      (c) => c.label.length * (MONO_LETTER + spacing) * SIZE > c.width - SIDES,
    );
    expect(cut.map((c) => c.label)).toEqual([]);
  });

  it("keep the letters of the other fonts as they are", () => {
    show(`<button class="sort-btn">Favori</button>`, [app, themes], DEFAULT_APPEARANCE, "dark");
    expect(parseFloat(styleOf(".sort-btn").letterSpacing) || 0).toBe(0);
  });
});

describe("the corners of the panels", () => {
  const BLOCKS = `
    <div class="settings-section"></div><div class="library-card"></div>
    <div class="empty"></div><div class="stats-section"></div>
    <div class="health-check"></div><div class="health-issue"></div>
    <div class="dup-group"></div><div class="track-scroll"></div>`;
  const KEPT = `
    <button class="btn"></button><img class="album-cover" alt="">
    <div class="track-menu"></div><div class="dialog"></div>`;
  const pageOf = (layout: Layout) =>
    layout === "library"
      ? `<div class="app app-library">
          <aside class="library-side"></aside>
          <div class="center-column"><main>${BLOCKS}${KEPT}</main></div>
          <aside class="now-column"><section class="now-card"></section></aside>
          <footer class="now-playing"><canvas class="now-waves"></canvas></footer>
        </div>`
      : `<div class="app">
          <main><nav class="side-panel"></nav>${BLOCKS}${KEPT}</main>
          <footer class="now-playing"><canvas class="now-waves"></canvas></footer>
        </div>`;
  /** What App.css and the palettes round, past the blocks on the page. */
  const PANELS = {
    library: [".library-side", ".center-column", ".now-column", ".now-card", ".now-playing"],
    classic: [".side-panel"],
  };
  const ON_PAGE = [
    ".settings-section",
    ".library-card",
    ".empty",
    ".stats-section",
    ".health-check",
    ".health-issue",
    ".dup-group",
    ".track-scroll",
  ];
  const others = [".btn", ".album-cover", ".track-menu", ".dialog"];
  const radii = (selectors: string[]) =>
    selectors.map((selector) => [selector, styleOf(selector).borderRadius]);

  // KAN-150: Manga's own corners have more weight than a plain rule.
  it.each(LOOKS)("are straight when chosen, the rest as before: $palette, $layout", (look) => {
    const panels = [...PANELS[look.layout], ...ON_PAGE];
    show(pageOf(look.layout), [app, themes], look.appearance, "dark");
    const round = radii(panels);
    const kept = radii(others);
    show(pageOf(look.layout), [app, themes], { ...look.appearance, corners: "square" }, "dark");
    expect(radii(panels)).toEqual(panels.map((selector) => [selector, "0px"]));
    expect(radii(others)).toEqual(kept);
    // Terminal is straight all over, whatever is chosen.
    const straight = round.filter(([, radius]) => radius === "0px").length;
    if (look.palette === "terminal") expect(straight).toBe(panels.length);
    else
      expect(round.filter(([s]) => s !== ".side-panel").every(([, r]) => r !== "0px")).toBe(true);
  });
});

describe("the drawings of Matsuri", () => {
  // KAN-152: the pages' bar and the player's lie over the classic page.
  it("clear the two bars of the classic layout, and only there", () => {
    const places = LOOKS.filter((look) => look.palette === "matsuri").map((look) => {
      show("", [app, themes], look.appearance, "dark");
      const place = (name: string) => styleOf(":root").getPropertyValue(name).trim();
      return [look.layout, place("--sky-top"), place("--garland-foot")];
    });
    expect(places).toEqual([
      ["library", "0px", "0px"],
      ["classic", "3rem", "5rem"],
    ]);
  });
});

describe("the drawings of Hi-fi 70", () => {
  // KAN-153: the lists of the classic layout lie right on the wood.
  it("have the dials at the foot of the médiathèque's page only", () => {
    const dials = LOOKS.filter((look) => look.palette === "hifi").map((look) => {
      show("", [app, themes], look.appearance, "dark");
      const root = styleOf(":root");
      return [look.layout, root.getPropertyValue("--decor").includes("hifi-dials.svg")];
    });
    expect(dials).toEqual([
      ["library", true],
      ["classic", false],
    ]);
  });
});

describe("the drawings of Aurore", () => {
  // KAN-154: the pages' bar and the player's lie over the classic page.
  it("clear the two bars of the classic layout, and only there", () => {
    const places = LOOKS.filter((look) => look.palette === "aurore").map((look) => {
      show("", [app, themes], look.appearance, "dark");
      const root = styleOf(":root");
      const decor = root.getPropertyValue("--decor");
      expect(decor).toContain("aurore-lights.svg");
      expect(decor).toContain("aurore-firs.svg");
      return [look.layout, root.getPropertyValue("--sky-top").trim(), decor.includes("4rem")];
    });
    expect(places).toEqual([
      ["library", "0px", false],
      ["classic", "3rem", true],
    ]);
  });
});

describe("the cards of the palettes", () => {
  // KAN-152: hidden radios placed from the window made it scroll too.
  it("hold their hidden radio", () => {
    show(
      `<label class="palette-choice"><input type="radio" class="sr-only"></label>`,
      [app, themes],
      DEFAULT_APPEARANCE,
      "dark",
    );
    expect(styleOf(".sr-only").position).toBe("absolute");
    expect(styleOf(".palette-choice").position).toBe("relative");
  });
});

describe("the cover playing", () => {
  const COVER = `<div class="app app-library"><aside class="now-column">
    <div class="now-column-frame"><img class="now-column-cover" alt=""></div>
  </aside></div>`;

  // KAN-130: Momiji shows it as the label of a record.
  it("is a record's label in Momiji, and only there", () => {
    for (const look of LOOKS.filter((l) => l.layout === "library")) {
      show(COVER, [app, themes], look.appearance, "dark");
      const round = [".now-column-frame", ".now-column-cover"].map(
        (selector) => styleOf(selector).borderRadius === "50%",
      );
      expect([look.palette, round]).toEqual([
        look.palette,
        Array(2).fill(look.palette === "momiji"),
      ]);
    }
  });
});
