// @vitest-environment jsdom
// The stylesheets themselves, on a page made by hand: what a palette
// (themes.css), the layout (App.css) and the mini player (mini.css) come to
// together, which none of them says alone. jsdom follows their order and
// how specific each rule is; it draws nothing.
import { afterEach, describe, expect, it } from "vitest";
import mini from "./mini.css?raw";
import stage from "./stage.css?raw";
import themes from "./themes.css?raw";
import { app, sheetsKept, sheetsShown } from "./dev/sheets";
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
import { luminance } from "./lib/color";
import { COLUMNS } from "./lib/tracks";

const root = document.documentElement;

/** What a browser gives a button, and jsdom does not. */
const BUTTONS = "button { text-shadow: none; }";
const FIELDS = "input, select, textarea { font: 13px Arial; }";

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

/** The sheets in a window this wide: jsdom's own keeps its first width. */
const inWindow = (width: number) =>
  app.replace(/@media \(width (<|>=) (\d+)px\)/g, (_, than: string, limit: string) =>
    (than === "<" ? width < Number(limit) : width >= Number(limit))
      ? "@media all"
      : "@media not all",
  );

/** Where the grid puts the blocks, from top to bottom and left to right. */
function gridOf() {
  const grid = styleOf(".app");
  const rows = [...grid.gridTemplateAreas.matchAll(/"([^"]+)"/g)].map((row) => row[1].split(" "));
  // As many widths as columns, as many heights as rows, and the page takes
  // what is left.
  const widths = grid.gridTemplateColumns.match(/(minmax|clamp)\([^)]*\)|\S+/g) ?? [];
  const columns = rows.find((row) => row.includes("center")) ?? [];
  expect(rows.every((row) => row.length === widths.length)).toBe(true);
  expect(widths[columns.indexOf("center")]).toMatch(/^minmax/);
  expect(grid.gridTemplateRows.match(/minmax\([^)]*\)|\S+/g)).toHaveLength(rows.length);
  // The blocks shown, as the keyboard meets them.
  const shown = [...document.querySelectorAll<HTMLElement>(".app > *")]
    .filter((block) => getComputedStyle(block).display !== "none")
    .map((block) => getComputedStyle(block).gridArea.split(" ")[0]);
  return { seen: [...new Set(rows.flat())], shown: [...new Set(shown)] };
}

