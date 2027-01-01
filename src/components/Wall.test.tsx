// @vitest-environment jsdom
// The wall of covers (KAN-159) as a user meets it: the albums over the whole
// window, one opened over them, the pages behind the menu, the search.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import {
  createMockLibraries,
  type LibrariesScenario,
  type MockLibraries,
} from "../dev/mockLibraries";
import { backTo, trailOf } from "../dev/testPages";
import type { AlbumView } from "../lib/albums";
import { cacheAppearance, DEFAULT_APPEARANCE, type Appearance } from "../lib/appearance";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
/** A track of an album, in library 1 (Musique) or 3 (Disque externe, offline). */
function row(
  title: string,
  album: string,
  artist: string,
  track: number,
  more: { cover?: boolean; library?: number } = {},
): TrackRow {
  const { cover = false, library = 1 } = more;
  const id = nextId++;
  return [
    ...[id, library, library === 3 ? 2 : 0, null, `D:\\Musique\\${album}\\${title}.flac`],
    ...[title, artist, null, album, track, null, 1990, "Jazz", "FLAC", 300_000, 900, 30_000_000],
    ...[null, 1_700_000_000_000, cover, false, false, 0, null, null, null, null, null, null, null],
    ...[0, null, 0],
  ] as unknown as TrackRow;
}

/** Four albums, by artist: Gold (a cover), Hits, Kind of Blue, Zen (offline). */
const SAMPLE = (): TrackRow[] => {
  nextId = 1;
  return [
    row("Waterloo", "Gold", "Abba", 1, { cover: true }),
    row("Fernando", "Gold", "Abba", 2, { cover: true }),
    row("Osez", "Hits", "Bashung", 1),
    row("So What", "Kind of Blue", "Miles Davis", 1),
    row("Blue in Green", "Kind of Blue", "Miles Davis", 2),
    row("Larsen", "Zen", "Zazie", 1, { library: 3 }),
  ];
};

/** Sixty albums of one track. */
const MANY = () => {
  nextId = 1;
  return Array.from({ length: 60 }, (_, i) =>
    row("Un", `Album ${String(i).padStart(2, "0")}`, i < 30 ? "A" : "B", 1),
  );
};

interface Options {
  tracks?: () => TrackRow[];
  scenario?: LibrariesScenario;
  appearance?: Partial<Appearance>;
  overrides?: Partial<Record<string, Override>>;
}