describe("the sheets (KAN-212)", () => {
  it("are all brought together by App.css, once each", () => {
    expect([...sheetsShown].sort()).toEqual([...sheetsKept].sort());
  });

  // Each of these looks the same wherever it is: a place gives it a margin or
  // a column, never its look again.
  it.each([
    ["a badge", ".badge", /border-radius|padding|font-size/],
    ["a chip", ".chip", /border-radius|background|display/],
    ["a link", ".link-btn", /border|padding|background|font/],
    ["a key", "kbd", /border-radius|font-size/],
    ["a menu's line", ".menu-entry", /border|padding|border-radius|display/],
    ["a card", ".card", /border|border-radius/],
    ["a notice", ".notice", /border-radius|padding|background/],
  ])("write %s once", (_, piece, look) => {
    const end = new RegExp(`(?:^|[\\s>])${piece.replace(".", "\\.")}$`);
    const rules = [...app.replace(/\/\*.*?\*\//gs, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const drawn = rules.filter(
      ([, selectors, body]) =>
        selectors.split(",").some((selector) => end.test(selector.trim())) &&
        [...body.matchAll(/([a-z-]+):/g)].some(([, property]) =>
          new RegExp(`^(?:${look.source})$`).test(property),
        ),
    );
    expect(drawn.map(([, selectors]) => selectors.trim())).toEqual([piece]);
  });
});

describe("the window (KAN-164)", () => {
  // Placed from the page, the hidden head of a table's column made the whole
  // window scroll, both ways, to where it would be in the list unrolled.
  it.each(LOOKS)("never scrolls, for a hidden text either: $palette, $layout", (look) => {
    const library = look.layout === "classic" ? "app" : "app app-library";
    show(
      `<div class="${library}"><main class="center-column"><div class="page">
        <div class="track-scroll"><table><tbody>
          <tr><th><span class="sr-only"></span></th></tr></tbody></table></div>
        <div class="group-actions"><button class="btn action-btn">
          <span class="action-word"></span></button></div>
        <div class="jump-to"><span class="sr-only"></span></div>
      </div></main></div>`,
      [app, themes],
      look.appearance,
      look.modes[0],
    );
    const holders = [...document.querySelectorAll(".sr-only, .action-word")].map(
      ({ parentElement }) => getComputedStyle(parentElement as Element).position,
    );
    // The last one has a place of its own, which it keeps.
    expect(holders).toEqual(["relative", "relative", "absolute"]);
    expect([styleOf("html").overflow, styleOf("body").overflow]).toEqual(["hidden", "hidden"]);
  });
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

  it.each(cases)(
    "each have their place: $player, menu $menu, $width px, playing: $plays",
    ({ width, player, menu, plays }) => {
      const places = placesOf({ ...FIRST_ARRANGEMENT, player, menu }, width < 960);
      const column = places.player === "column";
      // KAN-192: a rail, whose width is not chosen.
      const rail = width < 900;
      const bar = plays && !column ? '<section class="now-playing"></section>' : "";
      const now = plays ? `<aside class="now-column ${column ? "now-tall" : ""}"></aside>` : "";
      const blocks = columnsOf(places).map(
        (name) =>
          ({
            menu: `<aside class="library-side"></aside>${rail ? "" : '<i class="column-edge" data-column="menu"></i>'}`,
            page: '<div class="center-column"></div>',
            now: now && `${now}<i class="column-edge" data-column="now"></i>`,
          })[name],
      );
      show(
        `<div class="app app-library" data-player="${places.player}" data-menu="${places.menu}" data-now="${places.now}"${rail ? " data-rail" : ""}>
          <header class="topbar"></header>${places.player === "top" ? bar : ""}
          ${blocks.join("")}${places.player === "bottom" ? bar : ""}
        </div>`,
        [inWindow(width), themes],
        DEFAULT_APPEARANCE,
        "dark",
      );
      const { seen, shown } = gridOf();
      expect(seen.filter((area) => area !== "player" || bar)).toEqual(shown);
      const sideWidth = styleOf(".app").getPropertyValue("--side-width");
      expect(sideWidth === "3.5rem").toBe(rail);
      // « En cours » gives way in a narrow window, the player never does.
      expect(shown.includes("now")).toBe(plays && (column || width >= 1100));
    },
  );
});

describe("the heart of the track playing (KAN-162)", () => {
  // The classic layout underlines a button that is on: not a full heart.
  it.each(LAYOUTS.map(({ id }) => id))("says it by its colour alone: %s", (layout) => {
    show(
      `<div class="app${layout === "classic" ? "" : " app-library"}"><footer class="now-playing">
        <button class="now-btn now-heart" aria-pressed="true"></button>
        <i style="color: var(--accent)"></i></footer></div>`,
      [app, themes],
      { ...DEFAULT_APPEARANCE, layout },
      "dark",
    );
    const heart = styleOf(".now-heart");
    expect(heart.color).toBe(styleOf("i").color);
    expect(heart.boxShadow).not.toContain("inset");
    expect(heart.backgroundImage).not.toContain("gradient");
  });
});

describe("the fixed buttons of the player's bar (KAN-227)", () => {
  it.each(LAYOUTS.map(({ id }) => id))("do not move with the queue's count: %s", (layout) => {
    const count = '<button class="now-btn"><span class="now-count">20 000</span></button>';
    show(
      `<div class="app${layout === "classic" ? "" : " app-library"}">
        <footer class="now-playing"><div class="now-side">${count}</div></footer>
        <section class="now-column now-tall"><div class="now-side">${count}</div></section></div>`,
      [app, themes],
      { ...DEFAULT_APPEARANCE, layout },
      "dark",
    );
    // Out of the line in the bar; in a column, beside its icon.
    expect(styleOf(".now-playing .now-count").position).toBe("absolute");
    expect(styleOf(".now-playing .now-btn").position).toBe("relative");
    expect(styleOf(".now-tall .now-count").position).not.toBe("absolute");
  });
});

describe("the médiathèque's bar", () => {
  const page = (player: string) => `<div class="app app-library" data-player="${player}">
      <footer class="now-playing"><div class="now-track"><span class="now-cover-frame">
        <span class="now-cover"></span></span></div>
        <div class="now-buttons"><button class="now-btn now-play"></button></div>
        <div class="now-progress"><input type="range"></div></footer>
      <div class="toasts"></div>
    </div>`;
  /** jsdom's window: 1024 px by 768. */
  const SIZE = 0.13 * 1024 - 3 * 16;

  // KAN-161: 80 % taller, in this layout alone.
  it.each(LAYOUTS.map(({ id }) => id))("is the only one with a large cover: %s", (layout) => {
    const large = layout === "library";
    show(page("bottom"), [app, themes], { ...DEFAULT_APPEARANCE, layout }, "dark");
    const { width, height } = styleOf(".now-cover");
    expect([parseFloat(width), parseFloat(height)]).toEqual(large ? [SIZE, SIZE] : [56, 56]);
    const play = parseFloat(styleOf(".now-play").width);
    if (large) expect(play).toBeCloseTo(SIZE * 0.54);
    else expect(play).toBe(2.4 * 16);
  });

  it("has the notices over it, or at the foot of the window when it is at the top", () => {
    show(page("bottom"), [app, themes], DEFAULT_APPEARANCE, "dark");
    // Over its cover, its padding and the window's edge.
    expect(parseFloat(styleOf(".toasts").bottom)).toBeCloseTo(SIZE + 2 * 16 + 8);
    show(page("top"), [app, themes], DEFAULT_APPEARANCE, "dark");
    expect(parseFloat(styleOf(".toasts").bottom)).toBe(1.25 * 16);
  });

  // KAN-175: « Annuler » is there, and the queue's last rows are not under it.
  it("has the notices beside the queue open, where the window has the room", () => {
    const side = (layout: Layout, width: number) => {
      show(page("bottom"), [inWindow(width), themes], { ...DEFAULT_APPEARANCE, layout }, "dark");
      const alone = styleOf(".toasts").getPropertyValue("--toasts-side");
      const queue = document.createElement("div");
      queue.className = "queue-panel";
      document.querySelector(".now-playing")?.append(queue);
      return [alone, styleOf(".toasts").getPropertyValue("--toasts-side")];
    };
    for (const layout of ["library", "classic"] as const) {
      const [alone, beside] = side(layout, 1440);
      expect(alone).toBe("1.25rem");
      expect(beside).toContain("26rem");
      expect(side(layout, 700)).toEqual(["1.25rem", "1.25rem"]);
    }
  });
});

describe("the blocks of Platine", () => {
  const PAGE = `<header class="topbar"></header><div class="center-column"></div>`;
  const COLUMN = `<section class="now-column now-tall now-deck"></section>`;
  const deck = { ...DEFAULT_APPEARANCE, layout: "deck" as const };

  // KAN-156: the médiathèque's grid gives way to its own at every width.
  it.each<[string, string, string[]]>([
    ["the player's column", `${COLUMN}${PAGE}`, ["now", "top", "center"]],
    ["another player chosen", PAGE, ["top", "center"]],
    [
      "a narrow window",
      `${PAGE}<section class="now-playing"></section>`,
      ["top", "center", "player"],
    ],
  ])("each have their place: %s", (_, blocks, order) => {
    for (const width of [600, 1000, 1300, 1800]) {
      show(`<div class="app app-library">${blocks}</div>`, [inWindow(width), themes], deck, "dark");
      const { seen, shown } = gridOf();
      expect(shown).toEqual(order);
      // The bar's row stays, empty, without a player.
      expect(seen.filter((area) => area !== "player" || order.includes(area))).toEqual(order);
    }
  });

  // KAN-116: on « Forte », the text on the glass holds by its halo.
  it("give the pages' tabs the halo of the text on the glass", () => {
    show(
      `<nav class="pages-tabs"><button class="nav-btn">Santé</button></nav>`,
      [BUTTONS, app, themes],
      { ...deck, transparency: "high" },
      "dark",
    );
    expect(styleOf(".nav-btn").textShadow).toBe("none");
    root.setAttribute("data-backdrop", "");
    root.setAttribute("data-glass", "high");
    root.style.setProperty("--glass-tint", "#000000");
    expect(styleOf(".pages-tabs").textShadow).toContain("0px 0px 5px");
    expect(styleOf(".nav-btn").textShadow).toBe(styleOf(".pages-tabs").textShadow);
  });

  it.each(LOOKS.filter((look) => look.layout === "deck" || look.layout === "modules"))(
    "show the page open: $palette, $layout",
    (look) => {
      const tabs = `<nav class="pages-tabs">
          <button class="nav-btn active">Musique</button><button class="nav-btn">Santé</button>
        </nav>`;
      show(
        look.layout === "deck" ? tabs : `<section class="module center-column">${tabs}</section>`,
        [app, themes],
        look.appearance,
        "dark",
      );
      const { backgroundColor, backgroundImage } = styleOf(".nav-btn.active");
      expect(backgroundImage).toContain("linear-gradient");
      expect(backgroundColor).not.toBe(styleOf(".nav-btn:not(.active)").backgroundColor);
    },
  );
});

describe("the blocks of Modules", () => {
  const BLOCKS = `<div class="app app-library">
    <aside class="library-side"></aside>
    <div class="center-column" id="page"></div>
    <div class="modules">
      <div class="modules-column">
        <section class="module" id="player" data-grows>
          <header class="module-title"></header>
          <div class="module-body"><button class="module-btn"></button></div>
        </section>
      </div>
      <div class="modules-column">
        <section class="module center-column" id="library">
          <nav class="pages-tabs"></nav>
        </section>
      </div>
      <div class="modules-column" id="none" hidden>
        <section class="module" id="hidden" data-grows hidden></section>
        <section class="module center-column">
          <div class="module-body" id="folded" hidden></div>
        </section>
      </div>
    </div>
  </div>`;
  const modes = LOOKS.filter((look) => look.layout === "modules").flatMap((look) =>
    look.modes.map((theme) => ({ ...look, theme })),
  );

  // KAN-157: a palette names the panels one by one.
  it.each(modes)("are dressed as the médiathèque's panels: $palette, $theme", (look) => {
    show(BLOCKS, [app, themes], look.appearance, look.theme);
    const dress = (selector: string) => {
      const { background, border, borderRadius, boxShadow } = styleOf(selector);
      return { background, border, borderRadius, boxShadow };
    };
    const [side, page] = [dress(".library-side"), dress("#page")];
    expect(dress("#library")).toEqual(page);
    // Papier's paper is on the lists of its left column only.
    if (look.palette === "papier") delete (side as Partial<typeof side>).background;
    expect(dress("#player")).toMatchObject(side);
    // The pages lie on it, without a panel of their own.
    const tabs = () => {
      const { background, borderTopWidth, borderRadius, boxShadow } =
        styleOf("#library .pages-tabs");
      return { background, borderTopWidth, borderRadius, boxShadow };
    };
    const plain = tabs();
    expect(plain).toMatchObject({ borderTopWidth: "0px", borderRadius: "0px" });
    expect(plain.background).toBe("rgba(0, 0, 0, 0)");
    root.setAttribute("data-backdrop", "");
    expect(tabs()).toEqual(plain);
  });

  it("take no room hidden, nor what is folded", () => {
    const { appearance } = modes[0];
    show(BLOCKS, [app, themes], appearance, "dark");
    for (const id of ["none", "hidden", "folded"]) {
      expect([id, styleOf(`#${id}`).display]).toEqual([id, "none"]);
    }
    expect(styleOf("#player").display).toBe("flex");
  });

  it("are glass over an image, with a halo on « Forte »", () => {
    const { appearance } = modes[0];
    show(BLOCKS, [BUTTONS, app, themes], { ...appearance, transparency: "high" }, "dark");
    root.setAttribute("data-backdrop", "");
    root.setAttribute("data-glass", "high");
    root.style.setProperty("--glass-tint", "#000000");
    expect(styleOf("#player").background).toBe(styleOf(".library-side").background);
    expect(styleOf("#player").textShadow).toContain("0px 0px 5px");
    expect(styleOf("#player .module-btn").textShadow).toBe(styleOf("#player").textShadow);
  });

  it("have their edges in high contrast", () => {
    const { appearance } = modes[0];
    show(BLOCKS, [app, themes], { ...appearance, highContrast: true }, "dark");
    expect(styleOf("#player").border).toBe(styleOf(".library-side").border);
    expect(styleOf("#player").borderTopWidth).not.toBe("0px");
  });
});

describe("the wall of covers (KAN-159)", () => {
  const PAGE = `<div class="app app-library">
      <header class="topbar">
        <button class="mediatheque-btn"></button>
        <div class="history-btns"><button class="round-btn"></button></div>
        <div class="top-center"><div class="top-search">
          <div class="search-box"><input class="search-field" placeholder="Rechercher">
            <span class="search-end"></span></div><button class="btn">Filtres</button>
        </div><button class="search-pill"></button></div>
      </header>
      <div class="wall"><div class="album-view"><div class="album-scroll">
        <div class="album-tile focused"><span class="wall-plain"></span></div>
        <div class="album-tile dim"><span class="wall-caption"></span></div>
      </div></div></div>
      <div class="wall-notes"><div class="filter-chips"><ul></ul><button></button></div></div>
      <div class="wall-scrim"></div>
      <section class="wall-panel"><button class="round-btn wall-close"></button>
        <div class="center-column"></div></section>
      <footer class="now-playing"></footer>
      <div class="toasts"><div class="toast"></div></div>
    </div>`;
  const wall = { ...DEFAULT_APPEARANCE, layout: "wall" as const };
  const looks = LOOKS.filter((look) => look.layout === "wall");

  // A cover may be of any colour: nothing over it lets it through.
  it.each(looks)("has what floats over the covers opaque: $palette", ({ appearance, modes }) => {
    for (const theme of modes) {
      show(PAGE, [app, themes], appearance, theme);
      const over = [
        ".now-playing",
        ".center-column",
        ".mediatheque-btn",
        ".history-btns .round-btn",
        ".wall-close",
        ".search-field",
        ".search-pill",
        ".toast",
      ];
      const seen = over.map((selector) => {
        const { backgroundColor } = styleOf(selector);
        return [selector, /^(#|rgb\(|color\(srgb(?: [\d.]+){3}\))/.test(backgroundColor)];
      });
      expect(seen).toEqual(over.map((selector) => [selector, true]));
    }
  });

  it.each(looks)("goes from edge to edge: $palette", ({ appearance }) => {
    show(PAGE, [app, themes], appearance, "dark");
    const { paddingTop, paddingRight, paddingBottom, paddingLeft } = styleOf(".app-library");
    expect([paddingTop, paddingRight, paddingBottom, paddingLeft].map(parseFloat)).toEqual([
      0, 0, 0, 0,
    ]);
    expect(styleOf(".album-scroll").borderRadius).toBe("0px");
    expect(styleOf(".album-tile").borderRadius).toBe("0px");
  });

  // A dialog opened from a page is inside it: held under nothing (KAN-66).
  it("is under the rest, and keeps no page under it", () => {
    show(PAGE, [app, themes], wall, "dark");
    expect([styleOf(".wall").isolation, styleOf(".wall").zIndex || "auto"]).toEqual([
      "isolate",
      "auto",
    ]);
    for (const selector of [".app", ".wall-panel", ".wall-panel > .center-column"]) {
      const { zIndex, transform, backdropFilter } = styleOf(selector);
      expect([selector, zIndex || "auto", transform || "none", backdropFilter || "none"]).toEqual([
        selector,
        "auto",
        "none",
        "none",
      ]);
    }
  });

  it("keeps its last row and the notices clear of the player, at every width", () => {
    for (const [width, room] of [
      [700, "11.5rem"],
      [1300, "8rem"],
    ] as const) {
      show(PAGE, [inWindow(width), themes], wall, "dark");
      expect(styleOf(".app-library").getPropertyValue("--pill-room")).toBe(room);
      const rems = parseFloat(room);
      expect(parseFloat(styleOf(".album-scroll").paddingBottom)).toBe(rems * 16);
      expect(parseFloat(styleOf(".toasts").bottom)).toBe((rems - 0.5) * 16);
    }
    document.querySelector(".now-playing")?.remove();
    expect(parseFloat(styleOf(".album-scroll").paddingBottom) || 0).toBe(0);
  });

  it("puts the search away while it holds nothing", () => {
    show(PAGE, [app, themes], wall, "dark");
    expect(styleOf(".top-search .btn").display).toBe("none");
    expect(styleOf(".search-end").display).toBe("none");
    const field = document.querySelector<HTMLInputElement>(".search-field");
    field?.focus();
    expect(styleOf(".top-search .btn").display).not.toBe("none");
    expect(styleOf(".search-end").display).toBe("flex");
  });

  it("writes on an album without a cover in high contrast as in any other", () => {
    show(PAGE, [app, themes], { ...wall, highContrast: true }, "light");
    const { backgroundColor, color } = styleOf(".wall-plain");
    expect([backgroundColor, color]).toEqual(["rgb(0, 0, 0)", "rgb(255, 255, 255)"]);
    // An offline album's title is not faded with its cover.
    expect(styleOf(".album-tile.dim").opacity).toBe("1");
  });
});

describe("the tabs of a page", () => {
  // KAN-122: Manga's ink border covered the line under the tab chosen.
  const modes = LOOKS.flatMap((look) => look.modes.map((theme) => ({ ...look, theme })));

  it.each(modes)("show the one chosen: $palette, $theme, $layout", (look) => {
    show(
      `<div class="${look.layout === "classic" ? "app" : "app app-library"}">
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

describe("the buttons (KAN-199)", () => {
  const modes = LOOKS.flatMap((look) => look.modes.map((theme) => ({ ...look, theme })));
  const PAGE = (layout: Layout) => `
    <div class="${layout === "classic" ? "app" : "app app-library"}"><main class="center-column">
      <button class="btn" id="plain"></button><button class="btn btn-primary" id="main"></button>
      <button class="btn btn-quiet" id="quiet"></button>
      <button class="btn btn-danger" id="removes"></button>
      <button class="btn btn-primary btn-danger" id="removed"></button>
      <button class="btn btn-on" id="on"></button>
      <button class="btn" aria-pressed="true" id="pressed"></button>
      <button class="btn btn-small" id="small"></button>
      <button class="btn icon" id="sign"></button>
      <button class="btn btn-small icon" id="small-sign"></button>
    </main></div>
    <i id="nothing" style="background-color: transparent"></i>
    <i id="accent" style="background: var(--accent); color: var(--accent-text)"></i>
    <i id="error" style="background: var(--error); color: var(--danger-text)"></i>`;
  const ALL = ["#plain", "#main", "#quiet", "#removes", "#removed", "#on", "#small", "#sign"];
  const surface = (selector: string) => {
    const { backgroundColor, color } = styleOf(selector);
    return [backgroundColor, color];
  };

  it.each(modes)("have three levels: $palette, $theme, $layout", (look) => {
    show(PAGE(look.layout), [app, themes], look.appearance, look.theme);
    // One in the main colour, and in red in the question that takes away
    // (KAN-102: the médiathèque once took its ground from under its words).
    expect(surface("#main")).toEqual(surface("#accent"));
    expect(surface("#removed")).toEqual(surface("#error"));
    // The others have a ground, and a line at its foot; a quiet one, its words.
    const grounds = ["#plain", "#removes", "#on"].map((selector) => surface(selector)[0]);
    const nothing = styleOf("#nothing").backgroundColor;
    expect(grounds).not.toContain(nothing);
    expect(grounds).not.toContain("");
    expect(surface("#quiet")[0]).toBe(nothing);
    const { borderTopColor, borderBottomColor } = styleOf("#plain");
    expect(borderTopColor).toBe(styleOf("#quiet").borderBottomColor);
    expect(borderBottomColor).not.toBe(borderTopColor);
    // What removes is told by its words, what is on by its ground.
    expect(surface("#removes")[0]).toBe(surface("#plain")[0]);
    expect(surface("#removes")[1]).not.toBe(surface("#plain")[1]);
    expect(surface("#on")[0]).not.toBe(surface("#plain")[0]);
    expect(surface("#pressed")).toEqual(surface("#on"));
  });

  it.each(LOOKS)(
    "have two heights, one size of text, the same corners: $palette, $layout",
    (look) => {
      show(PAGE(look.layout), [app, themes], look.appearance, look.modes[0]);
      const heights = [
        "#plain",
        "#main",
        "#quiet",
        "#removes",
        "#sign",
        "#small",
        "#small-sign",
      ].map((selector) => styleOf(selector).minHeight);
      expect(heights).toEqual([...Array<string>(5).fill("32px"), "28px", "28px"]);
      // A sign alone is as wide as it is high.
      expect(["#sign", "#small-sign"].map((selector) => styleOf(selector).width)).toEqual([
        "32px",
        "28px",
      ]);
      expect(new Set(ALL.map((selector) => styleOf(selector).fontSize))).toEqual(new Set(["14px"]));
      // Never rounder than the panels, whose corners are the palette's (KAN-205).
      const panels = parseFloat(styleOf(":root").getPropertyValue("--frame-radius"));
      const round = `${String(Math.min(8, panels))}px`;
      expect(new Set(ALL.map((selector) => styleOf(selector).borderRadius))).toEqual(
        new Set([round]),
      );
    },
  );

  it("have their whole edge in high contrast", () => {
    for (const { appearance, layout, modes } of LOOKS) {
      show(PAGE(layout), [app, themes], { ...appearance, highContrast: true }, modes[0]);
      const { borderTopColor, borderBottomColor } = styleOf("#plain");
      expect(borderTopColor).toBe(borderBottomColor);
      expect(borderTopColor).not.toBe(styleOf("#quiet").borderTopColor);
    }
  });
});

describe("the buttons of a window", () => {
  // KAN-177: a window is drawn on the page itself, out of the layout.
  it.each(LOOKS)("are the layout's own: $palette, $layout", (look) => {
    const buttons = `<button class="btn"></button><button class="btn btn-primary"></button>
      <button class="btn btn-primary btn-danger"></button><select></select>`;
    show(
      `<div class="${look.layout === "classic" ? "app" : "app app-library"}">${buttons}</div>
      <div class="dialog-backdrop"><div class="dialog">${buttons}</div></div>
      <div class="columns-panel">${buttons}</div>`,
      [app, themes],
      look.appearance,
      look.modes[0],
    );
    const drawn = (inside: string) =>
      ["button:not(.btn-primary)", ".btn-primary", ".btn-danger", "select"].map((control) => {
        const { background, borderRadius, paddingLeft, color } = styleOf(`${inside} ${control}`);
        return [control, background, borderRadius, paddingLeft, color];
      });
    expect(drawn(".dialog")).toEqual(drawn(".app"));
    // The panel of the columns too (KAN-168), on its own ground (KAN-201).
    const shape = (inside: string) =>
      drawn(inside).map(([control, , round, side]) => [control, round, side]);
    expect(shape(".columns-panel")).toEqual(shape(".app"));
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
      expect(styleOf('[aria-selected="true"]').textShadow).toBe(halo);
    },
  );
});

describe("the tabs on the glass", () => {
  // The one chosen too: its ground lets the glass through (KAN-204).
  it.each(LOOKS.filter((look) => look.layout !== "classic"))(
    "have a halo on « Forte »: $palette, $layout",
    (look) => {
      show(
        `<div class="app app-library"><div class="center-column"><main>
          <div class="view-tabs" role="tablist">
            <button role="tab" aria-selected="true">Morceaux</button>
            <button role="tab" aria-selected="false">Albums</button>
          </div>
        </main></div></div>`,
        [BUTTONS, app, themes],
        look.appearance,
        "dark",
      );
      root.setAttribute("data-backdrop", "");
      root.setAttribute("data-glass", "high");
      root.style.setProperty("--glass-tint", "#000000");
      expect(styleOf('[aria-selected="false"]').textShadow).toContain("0px 0px 5px");
      expect(styleOf('[aria-selected="true"]').textShadow).toContain("0px 0px 5px");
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

describe("the cards and the corners (KAN-205)", () => {
  /** Every block a page puts its content in. */
  const CARDS = [
    "settings-section",
    "library-card",
    "empty",
    "stats-section",
    "health-check",
    "health-issue",
    "dup-group",
    "rule-editor",
    "folder-item",
    "tag-tool",
    "tag-detail",
    "online-preview",
  ];
  const cards = CARDS.map((name) => `<div class="card ${name}"></div>`).join("");
  const CONTROLS = `<button class="btn"></button><img class="album-cover" alt="">
    <input class="search-field"><div class="track-scroll"></div>
    <div class="view-tabs"><button role="tab"></button></div><button class="play-big"></button>`;
  /** Over the page, out of the layout. */
  const OVER = `<div class="track-menu"><button class="menu-entry"></button></div>
    <div class="dialog"><div class="card tag-detail" id="inside"></div></div>
    <div class="columns-panel"></div>`;
  const PAGE = (layout: Layout) =>
    layout === "classic"
      ? `<div class="app"><main><nav class="side-panel"></nav>${cards}${CONTROLS}</main></div>${OVER}`
      : `<div class="app app-library"><aside class="library-side"><button class="side-item"></button>
          </aside><div class="center-column"><main>${cards}${CONTROLS}</main></div>
          <aside class="now-column"><section class="card now-card"></section></aside>
          <section class="module"></section><footer class="now-playing"><button class="now-btn">
          </button><button class="now-btn now-play"></button></footer></div>${OVER}`;
  const inPage = (layout: Layout) => (layout === "classic" ? CARDS : [...CARDS, "now-card"]);
  const EVERYTHING = (layout: Layout) => [
    ".card",
    ".btn",
    ".album-cover",
    ".search-field",
    ".track-scroll",
    '[role="tab"]',
    ".play-big",
    ".track-menu",
    ".menu-entry",
    ".dialog",
    ".columns-panel",
    ...(layout === "classic"
      ? []
      : [
          ".library-side",
          ".side-item",
          ".center-column",
          ".now-column",
          ".module",
          ".now-playing",
          ".now-btn",
          ".now-play",
        ]),
  ];

  it.each(LOOKS)("show one card on every page: $palette, $layout", (look) => {
    show(PAGE(look.layout), [app, themes], look.appearance, look.modes[0]);
    const drawn = inPage(look.layout).map((name) => {
      const { backgroundColor, borderTopWidth, borderTopColor, borderRadius } = styleOf(`.${name}`);
      return [backgroundColor, borderTopWidth, borderTopColor, borderRadius].join(" ");
    });
    expect(new Set(drawn).size).toBe(1);
    // A ground of its own, apart from what it is on.
    const on = look.layout === "classic" ? "body" : ".center-column";
    expect(styleOf(".card").backgroundColor).not.toBe(styleOf(on).backgroundColor);
    // In a window too, a step above it.
    expect(styleOf("#inside").backgroundColor).not.toBe(styleOf(".dialog").backgroundColor);
  });

  it.each(LOOKS)("are never rounder than what they are in: $palette, $layout", (look) => {
    show(PAGE(look.layout), [app, themes], look.appearance, look.modes[0]);
    const corner = (selector: string) => parseFloat(styleOf(selector).borderTopRightRadius);
    const panel = look.palette === "terminal" ? 0 : corner(".dialog");
    const card = corner(look.layout === "classic" ? ".btn" : ".settings-section");
    expect(card).toBe(Math.min(8, panel));
    for (const selector of [".btn", ".album-cover", ".track-scroll", ".track-menu"])
      expect([selector, corner(selector)]).toEqual([selector, card]);
    expect(corner(".menu-entry")).toBe(Math.min(4, panel));
  });

  // KAN-150: Manga's own corners have more weight than a plain rule.
  it.each(LOOKS)("are straight when chosen, everywhere: $palette, $layout", (look) => {
    const radii = () =>
      EVERYTHING(look.layout).map((selector) => [selector, styleOf(selector).borderRadius]);
    show(PAGE(look.layout), [app, themes], look.appearance, look.modes[0]);
    const round = radii().filter(([, radius]) => radius !== "0px");
    expect(round).toHaveLength(look.palette === "terminal" ? 0 : EVERYTHING(look.layout).length);
    show(
      PAGE(look.layout),
      [app, themes],
      { ...look.appearance, corners: "square" },
      look.modes[0],
    );
    expect(radii()).toEqual(EVERYTHING(look.layout).map((selector) => [selector, "0px"]));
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
      ["deck", "0px", "0px"],
      ["modules", "0px", "0px"],
      ["wall", "0px", "0px"],
      ["classic", "3rem", "5rem"],
    ]);
  });
});

describe("the drawings of Hi-fi 70", () => {
  // KAN-153: the lists of the classic layout lie right on the wood.
  it("have the dials at the foot of the page's own panel only", () => {
    const dials = LOOKS.filter((look) => look.palette === "hifi").map((look) => {
      show("", [app, themes], look.appearance, "dark");
      const root = styleOf(":root");
      return [look.layout, root.getPropertyValue("--decor").includes("hifi-dials.svg")];
    });
    expect(dials).toEqual([
      ["library", true],
      ["deck", true],
      ["modules", true],
      ["wall", true],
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
      ["deck", "0px", false],
      ["modules", "0px", false],
      ["wall", "0px", false],
      ["classic", "3rem", true],
    ]);
  });
});

describe("the drawings of Kintsugi", () => {
  const looks = LOOKS.filter((look) => look.palette === "kintsugi");

  // KAN-151: the pages' bar and the player's lie over the classic page.
  it("clear the two bars of the classic layout, and only there", () => {
    const places = looks.map((look) => {
      show("", [app, themes], look.appearance, "dark");
      const root = styleOf(":root");
      const decor = root.getPropertyValue("--decor");
      expect(decor).toContain("kintsugi-corner.svg");
      expect(decor).toContain("kintsugi-long.svg");
      const place = (name: string) => root.getPropertyValue(name).trim();
      return [look.layout, place("--crack-top"), place("--crack-foot")];
    });
    expect(places).toEqual([
      ["library", "0px", "0.6rem"],
      ["deck", "0px", "0.6rem"],
      ["modules", "0px", "0.6rem"],
      ["wall", "0px", "0.6rem"],
      ["classic", "3rem", "5rem"],
    ]);
  });

  it("have a thread of gold around the panels, but over the wall, where they float", () => {
    const page = `<div class="app app-library">
      <section class="center-column"></section><footer class="now-playing"></footer></div>`;
    for (const look of looks.filter((l) => l.layout !== "classic")) {
      show(page, [app, themes], look.appearance, "dark");
      for (const panel of [".center-column", ".now-playing"]) {
        const threaded = styleOf(panel).boxShadow.includes("216");
        expect(threaded, `${look.layout} ${panel}`).toBe(look.layout !== "wall");
      }
    }
  });
});

describe("the station of Dernier train (KAN-223)", () => {
  const looks = LOOKS.filter((look) => look.palette === "train");
  const PAGE = (layout: Layout) => `<div class="app${layout === "classic" ? "" : " app-library"}">
      <aside class="now-column"><div class="now-column-titles"><p class="hint"><button
        class="link-btn link-quiet">Album</button></p></div></aside>
      <section class="now-column now-tall now-deck"><div class="now-body"><div class="now-track">
        <div class="now-titles"><span class="now-artist">Artiste</span></div></div></div></section>
      <footer class="now-playing"><div class="now-titles">
        </div></footer></div>`;
  const EDGE = 11;

  it.each(looks)("runs its yellow edge over the bar, clear of it: $layout", (look) => {
    const paddingOf = () => parseFloat(styleOf(".now-playing").paddingTop);
    show(PAGE(look.layout), [app, themes], look.appearance, "dark");
    const edged = paddingOf();
    expect(edged).toBeGreaterThan(EDGE + 6);
    // Over an image, the bar is glass, without it.
    root.setAttribute("data-backdrop", "");
    expect(paddingOf()).toBeLessThan(edged - 6);
  });

  it("writes the title on its sign, in « En cours » and in a column, not in the bar", () => {
    const { appearance } = looks[0];
    show(PAGE("library"), [BUTTONS, app, themes], { ...appearance, transparency: "high" }, "dark");
    root.setAttribute("data-backdrop", "");
    root.setAttribute("data-glass", "high");
    const ink = "rgb(20, 24, 26)";
    for (const selector of [
      ".now-column-titles",
      ".hint",
      ".link-quiet",
      ".now-tall .now-artist",
    ]) {
      const { color, textShadow, textAlign } = styleOf(selector);
      expect([selector, color, textShadow, textAlign]).toEqual([selector, ink, "none", "center"]);
    }
    expect(styleOf(".now-playing .now-titles").color).not.toBe(ink);
  });
});

describe("what lies right on a drawing (KAN-224, KAN-225)", () => {
  // The tiles of Sentō and its painted wall, the curtain of Kabuki.
  const looks = LOOKS.filter((look) => look.palette === "sento" || look.palette === "kabuki");
  const PAGE = `<div class="app app-library"><header class="topbar"><span class="brand"></span>
        <button class="round-btn" id="back" disabled></button><button class="btn" id="filters">
        </button><button class="btn btn-primary" id="update"></button></header>
      <div class="center-column"><div class="view-tabs"><button role="tab" aria-selected="false">
        </button></div><button class="btn" id="columns"></button>
        <button class="btn btn-danger" id="bin"></button></div>
      <footer class="now-playing"></footer></div>`;

  it.each(looks.filter((look) => look.layout !== "classic"))(
    "has a ground of its own: $palette, $layout",
    (look) => {
      // Only the wall of Sentō is painted under the page's own buttons.
      const painted = look.palette === "sento";
      for (const theme of look.modes) {
        show(PAGE, [app, themes], look.appearance, theme);
        const ground = styleOf(".now-playing").backgroundColor;
        expect(ground).toMatch(/^(#|rgb\()/);
        for (const selector of [".brand", "#back"])
          expect([selector, styleOf(selector).backgroundColor]).toEqual([selector, ground]);
        // A button brings its own (KAN-199).
        const none = ["rgba(0, 0, 0, 0)", ""];
        for (const selector of ["#filters", "#columns", "#bin"])
          expect(none).not.toContain(styleOf(selector).backgroundColor);
        expect(styleOf("#back").opacity).toBe("1");
        if (painted) expect(styleOf('[role="tab"]').backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
        // What says more by its colour keeps it.
        expect(styleOf("#update").backgroundColor).not.toBe(ground);
      }
    },
  );

  it("paints the wall over the tiles in the classic layout, and only there", () => {
    const bands = looks
      .filter((look) => look.palette === "sento")
      .map((look) => {
        show("", [app, themes], look.appearance, "light");
        return [look.layout, styleOf(":root").getPropertyValue("--decor").includes("3rem")];
      });
    expect(bands).toEqual([
      ["library", false],
      ["deck", false],
      ["modules", false],
      ["wall", false],
      ["classic", true],
    ]);
  });

  it("draws the curtain up in the classic layout, clear of the pages' buttons", () => {
    const [classic] = looks.filter((l) => l.palette === "kabuki" && l.layout === "classic");
    show(PAGE.replace(" app-library", ""), [app, themes], classic.appearance, "dark");
    const room = () => parseFloat(styleOf(".topbar").paddingBottom);
    const drawn = room();
    // Not over an image of the user's: the band is 7px high.
    root.setAttribute("data-backdrop", "");
    expect(drawn - room()).toBe(7);
  });
});

describe("the seams of Sashiko (KAN-226)", () => {
  const looks = LOOKS.filter((look) => look.palette === "sashiko");
  const PAGE = (layout: Layout) => `<div class="app${layout === "classic" ? "" : " app-library"}">
      <nav class="library-side"></nav><main class="center-column"></main>
      <aside class="now-column"></aside><section class="module"></section>
      <section class="card settings-section"></section><footer class="now-playing"></footer></div>`;

  it.each(looks)("sews each panel along its edge: $layout", (look) => {
    const classic = look.layout === "classic";
    show(PAGE(look.layout), [app, themes], look.appearance, "dark");
    const sewn = [
      ".library-side",
      ".center-column",
      ".now-column",
      ".module",
      ".now-playing",
      ".settings-section",
    ].filter((selector) => styleOf(selector).outlineStyle === "dashed");
    expect(sewn).toEqual(
      classic
        ? [".settings-section"]
        : [".library-side", ".center-column", ".now-column", ".module", ".now-playing"],
    );
  });

  it.each(looks.filter((look) => look.layout !== "classic"))(
    "stops what scrolls in a panel before its seam: $layout",
    (look) => {
      show(PAGE(look.layout), [app, themes], look.appearance, "dark");
      // The seam ends 6px inside the edge.
      for (const selector of [".library-side", ".center-column", ".now-column", ".module"])
        expect([selector, styleOf(selector).borderTopWidth]).toEqual([selector, "7px"]);
      expect(styleOf(".center-column").outlineOffset).toBe("-6px");
    },
  );
});

describe("the play buttons (KAN-207)", () => {
  const PAGE = `<div class="app app-library"><button class="play-big"></button>
      <span class="tile-play"></span>
      <footer class="now-playing"><button class="now-btn now-play"></button></footer></div>
    <div class="mini"><button class="mini-btn mini-play"></button></div>
    <div class="stage"><button class="now-btn now-play"></button></div>`;
  const PLACES = [".play-big", ".now-playing .now-play", ".mini-play", ".stage .now-play"];

  it.each(LOOKS)("look the same everywhere: $palette, $layout", ({ appearance, modes }) => {
    for (const mode of modes) {
      show(PAGE, [BUTTONS, app, themes, stage, mini], appearance, mode);
      const looks = [...PLACES, ".tile-play"].map((selector) => {
        const { background, color, borderRadius, borderTopWidth } = styleOf(selector);
        return { background, color, borderRadius, borderTopWidth };
      });
      for (const look of looks) expect(look).toEqual(looks[0]);
      const glows = PLACES.map((selector) => styleOf(selector).boxShadow);
      expect(new Set(glows).size).toBe(1);
      // Over a cover, it has a shadow too.
      expect(styleOf(".tile-play").boxShadow.startsWith(glows[0])).toBe(true);
    }
  });

  it("keep their look under the mouse, unlike the buttons beside them", () => {
    const hovered = RULES.filter(
      ({ selector, says }) =>
        /\.(now|mini)-btn[^,]*:hover/.test(selector) && /background:/.test(says),
    );
    expect(hovered.length).toBeGreaterThan(3);
    for (const { selector } of hovered) expect(selector).toMatch(/:not\(\.(now|mini)-play\)/);
  });
});

describe("the fields and the greyed (KAN-208)", () => {
  /** Each place a field is typed in, and a list of choices. */
  const PAGE = `<div class="app"><input class="search-field"><select></select><textarea></textarea>
      <div class="library-actions"><input></div><div class="tag-input"><input type="text"></div>
      <div class="tag-tool-row"><input type="text"></div><div class="rule-editor"><input type="number">
      </div><form class="name-form"><input></form><div class="listenbrainz-token">
      <input type="password"></div><input type="search" class="filter-genre"><input type="search" class="chooser-search"></div>`;

  it.each(LOOKS.filter((look) => look.layout === "library"))(
    "have one edge everywhere: $palette",
    ({ appearance, modes }) => {
      for (const mode of modes) {
        show(PAGE, [FIELDS, app, themes], appearance, mode);
        const edges = [...document.querySelectorAll(".app :is(input, select, textarea)")].map(
          (field) => {
            const { borderTopWidth, borderTopStyle, borderTopColor, minHeight } =
              getComputedStyle(field);
            return [borderTopWidth, borderTopStyle, borderTopColor, minHeight].join(" ");
          },
        );
        expect(edges).toHaveLength(11);
        expect(new Set(edges).size).toBe(1);
        expect(edges[0]).toMatch(/^1px solid /);
      }
    },
  );

  it("draw that edge in one rule, and every example in the second line's grey", () => {
    const own = RULES.filter(
      ({ selector, says }) =>
        /(\b(input|select|textarea)|\.search-(field|pill))\)?$/.test(selector) &&
        /border(-color)?: [^;]*var\(--border\)/.test(says),
    );
    expect(own.map(({ selector }) => selector)).toEqual([".swatch-free input"]);
    const examples = RULES.filter(({ selector }) => selector.endsWith("::placeholder"));
    expect(examples).toHaveLength(1);
    expect(examples[0].says).toMatch(/color: var\(--muted\);\s+opacity: 1;/);
  });

  it("grey words by their colour, never by an opacity nothing measures", () => {
    // What cannot be used, is pressed or dragged; pictures, lights and waves.
    const allowed =
      /:disabled|:has\(input:disabled\)|:active$|dragged|cover$|\.icon$|\.neon |now-waves$|^\.mark$|\.mark:hover ~ \.mark$/;
    const faded = RULES.filter(({ says }) => /(^|[^-\w])opacity: (?![01];)/.test(says));
    expect(faded.length).toBeGreaterThan(10);
    const wrong = faded.filter(({ selector }) =>
      selector.split(/,(?![^(]*\))/).some((one) => !allowed.test(one.trim())),
    );
    expect(wrong.map(({ selector }) => selector)).toEqual([]);
    show(
      `<ul class="queue-list"><li class="dim" id="queue"></li></ul>
        <div class="album-tile dim" id="tile"><img class="album-cover" alt=""></div>
        <div class="card health-issue ignored" id="issue"></div><div class="eq-off" id="off"></div>
        <i id="muted" style="color: var(--muted)"></i>`,
      [app, themes],
      DEFAULT_APPEARANCE,
      "dark",
    );
    for (const id of ["#queue", "#tile", "#issue", "#off"]) {
      expect(styleOf(id).color).toBe(styleOf("#muted").color);
      expect(styleOf(id).opacity || "1").toBe("1");
    }
    expect(Number(styleOf("#tile .album-cover").opacity)).toBeLessThan(1);
  });
});

describe("the main colour (KAN-207)", () => {
  it("lights the window once, and no panel", () => {
    const frame =
      /(^|[\s>,(])(body|\.(library-side|center-column|now-column|module|now-playing))\)?$/;
    const grounds = RULES.filter(({ selector, says }) => frame.test(selector) && says);
    expect(grounds.length).toBeGreaterThan(20);
    expect(grounds.filter(({ says }) => says.includes("--accent"))).toEqual([]);
    const lamps = RULES.filter(({ says }) => /--lamp:[^;]*--accent/.test(says));
    expect(lamps.map(({ selector }) => selector)).toEqual([":root"]);
  });

  it("fills a heart, not the stars nor the volume: a value is in the text's colour", () => {
    show(
      `<button class="mark on" id="heart"></button>
        <span class="stars"><button class="mark on" id="star"></button></span>
        <i id="accent" style="color: var(--accent)"></i><i id="text" style="color: var(--text)"></i>`,
      [BUTTONS, app, themes],
      DEFAULT_APPEARANCE,
      "dark",
    );
    expect(styleOf("#heart").color).toBe(styleOf("#accent").color);
    expect(styleOf("#star").color).toBe(styleOf("#text").color);
    expect(styleOf("#star").color).not.toBe(styleOf("#heart").color);
    const volume = RULES.filter(({ selector }) => selector === ".now-volume");
    expect(volume[0].says).toContain("--slider-fill: var(--text)");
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

describe("the Scène (KAN-158)", () => {
  const STAGE = `<div class="app app-library" style="visibility: hidden">
      <main><button class="behind"></button></main><div class="drop-strip drop-strip-shown"></div>
    </div>
    <div class="stage">
      <div class="stage-main"><div class="stage-side">
        <h1 class="stage-title">Un</h1>
        <p class="stage-artist"><button class="link-btn"></button></p>
        <div class="stage-fades"><div class="now-buttons"><button class="now-btn"></button></div></div>
      </div></div>
      <div class="stage-low"><div class="stage-fades stage-more"></div><p class="stage-next"></p></div>
      <button class="now-btn stage-fades stage-close"></button>
    </div>`;
  const SHEETS = [BUTTONS, app, stage, themes];

  it("fades what is there to be used once nothing moves, and takes no click there", () => {
    show(STAGE, SHEETS, DEFAULT_APPEARANCE, "dark");
    const fades = () =>
      [".stage-side .stage-fades", ".stage-close"].map((selector) => {
        const { opacity, pointerEvents } = styleOf(selector);
        return [opacity || "1", pointerEvents || "auto"];
      });
    expect(fades()).toEqual(Array(2).fill(["1", "auto"]));
    document.querySelector(".stage")?.setAttribute("data-still", "true");
    expect(fades()).toEqual(Array(2).fill(["0", "none"]));
    // The pointer goes everywhere, and the title stays.
    for (const selector of [".stage", ".stage-title", ".now-btn"])
      expect(styleOf(selector).cursor).toBe("none");
    expect(styleOf(".stage-title").opacity || "1").toBe("1");
  });

  it("has the next track announced in the place of what fades (KAN-218)", () => {
    show(STAGE, SHEETS, DEFAULT_APPEARANCE, "dark");
    const seen = () =>
      [".stage-more", ".stage-next"].map((selector) => styleOf(selector).opacity || "1");
    expect(seen()).toEqual(["1", "0"]);
    expect(styleOf(".stage-artist .link-btn").pointerEvents || "auto").toBe("auto");
    document.querySelector(".stage")?.setAttribute("data-still", "true");
    expect(seen()).toEqual(["0", "1"]);
    // A name stays in sight, but not the pointer that would press it.
    expect(styleOf(".stage-artist .link-btn").pointerEvents).toBe("none");
  });

  it("hides the page behind, but for the band dropped files go to", () => {
    show(STAGE, SHEETS, DEFAULT_APPEARANCE, "dark");
    expect(styleOf(".behind").visibility).toBe("hidden");
    expect(styleOf(".drop-strip").visibility).toBe("visible");
    // Over it: the page has no layer of its own to keep the band in.
    expect(styleOf(".app").position || "static").toBe("static");
    expect(Number(styleOf(".drop-strip").zIndex)).toBeGreaterThan(Number(styleOf(".stage").zIndex));
    // Its size kept, the page may be larger than the screen: nothing scrolls.
    expect(styleOf(":root").overflow).toBe("hidden");
  });

  it.each(LOOKS)("has the heading of its palette: $palette, $layout", (look) => {
    show(STAGE, SHEETS, look.appearance, look.modes[0]);
    show(STAGE + "<h2></h2>", SHEETS, look.appearance, look.modes[0]);
    expect(styleOf(".stage-title").fontFamily).toBe(styleOf("h2").fontFamily);
  });
});

describe("the colour of a cover (KAN-221)", () => {
  const PAGE = `<div class="app app-library"><div class="center-column"><main></main></div>
    <aside class="now-column"></aside></div>`;
  const drawn = (selector: string) => styleOf(selector).background;
  /** As jsdom writes the colours set below. */
  const PAGE_TINT = "gradient(rgb(18, 52, 86)";
  const NOW_TINT = "gradient(rgb(101, 67, 33)";

  it.each(LOOKS)("is on the page and on « En cours » in $palette, $layout", (look) => {
    for (const mode of look.modes) {
      show(PAGE, [app, themes], { ...look.appearance, coverTint: true }, mode);
      root.style.setProperty("--page-tint", "#123456");
      root.style.setProperty("--now-tint", "#654321");
      delete root.dataset.backdrop;
      expect(drawn("main")).toContain(PAGE_TINT);
      expect(drawn(".now-column")).toContain(NOW_TINT);
      // Over an image, the panels let it through: no colour over it.
      root.dataset.backdrop = "";
      expect(drawn("main")).not.toContain(PAGE_TINT);
      expect(drawn(".now-column")).not.toContain(NOW_TINT);
    }
  });

  it("is nowhere unless asked for, nor in high contrast", () => {
    for (const change of [{}, { coverTint: true, highContrast: true }]) {
      show(PAGE, [app, themes], { ...DEFAULT_APPEARANCE, ...change }, "dark");
      expect(drawn("main")).not.toContain("gradient");
      expect(drawn(".now-column")).not.toContain("gradient");
    }
  });

  it("fades into the next one, but with fewer animations", () => {
    for (const reduceMotion of [false, true]) {
      show(PAGE, [app, themes], { ...DEFAULT_APPEARANCE, coverTint: true, reduceMotion }, "dark");
      for (const selector of ["main", ".now-column"]) {
        const { transition } = styleOf(selector);
        expect([selector, transition.includes("-tint"), transition === "none"]).toEqual([
          selector,
          !reduceMotion,
          reduceMotion,
        ]);
      }
    }
  });
});

describe("the cover playing", () => {
  const COVER = `<div class="app app-library"><aside class="now-column">
    <div class="now-column-frame"><img class="now-column-cover" alt=""></div>
  </aside></div>`;

  // KAN-130: Momiji shows it as the label of a record.
  it("is a record's label in Momiji, and only there", () => {
    for (const look of LOOKS.filter((l) => l.layout !== "classic")) {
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

describe("the controls (KAN-197)", () => {
  const PAGE = `
    <div class="app app-library"><main class="center-column">
      <select id="list"><option>Artiste</option></select>
      <input id="field" type="text"><textarea id="text"></textarea>
      <input id="tick" type="checkbox" checked><input id="choice" type="radio" checked>
      <input id="hidden" class="sr-only" type="radio">
      <input id="slide" class="slider" type="range">
      <i id="accent" style="background-color: var(--accent)"></i>
    </main></div>`;
  const CONTROLS = ["#list", "#field", "#text", "#tick", "#choice", "#slide"];

  it.each(LOOKS)("are Kanade's own in $palette, $layout", ({ modes, appearance }) => {
    for (const theme of modes) {
      show(PAGE, [FIELDS, app, themes], appearance, theme);
      // The page's typeface, never the browser's.
      const { fontFamily } = getComputedStyle(root);
      expect(CONTROLS.map((selector) => styleOf(selector).fontFamily)).toEqual(
        CONTROLS.map(() => fontFamily),
      );
      // Drawn here, a ticked one in the main colour.
      for (const selector of ["#list", "#tick", "#choice", "#slide"]) {
        expect([selector, styleOf(selector).getPropertyValue("appearance")]).toEqual([
          selector,
          "none",
        ]);
      }
      const accent = styleOf("#accent").backgroundColor;
      expect(accent).toMatch(/^(#|rgb)/);
      expect(styleOf("#tick").backgroundColor).toBe(accent);
      expect(styleOf("#choice").backgroundColor).toBe(accent);
      // One only for the keyboard and a screen reader stays out of sight.
      expect(styleOf("#hidden").width).toBe("1px");
    }
  });
});

/** What the sheets say, rule by rule, those of a media query too. */
const RULES = [app, themes, stage, mini].flatMap((sheet) =>
  [...sheet.replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(
    ([, selector, says]) => ({ selector: selector.trim().replace(/\s+/g, " "), says }),
  ),
);

describe("the three states (KAN-204)", () => {
  /** What is active: the page, the tab, the choice in use, what is on. */
  const BESIDE = [
    ".pages-nav .nav-btn",
    ".side-title",
    ".side-item",
    ".side-panel button",
    ".dup-kept",
  ];
  const UNDER = [
    ".topbar .nav-btn",
    ".pages-tabs .nav-btn",
    ".nav-bare",
    '[role="tab"]',
    ".btn-on",
    ".btn.icon",
    "#shuffle",
    "#timer",
    "#pin",
  ];
  const AROUND = [".preset", ".palette-choice", ".layout-choice", ".online-edition", ".picture"];
  const STATES = (layout: Layout) => `
    <div class="${layout === "classic" ? "app" : "app app-library"}"><main class="center-column">
      <nav class="topbar"><button class="nav-btn active"></button></nav>
      <nav class="pages-tabs"><button class="nav-btn active"></button></nav>
      <nav class="pages-nav"><button class="nav-btn active"></button>
        <button class="nav-btn nav-bare active"></button></nav>
      <button class="side-title" aria-current="page"></button>
      <button class="side-item" aria-current="true"></button>
      <ul class="side-panel"><li><button aria-current="true"></button></li></ul>
      <ul class="dup-copies"><li class="dup-kept"></li></ul>
      <div class="view-tabs"><button role="tab" aria-selected="true"></button></div>
      <button class="btn btn-on"></button><button class="btn icon" aria-pressed="true"></button>
      <button class="now-btn" id="shuffle" aria-pressed="true"></button>
      <button class="now-btn now-on" id="timer"></button>
      <button class="mini-btn" id="pin" aria-pressed="true"></button>
      <button class="preset" aria-pressed="true"></button>
      <label class="palette-choice"><input type="radio" checked></label>
      <label class="layout-choice"><input type="radio" checked></label>
      <label class="online-edition"><input type="radio" checked></label>
      <ul class="cover-pictures"><li><button class="picture" aria-pressed="true"></button></li></ul>
      <div class="track-body">
        ${["", "selected", "current-track", "selected current-track"]
          .map(
            (state) => `<div class="track-row ${state}"><div role="gridcell">
              ${state.includes("current") ? '<span class="playing-mark"></span>' : ""}</div></div>`,
          )
          .join("")}
      </div>
      <ul class="queue-list"><li id="row"></li><li class="chosen"></li>
        <li aria-current="true"><b class="queue-title"></b></li>
        <li class="chosen" aria-current="true"><b class="queue-title"></b></li></ul>
      <ol class="now-album"><li aria-current="true"><button class="now-next-play">
        <b class="now-next-title"></b></button></li></ol>
    </main></div>`;
  const grounds = (...selectors: string[]) =>
    new Set(selectors.map((selector) => styleOf(selector).backgroundColor));

  it.each(LOOKS)("have one look each: $palette, $layout", (look) => {
    show(STATES(look.layout), [app, stage, themes, mini], look.appearance, look.modes[0]);
    // A stroke of the main colour, at the side of a row, under the rest.
    const strokes = [...BESIDE, ...UNDER].map((selector) => {
      const { backgroundImage, backgroundPosition, color } = styleOf(selector);
      return [selector, backgroundImage, backgroundPosition, color];
    });
    const [, image, , words] = strokes[0];
    expect(image).toMatch(/^linear-gradient\((#|rgb)/);
    expect(strokes).toEqual([
      ...BESIDE.map((selector) => [selector, image, "0% 50%", words]),
      ...UNDER.map((selector) => [selector, image, "50% 100%", words]),
    ]);
    const lines = AROUND.map((selector) => styleOf(selector).boxShadow);
    expect(new Set(lines).size).toBe(1);
    expect(lines[0]).toMatch(/^(#|rgb).* 0px 0px 0px 1px inset$/);
    // One ground, but for a button, which has its own under it, and a tab on
    // the painting of Sentō.
    const own = [".btn-on", ".btn.icon", ...(look.palette === "sento" ? ['[role="tab"]'] : [])];
    const all = [...BESIDE, ...UNDER, ...AROUND].filter((selector) => !own.includes(selector));
    expect(grounds(...all).size).toBe(1);
    // The rows of a list and of the queue, alike; both states at once.
    const rows = ["", ".selected", ".current-track", ".selected.current-track"].map(
      (state) => `.track-row${state}${state.includes(".") ? "" : ":first-child"}`,
    );
    const queued = [
      "#row",
      ".chosen",
      "#row ~ [aria-current]:not(.chosen)",
      ".chosen[aria-current]",
    ];
    const seen = (selectors: string[]) => selectors.map((s) => styleOf(s).backgroundColor);
    const [none, selected, playing, both] = seen(rows);
    expect(seen(queued).slice(1)).toEqual([selected, playing, both]);
    expect(new Set([none, selected, playing]).size).toBe(3);
    expect(both).toBe(selected);
    // And « Sur cet album » (KAN-220), where nothing is selected.
    expect(styleOf(".now-album button").backgroundColor).toBe(playing);
    // The title of the track playing is in the main colour, selected or not.
    const title = (row: string, cell: string) => styleOf(`${row} ${cell}`).color;
    for (const [at, list, cell] of [
      [2, rows, '[role="gridcell"]'],
      [3, rows, '[role="gridcell"]'],
      [2, queued, ".queue-title"],
      [3, queued, ".queue-title"],
    ] as const)
      expect(title(list[at], cell)).not.toBe(words);
    expect(title(".now-album", ".now-next-title")).toBe(title(queued[2], ".queue-title"));
  });

  it("are written once: no other rule draws one of them", () => {
    const state =
      /\[aria-(?:selected|pressed|current)|\.(?:active|selected|chosen|btn-on|now-on|current-track|dup-kept)(?![\w-])|:checked/;
    const drawn = RULES.filter(
      ({ selector, says }) =>
        state.test(selector.replace(/:not\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "")) &&
        /(?:^|;)\s*(?:background|border|box-shadow|color|font-weight)/.test(says),
    ).map(({ selector }) => selector);
    expect(drawn).toEqual([
      // A box ticked: a control, not a state of Kanade's own.
      'input:where([type="checkbox"], [type="radio"]):checked',
      expect.stringMatching(/^:root:root :is\( \.nav-btn\.active, /),
      expect.stringMatching(/^:is\( ?\.nav-btn\.active, .* ?\)$/),
      expect.stringMatching(/^:root:root :is\( :is\(\.preset, \.cover-pictures button\)/),
      ":root:root :is(.track-body .track-row.selected, .queue-list li.chosen)",
      expect.stringMatching(/^:root:root :is\( ?\.track-body \.track-row\.current-track, /),
      ".track-body .track-row:is(.selected, .current-track):hover",
      expect.stringMatching(/^\.track-body \.track-row\.current-track \[role="gridcell"\]/),
      // The last step of a path, and a heart: full, it says it by itself.
      ".trail [aria-current]",
      '.now-btn.now-heart[aria-pressed="true"]',
      '.mini-heart[aria-pressed="true"]',
    ]);
  });
});

describe("the ring of the keyboard (KAN-203)", () => {
  const LISTS = ":is(.track-scroll, .album-tracks, .album-scroll, .artist-scroll)";

  it("is written once: nothing else draws an outline, but for what is said here", () => {
    const outlined = RULES.filter(({ says }) => /outline(-color|-style|-width)?:/.test(says));
    const drawn = outlined.filter(({ says }) => !says.includes("outline: none"));
    expect(drawn.map(({ selector }) => selector)).toEqual([
      [
        ":focus-visible",
        `:root[data-keys] ${LISTS}:focus .focused`,
        ":is(.album-scroll, .artist-scroll).asked .focused",
        ":is(.album-view, .artist-view):has(> .jump-to) .focused",
        ":root[data-keys] .palette .focused",
        ":is(.swatch, .layout-choice, .palette-choice):has(input:focus-visible)",
      ].join(", "),
      // What is chosen, not what has the keyboard.
      ".swatch:has(input:checked:not(:focus-visible))",
      expect.stringMatching(/^\.track-body \.track-row\.selected, \.queue-list li\.chosen, /),
      expect.stringMatching(/^\.swatch:has\(input:checked\), /),
      // Where what is dragged would go.
      ".playlist-tree.drop-into, .playlist-tree .drop-into",
      // On the white sign of Dernier train, and the seam of Sashiko.
      expect.stringMatching(/^:root\[data-palette="train"\] .* :focus-visible$/),
      expect.stringMatching(/^:root\[data-palette="sashiko"\]/),
      // On the cover behind the mini-player.
      ":is(.mini-btn, .mini-next-play):focus-visible",
    ]);
    expect(drawn[0].says).toContain("outline: 2px solid var(--accent);");
    // Taken off what is given the keyboard to go on from there, and off a
    // list whose row has it.
    const none = outlined.filter(({ says }) => says.includes("outline: none"));
    expect(none.map(({ selector }) => selector)).toEqual([
      `${LISTS}:focus:has(.focused)`,
      ':where([aria-modal="true"], [role="dialog"], main, h1, h2, h3):focus-visible',
      ".columns-panel:focus",
      ".group-text > h1:focus",
      ".palette-field > input",
      ".wall .album-scroll",
      ".wall .album-scroll .album-tile.focused",
      ".stage",
    ]);
  });

  it("is inside what cuts all that leaves it", () => {
    const offsets = RULES.filter(({ says }) => says.includes("--ring-offset:"));
    expect(offsets.map(({ says }) => says.trim())).toEqual([
      "--ring-offset: -2px;",
      "--ring-offset: 2px;",
    ]);
    expect(offsets[1].selector).toBe(".album-tile");
  });
});

describe("what floats (KAN-201)", () => {
  const FLOATS =
    ".track-menu, .columns-panel, .filter-panel, .queue-panel, .chooser-popover, .sleep-choices, .jump-to, .focus-tip, .toast";

  it("has its own ground, and all in it is drawn from that", () => {
    const grounds = RULES.filter(({ selector }) => selector.includes(`:where( ${FLOATS} )`));
    expect(grounds).toHaveLength(2);
    expect(grounds[0].says).toMatch(/--panel: var\(--surface-overlay\);/);
    expect(grounds[1].says).toMatch(/--raised:[^]*--button:[^]*--edge:/);
    expect(grounds[0].says).toMatch(/background: var\(--panel\);/);
    expect(grounds[0].says).toMatch(/box-shadow: var\(--shadow-menu\);/);
    // Its edge, its ground and its shadow are that rule's, not its own (KAN-212).
    for (const float of FLOATS.split(", ")) {
      const own = RULES.filter(({ selector }) => selector === float);
      expect(own.length, float).toBeGreaterThan(0);
      expect(own.map(({ says }) => says).join(), float).not.toMatch(
        /background: var\(--panel\)|box-shadow:|border: /,
      );
    }
  });

  it("has a deeper shadow in the dark", () => {
    const depths = [...app.matchAll(/--shadow-(\w+): [^;]* (\d+)%\);/g)];
    const light = depths.slice(0, 3);
    const dark = depths.slice(3);
    expect(dark.map(([, name]) => name)).toEqual(light.map(([, name]) => name));
    for (const [place, [, , share]] of light.entries())
      expect(Number(dark[place][2])).toBeGreaterThan(Number(share));
  });

  it("is lighter in the dark under the mouse, on and current, never as dark as the page", () => {
    const answers = /:hover|\[aria-(current|pressed|expanded)|\.(active|now-on)\b/;
    const darker = RULES.filter(
      ({ selector, says }) => answers.test(selector) && /background: var\(--bg\)/.test(says),
    );
    expect(darker).toEqual([]);
  });
});

describe("the scroll bars (KAN-198)", () => {
  const named = (pattern: RegExp) =>
    RULES.filter(({ says }) => pattern.test(says)).map(({ selector }) => selector);
  const BOTH = /scrollbar-gutter: stable both-edges/;

  it("are thin, and of one colour, wherever they are", () => {
    expect(named(/scrollbar-width/)).toEqual(["*"]);
    expect(named(/scrollbar-color/)).toEqual([":root"]);
    expect(named(/scrollbar-width: thin;/)).toEqual(["*"]);
    expect(named(/scrollbar-color: var\(--scroll-thumb\) transparent;/)).toEqual([":root"]);
  });

  it("have their place kept in all that scrolls, but a menu, opened at its size", () => {
    const scrolls = RULES.filter(({ says }) =>
      /overflow(-y)?: (hidden )?(auto|scroll);/.test(says),
    );
    expect(scrolls.length).toBeGreaterThan(30);
    const moved = scrolls.filter(({ says }) => !says.includes("scrollbar-gutter: stable"));
    expect(moved.map(({ selector }) => selector).sort()).toEqual([
      ".modules-btn + .chooser-popover",
      ".sleep-choices.floating",
      ".track-menu",
      ".wall-menu",
      ".wall-menu-pages",
    ]);
  });

  it("take it from the two margins of a window or a column, which stay alike", () => {
    const framed = named(BOTH).map((selector) => selector.replace(/^.* /, ""));
    expect([...framed].sort()).toEqual([
      ".chooser-popover.floating",
      ".columns-panel",
      ".dialog",
      ".filter-panel-groups",
      ".now-body",
      ".now-column",
      ".welcome-room",
    ]);
    const padded = RULES.filter(
      ({ selector, says }) =>
        framed.some((name) => new RegExp(`\\${name}(?![\\w-])[^ ]*$`).test(selector)) &&
        /padding(-inline)?:/.test(says),
    );
    // Theirs, that of the player's block in Modules, and a palette's with a seam.
    expect(padded).toHaveLength(framed.length + 2);
    for (const { selector, says } of padded)
      expect(says, selector).toMatch(
        /padding:.* calc\(var\(--(side|space-\d)\)( - 7px)? - var\(--scroll-bar\)\)/,
      );
  });

  it("follow the theme, the glass and the high contrast", () => {
    const thumb = (appearance: Partial<Appearance>, theme: Theme, glass?: string) => {
      show("", [app, themes], { ...DEFAULT_APPEARANCE, ...appearance }, theme);
      if (glass) root.dataset.glass = glass;
      const shown = getComputedStyle(root).getPropertyValue("--scroll-thumb");
      delete root.dataset.glass;
      return /(\d+)%/.exec(shown)?.[1] ?? shown;
    };
    expect([thumb({}, "light"), thumb({}, "dark")]).toEqual(["55", "45"]);
    for (const glass of ["glass", "high"])
      expect([thumb({}, "light", glass), thumb({}, "dark", glass)]).toEqual(["75", "75"]);
    expect([thumb({ highContrast: true }, "light"), thumb({ highContrast: true }, "dark")]).toEqual(
      ["#262626", "#e0e0e0"],
    );
  });
});

describe("the answers to a gesture (KAN-196)", () => {
  /** jsdom has no mouse and presses nothing: the states as classes. */
  const STATES = { hover: "on-hover", active: "on-press", "focus-visible": "on-focus" };
  const sheet = (css: string) =>
    Object.entries(STATES).reduce(
      (text, [state, name]) => text.split(`:${state}`).join(`.${name}`),
      css,
    );
  const SHEETS = [sheet(app), sheet(stage), sheet(themes)];

  /** One of each, where it is in the page. */
  const PAGE = `
    <div class="app app-library">
      <aside class="library-side side-panel">
        <nav class="pages-nav"><button class="nav-btn"></button></nav>
        <button class="side-title"></button><button class="round-btn"></button>
        <button class="side-item"></button>
      </aside>
      <main class="center-column">
        <button class="btn" id="plain"></button>
        <button class="btn btn-primary"></button>
        <button class="btn btn-danger"></button>
        <button class="btn btn-primary btn-danger" id="removed"></button>
        <button class="btn btn-quiet"></button><button class="btn btn-on"></button>
        <button class="link-btn"></button>
        <button class="link-btn link-quiet"></button><button class="chip"></button>
        <button class="update-btn"></button><button class="preset"></button>
        <div class="fold"><h4><button class="fold-head"></button></h4></div>
        <button class="card health-check"></button><button class="play-big"></button>
        <div class="view-tabs"><button role="tab"></button></div>
        <div class="track-head" role="row"><button class="sort-btn"></button></div>
        <div class="track-body"><div class="track-row" role="row"></div></div>
        <div class="artist-row"></div><button class="folder-row"></button>
        <ul class="album-tiles"><li><button class="tile-play"></button></li></ul>
        <button class="folder-follow"></button><button class="found-card"></button>
      </main>
      <footer class="now-playing">
        <button class="now-btn"></button><button class="now-btn now-play"></button>
        <button class="cover-btn now-cover-frame"></button><button class="now-time now-time-switch"></button>
        <div class="sleep-choices"><button class="menu-entry"></button></div>
        <section class="queue-panel"><button class="queue-play"></button></section>
        <ol class="now-next"><li><button class="now-next-play"></button></li></ol>
        <h3><button class="now-card-fold"></button></h3>
      </footer>
    </div>
    <div class="track-menu"><button class="menu-entry" role="menuitem"></button>
      <button class="menu-entry menu-danger" role="menuitem"><svg class="icon"></svg></button></div>
    <div class="toasts"><div class="toast"><button class="toast-close"></button></div></div>`;
  const CONTROLS = [
    ".track-body .track-row",
    ".artist-row",
    ".pages-nav .nav-btn",
    ".side-title",
    ".round-btn",
    ".side-item",
    "#plain",
    ".btn-primary",
    ".btn-danger",
    "#removed",
    ".btn-quiet",
    ".btn-on",
    ".link-btn",
    ".link-quiet",
    ".chip",
    ".update-btn",
    ".preset",
    ".fold-head",
    ".health-check",
    ".play-big",
    ".tile-play",
    "[role=tab]",
    ".sort-btn",
    ".folder-row",
    ".found-card",
    ".folder-follow",
    ".now-btn:not(.now-play)",
    ".now-play",
    ".cover-btn",
    ".now-time-switch",
    ".sleep-choices .menu-entry",
    ".queue-play",
    ".now-next-play",
    ".now-card-fold",
    ".menu-entry",
    ".menu-danger",
    ".toast-close",
  ];
  /** How it looks: what a state may change. */
  const look = (element: Element) => {
    const style = getComputedStyle(element);
    return (
      [
        "background",
        "background-color",
        "border-color",
        "color",
        "box-shadow",
        "filter",
        "opacity",
        "outline",
        "scale",
        "text-decoration",
        "text-decoration-thickness",
      ]
        // At its own size is not another look: what is left with fewer animations.
        .map((name) => `${name}: ${style.getPropertyValue(name).replace(/^1$/, "none")}`)
        .join("; ")
    );
  };

  it.each(LOOKS)("differ for each control in $palette, $layout", ({ modes, appearance }) => {
    for (const reduceMotion of [false, true]) {
      show(PAGE, SHEETS, { ...appearance, reduceMotion }, modes[0]);
      for (const selector of CONTROLS) {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Nothing matches ${selector}`);
        const rest = look(element);
        const seen = Object.values(STATES).map((name) => {
          // The mouse is over what it presses.
          const names = name === "on-press" ? [name, "on-hover"] : [name];
          element.classList.add(...names);
          const state = look(element);
          element.classList.remove(...names);
          return state;
        });
        expect([selector, new Set([rest, ...seen]).size]).toEqual([selector, 4]);
      }
    }
  });

  it.each(LOOKS)(
    "have one ring under the keyboard in $palette, $layout",
    ({ modes, appearance }) => {
      show(PAGE, SHEETS, appearance, modes[0]);
      /** The menus and the panels over the page have a main colour of their own. */
      const floats = new Set<string>();
      const page = new Set<string>();
      for (const selector of CONTROLS) {
        const element = document.querySelector(selector) as Element;
        element.classList.add("on-focus");
        const { outline } = getComputedStyle(element);
        element.classList.remove("on-focus");
        const over = element.closest(".track-menu, .sleep-choices, .queue-panel, .toast");
        (over ? floats : page).add(outline);
      }
      for (const rings of [page, floats]) {
        expect(rings.size).toBe(1);
        expect([...rings][0]).toMatch(/^2px solid (#|rgb)/);
      }
    },
  );

  // KAN-168: the médiathèque's own colour under the mouse took it away.
  it.each(LOOKS)("leave a chosen row its colour in $palette, $layout", ({ modes, appearance }) => {
    show(PAGE, SHEETS, appearance, modes[0]);
    const row = document.querySelector(".track-body .track-row") as Element;
    row.classList.add("selected");
    const { backgroundColor } = getComputedStyle(row);
    const chosen = backgroundColor;
    row.classList.add("on-hover");
    expect(getComputedStyle(row).backgroundColor).toBe(chosen);
  });

  it("moves nothing with fewer animations", () => {
    const OPENED = [".track-menu", ".sleep-choices", ".queue-panel"];
    for (const reduceMotion of [false, true]) {
      show(PAGE, SHEETS, { ...DEFAULT_APPEARANCE, reduceMotion }, "dark");
      for (const selector of OPENED) {
        const { animation } = styleOf(selector);
        expect([selector, animation === "none"]).toEqual([selector, reduceMotion]);
      }
      for (const selector of [".play-big", ".now-play", "#plain"]) {
        const element = document.querySelector(selector);
        const sizes = Object.values(STATES).map((name) => {
          element?.classList.add(name);
          const { scale } = styleOf(selector);
          element?.classList.remove(name);
          return scale;
        });
        expect([selector, sizes.every((size) => /^(1|none)?$/.test(size))]).toEqual([
          selector,
          reduceMotion,
        ]);
        expect([selector, styleOf(selector).transition === "none"]).toEqual([
          selector,
          reduceMotion,
        ]);
      }
    }
  });

  // A button in the main colour goes away from its text under the mouse
  // (--accent-hover, --error-hover): darker under white, lighter under black.
  it.each(PALETTES)("keeps the words of a button as easy to read in $id", (palette) => {
    for (const theme of palette.modes) {
      const appearance = {
        ...DEFAULT_APPEARANCE,
        ...choosePalette(DEFAULT_APPEARANCE, palette.id),
      };
      show(PAGE, [app, themes], appearance, theme);
      const style = getComputedStyle(root);
      for (const name of ["--accent-text", "--danger-text"]) {
        const text = style.getPropertyValue(name).trim();
        expect([name, theme, luminance(text) > 0.5]).toEqual([name, theme, theme === "light"]);
      }
    }
  });
});