/** The fake Rust side, the window a wall. */
function backend(options: Options = {}) {
  const { tracks = SAMPLE, scenario = "sample", overrides = {} } = options;
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario, stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  let appearance: Appearance = {
    ...DEFAULT_APPEARANCE,
    layout: "wall",
    ...options.appearance,
  };
  cacheAppearance(appearance);
  const rows = tracks();
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      if (cmd === "appearance_get") return appearance;
      if (cmd === "appearance_set") {
        ({ appearance } = args as { appearance: Appearance });
        return appearance;
      }
      if (cmd === "tracks_list" && scenario === "sample") return tracks();
      if (cmd === "track_cover") {
        const found = rows.find((r) => r[0] === (args as { id: number }).id);
        return found?.[19] ? new Uint8Array([0xff, 0xd8, 0xff]) : new Uint8Array(0);
      }
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

async function renderApp() {
  vi.resetModules();
  // jsdom has no object URLs: a name per cover is enough here.
  let made = 0;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:cover-${++made}` }));
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

const button = (app: App, name: string | RegExp) => app.screen.getByRole("button", { name });
const search = (app: App) => app.screen.getByRole<HTMLInputElement>("searchbox");
const wall = () => {
  const found = document.querySelector<HTMLElement>(".wall");
  if (!found) throw new Error("No wall");
  return found;
};
/** The grid of the wall, whatever is open over it. */
const grid = () => {
  const found = wall().querySelector<HTMLElement>(".album-scroll");
  if (!found) throw new Error("No tiles on the wall");
  return found;
};
/** The wall is behind what is open: out of the keyboard's and the reader's way. */
const aside = () => wall().hasAttribute("inert");
const tiles = () => [...grid().querySelectorAll<HTMLElement>('[role="option"]')];
/** The titles on the wall, in order. */
const titles = () => tiles().map((tile) => (tile.getAttribute("aria-label") ?? "").split(",")[0]);
/** The album the keyboard is on. */
const focused = () =>
  document
    .getElementById(grid().getAttribute("aria-activedescendant") ?? "")
    ?.getAttribute("aria-label")
    ?.split(",")[0];
/** The panel over the wall, by its name. */
const panel = (app: App, name: string) => {
  const found = app.screen
    .getAllByRole("region", { name })
    .find((region) => region.matches(".wall-panel"));
  if (!found) throw new Error(`Nothing over the wall is named ${name}`);
  return found;
};

/** The window once its wall is drawn. */
async function opened(options: Options = {}) {
  const { calls } = backend(options);
  const app = await renderApp();
  await app.waitFor(() => {
    expect(titles().length).toBeGreaterThan(0);
  });
  return { app, calls };
}

async function openAlbum(app: App, title: string) {
  await app.user.click(app.screen.getByRole("option", { name: new RegExp(`^${title},`) }));
  return panel(app, "Album");
}

/** An entry of the menu: a page, a library or a list. */
async function choose(app: App, name: string | RegExp) {
  await app.user.click(button(app, /ouvrir le menu|Ouvrir le menu/));
  const menu = app.within(app.screen.getByRole("dialog", { name: "Menu" }));
  await app.user.click(menu.getByRole("button", { name }));
}

/** A wall this large, 200 pixels of it under the player; jsdom lays nothing out. */
function sized(width: number, height: number, under = 0) {
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: () => void) {}
      observe() {
        observers.add(this.callback);
      }
      disconnect() {
        observers.delete(this.callback);
      }
    },
  );
  const size = { width, height };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.height);
  if (under) {
    const style = document.createElement("style");
    style.className = "under";
    style.textContent = `.album-scroll { padding-bottom: ${under}px; }`;
    document.head.append(style);
  }
  return (app: App, next: number) => {
    size.width = next;
    app.act(() => {
      for (const observe of observers) observe();
    });
  };
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  document.querySelector("style.under")?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("data-layout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the wall", () => {
  it("shows the albums alone, each with its name, its cover or a tile of its colour", async () => {
    const { app } = await opened();
    expect(document.documentElement.dataset.layout).toBe("wall");
    const main = app.screen.getByRole("main");
    expect(main).toBe(wall());
    expect(app.within(main).getByRole("heading", { level: 1 }).textContent).toBe(
      "Toute la musique",
    );
    expect(app.screen.getByRole("listbox", { name: "Albums : Toute la musique" })).toBe(grid());
    expect(titles()).toEqual(["Gold", "Hits", "Kind of Blue", "Zen"]);
    const [gold, hits] = app.screen.getAllByRole("option");
    expect(gold.getAttribute("aria-label")).toBe("Gold, Abba, 1990 · 2 pistes");
    await app.waitFor(() => {
      expect(gold.querySelector("img")?.getAttribute("src")).toMatch(/^blob:cover/);
      expect(
        hits.querySelector<HTMLElement>(".wall-plain")?.style.getPropertyValue("--tile"),
      ).toMatch(/^#/);
    });
    expect(hits.textContent).toBe("HitsBashung");
    // No page, no list, no way back: a menu and the search.
    expect(app.screen.queryByRole("navigation")).toBeNull();
    expect(document.querySelector(".wall-panel")).toBeNull();
    expect(app.screen.queryByRole("button", { name: "Page précédente" })).toBeNull();
    expect(button(app, "Ouvrir le menu").textContent).toBe("");
    expect(search(app)).toBeTruthy();
  });

  it("opens an album over it, and is as it was once it is closed", async () => {
    const { app } = await opened();
    grid().scrollTop = 30;
    app.fireEvent.scroll(grid());
    for (const close of [
      () => app.user.keyboard("{Escape}"),
      () => app.user.click(button(app, "Revenir au mur")),
      () => backTo(app, "Mur"),
      () => app.user.click(document.querySelector(".wall-scrim") as HTMLElement),
    ]) {
      const album = await openAlbum(app, "Kind of Blue");
      expect(app.within(album).getByRole("heading", { name: "Kind of Blue" })).toBeTruthy();
      expect(app.within(album).getByText("Blue in Green")).toBeTruthy();
      expect(trailOf(app)).toEqual(["Mur", "Kind of Blue"]);
      // The wall stays behind, out of the keyboard's and the reader's way.
      expect(aside()).toBe(true);
      expect(app.screen.getAllByRole("main").filter((main) => !wall().contains(main))).toHaveLength(
        1,
      );
      expect(wall().getAttribute("role")).toBeNull();
      expect(titles()).toHaveLength(4);
      await close();
      expect(app.screen.queryByRole("region", { name: "Album" })).toBeNull();
      expect(aside()).toBe(false);
      await app.waitFor(() => {
        expect(document.activeElement).toBe(grid());
      });
      expect(focused()).toBe("Kind of Blue");
      expect(grid().scrollTop).toBe(30);
    }
  });

  it("is walked with the arrows, and Enter opens the album", async () => {
    // Three tiles of 120 pixels a row, 2 between them; the player over the last 150.
    sized(364, 400, 150);
    const { app } = await opened({
      tracks: MANY,
      overrides: {
        album_view_get: () => ({ sort: { column: "title", descending: false }, size: 120 }),
      },
    });
    grid().focus();
    await app.user.keyboard("{ArrowRight}{ArrowDown}");
    expect(focused()).toBe("Album 04");
    expect(grid().scrollTop).toBe(0);
    // The third row, wholly above the player; then the first again.
    await app.user.keyboard("{ArrowDown}");
    expect(focused()).toBe("Album 07");
    expect(grid().scrollTop).toBe(3 * 122 - 250);
    await app.user.keyboard("{Home}");
    expect(grid().scrollTop).toBe(0);
    await app.user.keyboard("{Enter}");
    expect(panel(app, "Album")).toBeTruthy();
  });

  it("plays an album from its cover, and goes to its artist, without opening it (KAN-174)", async () => {
    const { app, calls } = await opened();
    const tile = app.screen.getByRole("option", { name: /^Kind of Blue,/ });
    await app.user.click(app.within(tile).getByTitle("Lire « Kind of Blue »"));
    expect(calls.filter((c) => c.cmd === "audio_add").map((c) => c.args)).toEqual([
      expect.objectContaining({
        mode: "play",
        origin: { kind: "album", title: "Kind of Blue", artist: "Miles Davis" },
      }),
    ]);
    expect(aside()).toBe(false);
    expect(focused()).toBe("Kind of Blue");
    await app.user.pointer({ keys: "[MouseRight]", target: tile });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Aller à l'artiste" }));
    expect(await app.screen.findByRole("article", { name: "Miles Davis" })).toBeTruthy();
    expect(aside()).toBe(true);
  });

  it("keeps the same albums at the top as the window is resized", async () => {
    const resize = sized(1000, 500);
    const { app } = await opened({ tracks: MANY });
    const columns = () => new Set(tiles().map((tile) => tile.style.left)).size;
    const top = () => {
      const tile = tiles().find((o) => parseFloat(o.style.top) >= grid().scrollTop - 1);
      return tile?.getAttribute("aria-label")?.split(",")[0];
    };
    const before = columns();
    const height = parseFloat(tiles().find((o) => o.style.top !== "0px")?.style.top ?? "");
    grid().scrollTop = 4 * height;
    app.fireEvent.scroll(grid());
    expect(top()).toBe(`Album ${String(4 * before).padStart(2, "0")}`);
    resize(app, 600);
    expect(columns()).toBeLessThan(before);
    const now = Math.floor((4 * before) / columns()) * columns();
    expect(top()).toBe(`Album ${String(now).padStart(2, "0")}`);
    // Hidden: as it was.
    const { scrollTop } = grid();
    resize(app, 0);
    expect(grid().scrollTop).toBe(scrollTop);
  });

  it("says a disk is not there", async () => {
    const { app } = await opened();
    await choose(app, /^Disque externe/);
    expect(titles()).toEqual(["Zen"]);
    expect(app.screen.getByText(/« Disque externe » est hors ligne/)).toBeTruthy();
    expect(button(app, "Disque externe : ouvrir le menu").textContent).toBe("Disque externe");
    expect(app.screen.getByRole("option").classList.contains("dim")).toBe(true);
  });
});

describe("the search over the wall", () => {
  it("filters the covers, from the top, and gives the wall back once empty", async () => {
    const { app } = await opened({ tracks: MANY });
    grid().scrollTop = 40;
    app.fireEvent.scroll(grid());
    await app.user.keyboard("{Control>}f{/Control}");
    expect(document.activeElement).toBe(search(app));
    await app.user.keyboard("album 41");
    await app.waitFor(() => {
      expect(titles()).toEqual(["Album 41"]);
    });
    expect(grid().scrollTop).toBe(0);
    expect(document.activeElement).toBe(search(app));
    await app.user.clear(search(app));
    await app.waitFor(() => {
      expect(titles()[0]).toBe("Album 00");
    });
    expect(grid().scrollTop).toBe(40);
    // Still typing: the field keeps the keyboard.
    expect(document.activeElement).toBe(search(app));
  });

  it("closes the album open over what it finds", async () => {
    const { app } = await opened();
    const album = await openAlbum(app, "Gold");
    await app.user.type(search(app), "blue");
    await app.waitFor(() => {
      expect(album.isConnected).toBe(false);
      expect(titles()).toEqual(["Kind of Blue"]);
    });
    // All of the album is there, not only what was found.
    await app.user.clear(search(app));
    await app.user.type(search(app), "so what");
    const whole = await openAlbum(app, "Kind of Blue");
    expect(app.within(whole).getByText("Blue in Green")).toBeTruthy();
  });

  it("proposes the artists it finds, over the covers (KAN-173)", async () => {
    const { app } = await opened();
    await app.user.type(search(app), "miles");
    const found = await app.screen.findByRole("region", { name: "Artistes et albums trouvés" });
    // The albums are the wall's.
    expect(
      app
        .within(found)
        .getAllByRole("button", { name: /^(?!Lire)/ })
        .map((b) => b.textContent),
    ).toEqual([expect.stringMatching(/Miles DavisArtiste · 1 album$/)]);
    expect(search(app).parentElement?.querySelector("[role=status]")?.textContent).toBe("1 album");
    // ↓ goes to the covers.
    await app.user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(grid());
    await app.user.click(app.within(found).getByRole("button", { name: "Lire « Miles Davis »" }));
    await app.user.click(app.within(found).getByRole("button", { name: /^Miles/ }));
    expect(await app.screen.findByRole("article", { name: "Miles Davis" })).toBeTruthy();
    expect(found.isConnected).toBe(false);
  });

  it("says when nothing is found, and empties the search and the filters", async () => {
    const { app } = await opened();
    await app.user.type(search(app), "zzz");
    expect(await app.screen.findByText(/Rien ne correspond/)).toBeTruthy();
    await app.user.click(app.within(wall()).getByRole("button", { name: "Tout effacer" }));
    expect(search(app).value).toBe("");
    expect(titles()).toHaveLength(4);
    await app.user.click(button(app, /^Filtres/));
    await app.user.click(app.screen.getByRole("checkbox", { name: /^Sans pochette/ }));
    await app.waitFor(() => {
      expect(titles()).toEqual(["Hits", "Kind of Blue", "Zen"]);
    });
    await app.user.keyboard("{Escape}");
    await app.user.click(button(app, /^Retirer le filtre/));
    expect(titles()).toHaveLength(4);
  });
});

describe("the menu of the wall", () => {
  it("opens the pages over the wall, which stays", async () => {
    const { app } = await opened();
    await app.user.click(button(app, "Ouvrir le menu"));
    const menu = app.within(app.screen.getByRole("dialog", { name: "Menu" }));
    const pages = app
      .within(menu.getByRole("navigation", { name: "Pages" }))
      .getAllByRole("button");
    expect(pages[0].textContent).toBe("Mur de pochettes");
    expect(pages[0].getAttribute("aria-current")).toBe("page");
    // The libraries' and the playlists' are opened from the médiathèque beside them.
    expect(pages.slice(1).map((b) => b.textContent.replace(/[\d\s]+$/, ""))).toEqual([
      "Accueil",
      "Musique",
      "Favoris",
      "Santé",
      "Doublons",
      "Statistiques",
      "Réglages",
    ]);
    expect(pages[1].getAttribute("aria-current")).toBeNull();
    await app.user.click(menu.getByRole("button", { name: "Réglages" }));
    // The button says where one is; the keyboard is on the page's title (KAN-191).
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(button(app, "Réglages : ouvrir le menu")).toBeTruthy();
    expect(document.activeElement).toBe(
      app.within(panel(app, "Réglages")).getByRole("heading", { level: 1 }),
    );
    expect(app.within(panel(app, "Réglages")).getByRole("main")).toBeTruthy();
    expect(aside()).toBe(true);
    // The search is the music's: on another page, the button that goes there.
    expect(app.screen.getAllByRole("searchbox")).toEqual([
      app.screen.getByRole("searchbox", { name: "Rechercher un réglage" }),
    ]);
    await app.user.click(button(app, /Rechercher dans la musique/));
    expect(document.querySelector(".wall-panel")).toBeNull();
    expect(document.activeElement).toBe(search(app));

    await choose(app, "Statistiques");
    expect(panel(app, "Statistiques")).toBeTruthy();
    await choose(app, "Mur de pochettes");
    expect(document.querySelector(".wall-panel")).toBeNull();
    expect(aside()).toBe(false);
  });

  it("has the music's own page, its tracks and its tabs, for the library shown", async () => {
    const { app } = await opened();
    await choose(app, /^Musique45|^MusiqueBibliothèque|^Musique Bibliothèque/);
    expect(titles()).toEqual(["Gold", "Hits", "Kind of Blue"]);
    await choose(app, "Musique");
    const page = app.within(panel(app, "Musique"));
    expect(page.getByRole("heading", { level: 1 }).textContent).toBe("Musique");
    expect(await page.findByRole("grid", { name: "Musique" })).toBeTruthy();
    // Its own search, in the same place; the wall's is put away.
    await app.user.type(search(app), "waterloo");
    await app.waitFor(() => {
      expect(page.getAllByRole("row")).toHaveLength(2);
    });
    expect(titles()).toHaveLength(3);
    // « Musique » chosen again: the same list (KAN-167).
    await choose(app, "Musique");
    expect(search(app).value).toBe("waterloo");
    expect(page.getByRole("heading", { level: 1 }).textContent).toBe("Musique");
    // « / » goes to a title of one list at a time.
    await app.user.click(page.getByRole("tab", { name: "Albums" }));
    await app.user.keyboard("/");
    expect(app.screen.getAllByRole("textbox", { name: "Aller à l'album" })).toHaveLength(1);
    await app.user.keyboard("{Escape}");
    await app.user.click(button(app, "Revenir au mur"));
    expect(titles()).toEqual(["Gold", "Hits", "Kind of Blue"]);
    expect(search(app).value).toBe("");
  });

  it("goes back and forth between what was open", async () => {
    const { app } = await opened();
    await openAlbum(app, "Gold");
    await choose(app, "Santé");
    await app.user.click(button(app, "Page précédente"));
    expect(app.within(panel(app, "Album")).getByRole("heading", { name: "Gold" })).toBeTruthy();
    await app.user.click(button(app, "Page suivante"));
    expect(panel(app, "Santé")).toBeTruthy();
    await app.user.keyboard("{Alt>}{ArrowLeft}{/Alt}{Alt>}{ArrowLeft}{/Alt}");
    expect(document.querySelector(".wall-panel")).toBeNull();
    expect(titles()).toHaveLength(4);
  });

  it("shows a playlist over the wall", async () => {
    const { app } = await opened();
    await choose(app, /^Apéro jazz/);
    const page = app.within(panel(app, "Listes"));
    expect(page.getByRole("heading", { name: "Apéro jazz" })).toBeTruthy();
  });

  it("sets the order and the size of the covers, the « Albums » tab's too", async () => {
    const { app, calls } = await opened();
    await app.user.click(button(app, "Ouvrir le menu"));
    const view = app.within(app.screen.getByRole("group", { name: "Affichage du mur" }));
    await app.user.selectOptions(view.getByLabelText(/^Trier par/), "title");
    await app.user.click(view.getByRole("button", { name: "Ordre décroissant" }));
    expect(titles()).toEqual(["Zen", "Kind of Blue", "Hits", "Gold"]);
    const tile = () => tiles()[0].style.width;
    const before = tile();
    app.fireEvent.change(view.getByLabelText(/^Taille des pochettes/), {
      target: { value: "320" },
    });
    expect(parseFloat(tile())).toBeGreaterThan(parseFloat(before));
    await app.waitFor(() => {
      const kept = calls.filter((c) => c.cmd === "album_view_set").pop();
      expect((kept?.args as { view: AlbumView } | undefined)?.view).toEqual({
        sort: { column: "title", descending: true },
        size: 320,
      });
    });
    await app.user.keyboard("{Escape}");
    await choose(app, "Musique");
    const page = app.within(panel(app, "Musique"));
    await app.user.click(page.getByRole("tab", { name: "Albums" }));
    expect(page.getByLabelText<HTMLInputElement>(/^Taille des pochettes/).value).toBe("320");
    await app.user.click(page.getByRole("button", { name: "Ordre décroissant" }));
    expect(titles()).toEqual(["Gold", "Hits", "Kind of Blue", "Zen"]);
  });
});

describe("Escape over the wall", () => {
  it("leaves what is open in the page first: an artist, a window", async () => {
    const { app } = await opened();
    await choose(app, "Musique");
    const page = app.within(panel(app, "Musique"));
    await app.user.click(page.getByRole("tab", { name: "Artistes" }));
    await app.user.click(await page.findByRole("option", { name: /^Abba/ }));
    expect(page.getByRole("heading", { name: "Abba" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(page.queryByRole("heading", { name: "Abba" })).toBeNull();
    // Another key is not for it.
    await app.user.keyboard("{Shift}{Escape}");
    expect(document.querySelector(".wall-panel")).toBeNull();
  });

  it("is not for the wall while a window is open over it", async () => {
    const { app } = await opened();
    await choose(app, "Musique");
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    document.body.append(modal);
    await app.user.keyboard("{Escape}");
    expect(panel(app, "Musique")).toBeTruthy();
    modal.remove();
    await app.user.keyboard("{Escape}");
    expect(document.querySelector(".wall-panel")).toBeNull();
  });
});

describe("a wall with nothing on it", () => {
  it("asks for a first folder", async () => {
    const { calls } = backend({ scenario: "empty" });
    const app = await renderApp();
    expect(await app.screen.findByRole("button", { name: "Ajouter un dossier…" })).toBeTruthy();
    expect(app.screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(app.screen.queryByRole("searchbox")).toBeNull();
    // A page opens over it too, and closes with no tile to go back to.
    await choose(app, "Réglages");
    await app.user.click(button(app, "Revenir au mur"));
    expect(document.querySelector(".wall-panel")).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Ajouter un dossier…" }));
    expect(calls.some((c) => c.cmd === "library_add")).toBe(true);
  });

  it("says why the tracks cannot be read", async () => {
    backend({
      overrides: {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        tracks_list: () => Promise.reject({ code: "database", message: "base illisible" }),
      },
    });
    const app = await renderApp();
    expect((await app.screen.findByRole("alert")).textContent).toMatch(
      /^Impossible de lire les morceaux/,
    );
    expect(wall().textContent).toBe("Toute la musique");
  });

  it("waits for the tracks, then says a library has none yet", async () => {
    let answer: (rows: TrackRow[]) => void = () => undefined;
    backend({
      overrides: { tracks_list: () => new Promise((resolve) => (answer = resolve)) },
    });
    const app = await renderApp();
    expect(await app.screen.findByText("Chargement…")).toBeTruthy();
    await app.waitFor(() => {
      expect(button(app, "Ouvrir le menu")).toBeTruthy();
    });
    await app.act(async () => {
      answer([]);
      await Promise.resolve();
    });
    expect(
      await app.screen.findByRole("heading", { level: 1, name: "Aucun morceau pour l'instant" }),
    ).toBeTruthy();
  });

  it("closes an album that is no longer there", async () => {
    let tracks = SAMPLE();
    const { app } = await opened({ overrides: { tracks_list: () => tracks } });
    await openAlbum(app, "Gold");
    tracks = tracks.slice(2);
    await app.act(() => emit("libraries-changed"));
    await app.waitFor(() => {
      expect(document.querySelector(".wall-panel")).toBeNull();
    });
    expect(aside()).toBe(false);
  });
});

describe("the background behind the wall", () => {
  it("is the covers alone: no neon, no picture, and Apparence says so", async () => {
    const { app, calls } = await opened({
      appearance: {
        palette: "shibuya",
        coverBackground: true,
        mica: true,
        neon: { ...DEFAULT_APPEARANCE.neon, enabled: true },
      },
    });
    const root = document.documentElement;
    expect(root.hasAttribute("data-backdrop")).toBe(false);
    expect(root.hasAttribute("data-mica")).toBe(false);
    expect(document.querySelector(".neon, .backdrop")).toBeNull();
    const mica = calls.filter((c) => c.cmd === "window_mica");
    expect(mica.map((c) => (c.args as { on: boolean }).on)).not.toContain(true);
    await choose(app, "Réglages");
    await app.user.click(app.screen.getByRole("button", { name: "Disposition" }));
    expect(app.screen.getByText(/^Les pochettes tiennent lieu de fond/)).toBeTruthy();
    // Another layout has them back.
    await app.user.click(app.screen.getByRole("radio", { name: /^Médiathèque/ }));
    await app.waitFor(() => {
      expect(root.hasAttribute("data-backdrop")).toBe(true);
    });
    expect(app.screen.queryByText(/^Les pochettes tiennent lieu de fond/)).toBeNull();
    expect(document.querySelector(".wall")).toBeNull();
  });
});
