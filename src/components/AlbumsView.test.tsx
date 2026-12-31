// @vitest-environment jsdom
// The albums as a user sees them: the « Albums » tab of the music page, its
// grid and an album's page, with tracks made by hand so that each test
// knows what it groups.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { AlbumView } from "../lib/albums";
import type { TrackRow } from "../lib/tracks";
import { chooseMore, entriesOf, labelsOf, openMore, openSubMenu } from "../dev/testMenus";
import { backTo, trailOf } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
/** A track of library `library` (1 Musique, 2 OneDrive, 3 offline), in its album's folder. */
function row(fields: {
  title: string;
  album?: string | null;
  artist?: string | null;
  albumArtist?: string | null;
  track?: number | null;
  disc?: number | null;
  year?: number | null;
  library?: number;
  status?: number;
  cover?: boolean;
  folder?: string;
  added?: number | null;
  bitrate?: number | null;
}): TrackRow {
  const id = nextId++;
  const album = fields.album === undefined ? "Kind of Blue" : fields.album;
  const folder = fields.folder ?? album ?? "Divers";
  return [
    id,
    fields.library ?? 1,
    fields.status ?? 0,
    fields.status ? 1_700_000_000_000 : null,
    `D:\\Musique\\${folder}\\${fields.title}.flac`,
    fields.title,
    fields.artist === undefined ? "Miles Davis" : fields.artist,
    fields.albumArtist ?? null,
    album,
    fields.track ?? null,
    fields.disc ?? null,
    fields.year === undefined ? 1959 : fields.year,
    "Jazz",
    "FLAC",
    300_000,
    fields.bitrate === undefined ? 900 : fields.bitrate,
    30_000_000,
    fields.added ?? null,
    1_700_000_000_000,
    fields.cover ?? false,
    false,
    false,
    0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    0,
    null,
    0,
  ];
}

const SAMPLE = (): TrackRow[] => {
  // The same ids each time: the tests name them.
  nextId = 1;
  return [
    // Two discs, the second track of the first missing, the cover on its third.
    row({ title: "So What", track: 1, disc: 1 }),
    row({ title: "All Blues", track: 3, disc: 1, cover: true }),
    row({ title: "Flamenco Sketches", track: 1, disc: 2 }),
    row({
      title: "Come Together",
      album: "Abbey Road",
      artist: "The Beatles",
      track: 1,
      year: 1969,
    }),
    row({ title: "Something", album: "Abbey Road", artist: "The Beatles", track: 2, year: 1969 }),
    row({ title: "Octopus", album: "Abbey Road", artist: "The Beatles", track: 3, year: 1970 }),
    row({ title: "Osez", album: "Zoo", artist: "Bashung", library: 2, year: null, added: 9 }),
    // The same album twice.
    row({ title: "Waterloo", album: "Gold", artist: "Abba", track: 1, year: 1992 }),
    row({
      title: "Waterloo",
      album: "Gold",
      artist: "Abba",
      track: 1,
      year: 1992,
      folder: "Copie",
    }),
    // A compilation without album artist.
    row({ title: "Un", album: "Hits", artist: "A", track: 1, year: 2000 }),
    row({ title: "Deux", album: "Hits", artist: "B", track: 2, year: 2000 }),
    row({ title: "Cloud song", album: null, artist: "Air" }),
    row({ title: "Gone", album: "Zen", artist: "Zazie", library: 3, status: 2, year: 1995 }),
  ];
};

/** The fake Rust side; `overrides` answer some commands differently. */
function backend(
  options: { tracks?: () => TrackRow[]; overrides?: Record<string, Override> } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  const tracks = options.tracks ?? SAMPLE;
  // Covers: bytes for the tracks with one, none for the others.
  const rows = tracks();
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list") return tracks();
      if (cmd === "track_cover") {
        const id = (args as { id: number }).id;
        const found = rows.find((r) => r[0] === id);
        return found?.[19] ? new Uint8Array([0xff, 0xd8, 0xff]) : new Uint8Array(0);
      }
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return () => Promise.reject(error);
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

/** The albums tab, once its grid is drawn. */
async function albums(app: App, name = "Albums : Toute la musique") {
  await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
  const grid = await app.screen.findByRole("listbox", { name });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("option").length).toBeGreaterThan(0);
  });
  return grid;
}

/** The names of the tiles drawn, in order. */
const tiles = (app: App) =>
  app
    .within(app.screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((o) => o.getAttribute("aria-label") ?? "");

/** The album the keyboard is on. */
function focused(app: App, grid: HTMLElement) {
  const id = grid.getAttribute("aria-activedescendant") ?? "";
  return app.screen
    .getAllByRole("option")
    .find((o) => o.id === id)
    ?.getAttribute("aria-label");
}

/** The rows of the tracks drawn in `within`: not the headers nor the notes. */
const rowsOf = (app: App, within: HTMLElement) =>
  app
    .within(within)
    .getAllByRole("row")
    .filter((r) => r.dataset.index !== undefined);

/** What each of them says, its heart aside. */
const pistes = (app: App, within: HTMLElement) =>
  rowsOf(app, within).map((r) => r.textContent.replace("♥", ""));

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Albums", () => {
  it("shows a tile per album, by artist with the articles aside", async () => {
    backend();
    const app = await renderApp();
    await albums(app);
    expect(tiles(app)).toEqual([
      "Gold, Abba, 1992 · 1 piste",
      "Gold, Abba, 1992 · 1 piste",
      "Sans album, Air, 1 piste",
      "Hits, Artistes divers, 2000 · 2 pistes",
      "Zoo, Bashung, 1 piste",
      "Abbey Road, The Beatles, 1969 · 3 pistes",
      "Kind of Blue, Miles Davis, 1959 · 2 disques · 3 pistes",
      "Zen, Zazie, 1995 · 1 piste",
    ]);
    expect(app.screen.getByText("8 albums")).toBeTruthy();
    // The two copies, told apart by their folder.
    expect(app.screen.getByText("(Copie)")).toBeTruthy();
    expect(app.screen.getByText("(Gold)")).toBeTruthy();
    // An album whose tracks are all gone, or offline: greyed.
    expect(app.screen.getByRole("option", { name: /^Zen/ }).className).toContain("dim");
    expect(app.screen.getByRole("option", { name: /^Zoo/ }).className).not.toContain("dim");
  });

  it("shows the cover the Rust side makes, or a tile of its own", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await albums(app);
    const blue = app.screen.getByRole("option", { name: /^Kind of Blue/ });
    await app.waitFor(() => {
      expect(blue.querySelector("img")?.getAttribute("src")).toMatch(/^blob:cover-/);
    });
    // Asked by the track whose tags hold it, small for the grid.
    const asked = calls.filter((c) => c.cmd === "track_cover").map((c) => c.args);
    expect(asked).toContainEqual({ id: 2, size: "small" });
    const zoo = app.screen.getByRole("option", { name: /^Zoo/ });
    await app.waitFor(() => {
      expect(zoo.querySelector(".placeholder:not(.loading)")).toBeTruthy();
    });
    expect(zoo.querySelector("img")).toBeNull();
  });

  it("sorts by title, year or date added, both ways, and keeps the choice", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await albums(app);
    const sort = app.screen.getByRole("combobox");
    await app.user.selectOptions(sort, "title");
    expect(tiles(app).map((t) => t.split(",")[0])).toEqual([
      "Abbey Road",
      "Gold",
      "Gold",
      "Hits",
      "Kind of Blue",
      "Zen",
      "Zoo",
      "Sans album",
    ]);
    await app.user.click(app.screen.getByRole("button", { name: "Ordre décroissant" }));
    expect(tiles(app)[0]).toMatch(/^Zoo/);
    expect(tiles(app)[7]).toMatch(/^Sans album/);
    await app.user.selectOptions(sort, "year");
    expect(tiles(app)[0]).toMatch(/^Hits/);
    await app.user.selectOptions(sort, "added");
    expect(tiles(app)[0]).toMatch(/^Zoo/);
    await app.waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "album_view_set",
        args: { view: { sort: { column: "added", descending: true }, size: 180 } },
      });
    });
  });

  it("opens with the sort and tile size kept", async () => {
    const kept: AlbumView = { sort: { column: "year", descending: false }, size: 240 };
    backend({ overrides: { album_view_get: () => kept } });
    const app = await renderApp();
    await albums(app);
    await app.waitFor(() => {
      expect(tiles(app)[0]).toMatch(/^Kind of Blue/);
    });
    const slider = app.screen.getByRole<HTMLInputElement>("slider", {
      name: "Taille des pochettes",
    });
    expect(slider.value).toBe("240");
    app.fireEvent.change(slider, { target: { value: "300" } });
    expect(app.screen.getByRole("option", { name: /^Kind of Blue/ }).style.width).toBe("300px");
  });

  it("moves through the grid with the keyboard; letters are the player's", async () => {
    backend();
    const app = await renderApp();
    const grid = await albums(app);
    grid.focus();
    // 900 pixels wide (jsdom): four tiles of 180 pixels a row.
    await app.user.keyboard("{ArrowRight}");
    expect(focused(app, grid)).toMatch(/^Gold/);
    await app.user.keyboard("{ArrowDown}");
    expect(focused(app, grid)).toMatch(/^Abbey Road/);
    await app.user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(focused(app, grid)).toMatch(/^Gold/);
    await app.user.keyboard("{End}");
    expect(focused(app, grid)).toMatch(/^Zen/);
    await app.user.keyboard("{Home}");
    expect(focused(app, grid)).toMatch(/^Gold/);
    await app.user.keyboard("{PageDown}");
    expect(focused(app, grid)).toMatch(/^Zen/);
    await app.user.keyboard("{PageUp}");
    expect(focused(app, grid)).toMatch(/^Gold/);
    // No jump to a title typed: letters drive the player (KAN-75).
    await app.user.keyboard("zo");
    expect(focused(app, grid)).toMatch(/^Gold/);
    await app.user.keyboard("{Control>}a{/Control}");
    expect(focused(app, grid)).toMatch(/^Gold/);
  });

  it("opens an album: its discs, its tracks, the ones missing", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Kind of Blue"));
    const page = app.screen.getByRole("article", { name: "Kind of Blue" });
    const inPage = app.within(page);
    expect(inPage.getByText("Miles Davis")).toBeTruthy();
    expect(
      inPage.getByText("1959 · 2 disques · 3 pistes · 15:00 · 85,8 Mo · FLAC · 900 kb/s"),
    ).toBeTruthy();
    expect(inPage.getByText("Dossier : D:\\Musique\\Kind of Blue")).toBeTruthy();
    const first = inPage.getByRole("rowgroup", { name: "Disque 1" });
    expect(app.within(first).getByText("Il manque la piste 2.")).toBeTruthy();
    expect(pistes(app, first)).toEqual(["1So What5:00", "3All Blues5:00"]);
    const second = inPage.getByRole("rowgroup", { name: "Disque 2" });
    expect(app.within(second).getByRole("heading", { name: "Disque 2" })).toBeTruthy();
    expect(pistes(app, second)).toHaveLength(1);
    // The big cover.
    await app.waitFor(() => {
      expect(calls.map((c) => c.args)).toContainEqual({ id: 2, size: "large" });
    });
    // It has the page: its name takes the focus, a trail has the title's and the tabs' place.
    const name = inPage.getByRole("heading", { level: 1, name: "Kind of Blue" });
    expect(document.activeElement).toBe(name);
    expect(app.screen.getAllByRole("heading", { level: 1 })).toEqual([name]);
    expect(app.screen.queryByRole("tab")).toBeNull();
    expect(app.screen.queryByRole("tabpanel")).toBeNull();
    expect(app.screen.getAllByRole("button", { name: /^Lire( «|$)/ })).toHaveLength(1);
    expect(trailOf(app)).toEqual(["Toute la musique", "Albums", "Kind of Blue"]);
  });

  it("draws a long album's tracks five hundred at a time (KAN-86)", async () => {
    backend({
      tracks: () => {
        nextId = 1;
        return Array.from({ length: 520 }, (_, i) =>
          row({ title: `Piste ${String(i + 1)}`, album: "Long", track: i + 1 }),
        );
      },
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Long"));
    const long = app.screen.getByRole("article", { name: "Long" });
    const page = app.within(long);
    expect(pistes(app, long)).toHaveLength(500);
    await app.user.click(page.getByRole("button", { name: "Afficher 20 de plus (20 restants)" }));
    expect(pistes(app, long)).toHaveLength(520);
    expect(page.queryByRole("button", { name: /de plus/ })).toBeNull();
  });

  it("goes back to the grid by the trail or Escape, on the album left", async () => {
    backend();
    const app = await renderApp();
    const grid = await albums(app);
    grid.focus();
    await app.user.keyboard("{End}{ArrowLeft}{Enter}");
    expect(app.screen.getByRole("article", { name: "Kind of Blue" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    const back = await app.screen.findByRole("listbox");
    expect(document.activeElement).toBe(back);
    expect(focused(app, back)).toMatch(/^Kind of Blue/);

    await app.user.click(app.screen.getByText("Zoo"));
    await backTo(app, "Albums");
    expect(focused(app, await app.screen.findByRole("listbox"))).toMatch(/^Zoo/);

    // Its first step: the music's tracks.
    await app.user.click(app.screen.getByText("Zoo"));
    await backTo(app, "Toute la musique");
    expect(app.screen.getByRole("tab", { name: "Morceaux", selected: true })).toBeTruthy();
    expect(app.screen.getByRole("heading", { level: 1, name: "Toute la musique" })).toBeTruthy();
  });

  it("shows each track's artist on a compilation, and when the years differ", async () => {
    backend();
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Hits"));
    const page = app.screen.getByRole("article", { name: "Hits" });
    expect(pistes(app, page)).toEqual(["1UnA5:00", "2DeuxB5:00"]);
    await app.user.keyboard("{Escape}");
    await app.user.click(await app.screen.findByText("Abbey Road"));
    expect(app.screen.getByText("L'année n'est pas la même sur toutes les pistes.")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    await app.user.click(await app.screen.findByText("Zen"));
    const zen = app.screen.getByRole("article", { name: "Zen" });
    expect(app.within(zen).getByText("introuvable")).toBeTruthy();
    expect(rowsOf(app, zen)[0].className).toBe("track-row dim");
  });

  it("shows « Sans album » and its folders", async () => {
    backend({
      tracks: () => [
        row({ title: "Un", album: null, artist: "Air", folder: "A" }),
        row({ title: "Deux", album: null, artist: "Air", folder: "B" }),
      ],
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Sans album"));
    const page = app.screen.getByRole("article", { name: "Sans album" });
    expect(app.within(page).getByText("Dossiers : D:\\Musique\\A ; D:\\Musique\\B")).toBeTruthy();
    expect(app.within(page).queryByText(/Il manque/)).toBeNull();
  });

  it("lists the pistes missing in a sentence", async () => {
    backend({
      tracks: () => [row({ title: "Un", track: 1 }), row({ title: "Quatre", track: 4 })],
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Kind of Blue"));
    expect(app.screen.getByText("Il manque les pistes 2 et 3.")).toBeTruthy();
  });

  it("shows an album in the Explorer, and says why when it cannot", async () => {
    let refused = false;
    const { calls } = backend({
      overrides: {
        track_reveal: (args) =>
          refused
            ? refuse({ code: "track_not_found" })()
            : (calls.push({ cmd: "seen", args }), null),
      },
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Kind of Blue"));
    await chooseMore(app, "Afficher dans l'Explorateur");
    expect(calls).toContainEqual({ cmd: "track_reveal", args: { id: 1 } });
    refused = true;
    await chooseMore(app, "Afficher dans l'Explorateur");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Ce morceau n'est plus dans Kanade.",
    );
  });

  it("leaves an album's page when the album is no longer there", async () => {
    let list = SAMPLE();
    backend({ tracks: () => list });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Zoo"));
    expect(app.screen.getByRole("article", { name: "Zoo" })).toBeTruthy();
    list = list.filter((r) => r[8] !== "Zoo");
    await app.act(() => emit("libraries-changed"));
    expect(await app.screen.findByRole("listbox")).toBeTruthy();
    expect(app.screen.queryByText("Zoo")).toBeNull();
  });

  it("shows the albums of the library chosen", async () => {
    backend();
    const app = await renderApp();
    await albums(app);
    const side = app.screen.getByRole("navigation", { name: "Bibliothèques suivies" });
    await app.user.click(app.within(side).getByRole("button", { name: /^OneDrive/ }));
    const grid = await app.screen.findByRole("listbox", { name: "Albums : OneDrive" });
    expect(app.within(grid).getAllByRole("option")).toHaveLength(1);
    // The tab stays on the albums.
    expect(app.screen.getByRole("tab", { name: "Albums" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("goes from tab to tab with the arrows", async () => {
    backend();
    const app = await renderApp();
    const tracksTab = await app.screen.findByRole("tab", { name: "Morceaux" });
    tracksTab.focus();
    await app.user.keyboard("{ArrowRight}");
    const albumsTab = app.screen.getByRole("tab", { name: "Albums" });
    expect(document.activeElement).toBe(albumsTab);
    expect(albumsTab.getAttribute("aria-selected")).toBe("true");
    expect(await app.screen.findByRole("listbox")).toBeTruthy();
    await app.user.keyboard("{ArrowRight}");
    const artistsTab = app.screen.getByRole("tab", { name: "Artistes" });
    expect(document.activeElement).toBe(artistsTab);
    await app.user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(app.screen.getByRole("tab", { name: "Genres" }));
    await app.user.keyboard("{ArrowRight}");
    const foldersTab = app.screen.getByRole("tab", { name: "Dossiers" });
    expect(document.activeElement).toBe(foldersTab);
    // Past the last tab, back to the first, and the other way.
    await app.user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tracksTab);
    await app.user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(foldersTab);
    await app.user.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{Enter}");
    expect(albumsTab.getAttribute("aria-selected")).toBe("true");
  });
});

describe("Albums, at scale", () => {
  it("follows the grid's size and scrolls to the album focused", async () => {
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    nextId = 1;
    const many = Array.from({ length: 60 }, (_, i) =>
      row({ title: "Un", album: `Album ${String(i).padStart(2, "0")}`, artist: "A", track: 1 }),
    );
    backend({ tracks: () => many });
    const app = await renderApp();
    const grid = await albums(app);
    // Two tiles of 180 pixels a row, 260 pixels a row with their text.
    Object.defineProperty(grid, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(grid, "clientHeight", { value: 300, configurable: true });
    app.act(() => {
      for (const observe of observers) observe();
    });
    grid.focus();
    await app.user.keyboard("{ArrowDown}");
    expect(focused(app, grid)).toMatch(/^Album 02/);
    await app.user.keyboard("{End}");
    expect(grid.scrollTop).toBe(30 * 260 - 300);
    await app.user.keyboard("{Home}");
    expect(grid.scrollTop).toBe(0);
    // Only the rows near the screen are drawn.
    app.fireEvent.scroll(grid, { target: { scrollTop: 260 * 20 } });
    const drawn = app.within(grid).getAllByRole("option");
    expect(drawn.length).toBeLessThan(20);
    expect(drawn[0].getAttribute("aria-label")).toMatch(/^Album 3/);
    // The first album, focused, is not drawn: no reader is pointed at it (KAN-89).
    expect(grid.hasAttribute("aria-activedescendant")).toBe(false);

    // A size of nothing (a hidden window): the small screen's.
    app.fireEvent.scroll(grid, { target: { scrollTop: 0 } });
    Object.defineProperty(grid, "clientWidth", { value: 0, configurable: true });
    Object.defineProperty(grid, "clientHeight", { value: 0, configurable: true });
    app.act(() => {
      for (const observe of observers) observe();
    });
    expect(app.within(grid).getAllByRole("option")[1].style.left).toBe("196px");
  });

  it("keeps its page for keys other than Escape, and an Escape already used", async () => {
    nextId = 1;
    backend({
      tracks: () => [
        row({ title: "Un", album: "Hits", artist: "A", track: 1 }),
        row({ title: "Deux", album: "Hits", artist: "B", track: 2 }),
        row({ title: "Trois", album: "Hits", artist: null, track: 3 }),
      ],
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Hits"));
    const page = app.screen.getByRole("article", { name: "Hits" });
    // A track without artist on a compilation: an empty cell.
    expect(pistes(app, page)).toEqual(["1UnA5:00", "2DeuxB5:00", "3Trois5:00"]);
    await app.user.keyboard("a");
    const used = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    used.preventDefault();
    document.dispatchEvent(used);
    expect(app.screen.getByRole("article", { name: "Hits" })).toBeTruthy();
  });
});

describe("Albums, odd cases", () => {
  it("lists a track's artist when it is not the album's, and an unknown bitrate", async () => {
    nextId = 1;
    backend({
      tracks: () => [
        row({
          title: "Un",
          album: "Half",
          artist: null,
          albumArtist: "Band",
          track: 1,
          bitrate: null,
        }),
        row({
          title: "Deux",
          album: "Half",
          artist: "Guest",
          albumArtist: "Band",
          track: 2,
          bitrate: null,
        }),
      ],
    });
    const app = await renderApp();
    const grid = await albums(app);
    // A click between the tiles opens nothing.
    await app.user.click(grid);
    expect(app.screen.queryByRole("article")).toBeNull();
    await app.user.click(app.screen.getByText("Half"));
    const page = app.screen.getByRole("article", { name: "Half" });
    expect(app.within(page).getByText(/ · 10:00 · 57,2 Mo · FLAC$/)).toBeTruthy();
    expect(pistes(app, page)).toEqual(["1Un5:00", "2DeuxGuest5:00"]);
  });
});

describe("The folders of an album (KAN-170)", () => {
  it("are on one line: the first three named, the others under the mouse", async () => {
    const folder = (n: number) => `D:\\Musique\\Vrac ${String(n)}`;
    backend({
      tracks: () =>
        [1, 2, 3, 4, 5, 6].map((n) =>
          row({
            title: `Seul ${String(n)}`,
            album: null,
            artist: "Un",
            folder: `Vrac ${String(n)}`,
          }),
        ),
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Sans album"));
    const line = app.screen.getByText(/^Dossiers :/);
    expect(line.textContent).toBe(
      `Dossiers : ${folder(1)} ; ${folder(2)} ; ${folder(3)} ; et 3 autres`,
    );
    expect(line.title.split("\n")).toEqual([1, 2, 3, 4, 5, 6].map(folder));
  });
});

describe("An album played and filed from the grid (KAN-174)", () => {
  async function opened(overrides: Record<string, Override> = {}) {
    const { calls } = backend({ overrides });
    const app = await renderApp();
    const grid = await albums(app);
    const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
    return { app, grid, sent };
  }
  const menu = (app: App) => app.within(app.screen.getByRole("menu"));
  const entries = (app: App) => labelsOf(menu(app).getAllByRole("menuitem"));

  it("plays an album from its tile, and stays on the grid", async () => {
    const { app, grid, sent } = await opened();
    await app.user.click(app.within(grid).getByTitle("Lire « Kind of Blue »"));
    expect(sent("audio_add")).toEqual([
      expect.objectContaining({
        ids: [1, 2, 3],
        mode: "play",
        origin: { kind: "album", title: "Kind of Blue", artist: "Miles Davis" },
      }),
    ]);
    expect(app.screen.getByRole("listbox")).toBe(grid);
    expect(focused(app, grid)).toMatch(/^Kind of Blue/);
    // Nothing of the one whose disk is away can play.
    expect(app.within(grid).queryByTitle(/« Zen »/)).toBeNull();
  });

  it("opens the album's menu: right click, the menu key, or Shift+F10", async () => {
    const { app, grid, sent } = await opened();
    // Beside the tiles: nothing.
    app.fireEvent.contextMenu(grid);
    expect(app.screen.queryByRole("menu")).toBeNull();
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.within(grid).getByText("Kind of Blue"),
    });
    expect(app.screen.getByRole("menu", { name: "Actions sur « Kind of Blue »" })).toBeTruthy();
    expect(entries(app)).toEqual([
      "Lire",
      "Lire ensuite",
      "Ajouter à la file d'attente",
      "Ajouter à une liste…",
      "Aller à l'artiste",
    ]);
    // Its tile stays marked; the browser's own menu does not come over it.
    expect(grid.classList.contains("asked")).toBe(true);
    expect(app.fireEvent.contextMenu(app.screen.getByRole("menu"))).toBe(false);
    await app.user.click(menu(app).getByRole("menuitem", { name: "Lire ensuite" }));
    expect(sent("audio_add")).toEqual([expect.objectContaining({ ids: [1, 2, 3], mode: "next" })]);
    expect(document.activeElement).toBe(grid);
    expect(grid.classList.contains("asked")).toBe(false);

    for (const keys of ["{ContextMenu}", "{Shift>}{F10}{/Shift}"]) {
      await app.user.keyboard(keys);
      expect(app.screen.getByRole("menu", { name: "Actions sur « Kind of Blue »" })).toBeTruthy();
      await app.user.keyboard("{Escape}");
      expect(app.screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(grid);
    }
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(sent("audio_add")[1]).toMatchObject({ ids: [1, 2, 3], mode: "play" });
    // Another key is not the grid's.
    await app.user.keyboard("m");
    expect(app.screen.getByRole("listbox")).toBe(grid);
  });

  it("offers another player's queue from the grid", async () => {
    const vlc = { id: "vlc", name: "VLC", path: "C:\\VLC\\vlc.exe", enqueue: true };
    const { app, grid } = await opened({
      players_list: () => ({
        chosen: { kind: "program", player: vlc, available: true },
        detected: [vlc],
      }),
    });
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.within(grid).getByText("Abbey Road"),
    });
    expect(
      await menu(app).findByRole("menuitem", { name: "Ajouter à la file de VLC" }),
    ).toBeTruthy();
  });

  it("adds an album to a playlist, and to the queue, from the grid", async () => {
    const { app, grid, sent } = await opened();
    const ask = () =>
      app.user.pointer({ keys: "[MouseRight]", target: app.within(grid).getByText("Abbey Road") });
    await ask();
    await app.user.click(menu(app).getByRole("menuitem", { name: "Ajouter à une liste…" }));
    // The keyboard is on the lists offered.
    expect(document.activeElement?.textContent).toBe("Nouvelle liste…");
    await app.user.click(await menu(app).findByRole("menuitem", { name: /^Dîner/ }));
    await app.waitFor(() => {
      expect(app.screen.queryByRole("menu")).toBeNull();
    });
    expect(sent("playlists_edit")).toEqual([
      { edit: expect.objectContaining({ kind: "add", tracks: [4, 5, 6] }) as unknown },
    ]);
    expect(document.activeElement).toBe(grid);
    await ask();
    await app.user.click(menu(app).getByRole("menuitem", { name: "Ajouter à la file d'attente" }));
    expect(sent("audio_add")).toEqual([expect.objectContaining({ ids: [4, 5, 6], mode: "last" })]);
  });

  it("goes to each artist of an album of several", async () => {
    nextId = 1;
    const tracks = [
      row({ title: "Un", album: "Duo", artist: "Guest", albumArtist: "Ella; Louis" }),
      row({ title: "Deux", album: "Solo", artist: "Louis" }),
    ];
    backend({ tracks: () => tracks });
    const app = await renderApp();
    const grid = await albums(app);
    await app.user.pointer({ keys: "[MouseRight]", target: app.within(grid).getByText("Duo") });
    expect(entries(app).slice(-2)).toEqual(["Aller à « Ella »", "Aller à « Louis »"]);
    await app.user.click(menu(app).getByRole("menuitem", { name: "Aller à « Louis »" }));
    expect(app.screen.getByRole("article", { name: "Louis" })).toBeTruthy();
  });

  it("offers another player only what it can do", async () => {
    const vlc = { id: "vlc", name: "VLC", path: "C:\\VLC\\vlc.exe", enqueue: false };
    const { app, grid, sent } = await opened({
      players_list: () => ({
        chosen: { kind: "program", player: vlc, available: true },
        detected: [vlc],
      }),
    });
    await app.user.pointer({ keys: "[MouseRight]", target: app.within(grid).getByText("Zoo") });
    await app.waitFor(() => {
      expect(entries(app)).toEqual(["Lire avec VLC", "Ajouter à une liste…", "Aller à l'artiste"]);
    });
    await app.user.click(menu(app).getByRole("menuitem", { name: "Lire avec VLC" }));
    await app.user.click(app.within(grid).getByTitle("Lire « Abbey Road »"));
    expect(sent("tracks_play")).toEqual([
      { ids: [7], enqueue: false, allowOnline: false },
      { ids: [4, 5, 6], enqueue: false, allowOnline: false },
    ]);
  });
});

describe("An album's tracks (KAN-166)", () => {
  /** jsdom does not scroll: the rows brought on screen. */
  let brought: string[] = [];

  beforeEach(() => {
    brought = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      brought.push(this.id);
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  /** Kind of Blue open: tracks 1 and 2 on its first disc, 3 on the second. */
  async function open(name = "Kind of Blue", overrides: Record<string, Override> = {}) {
    const { calls } = backend({ overrides });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText(name));
    const page = app.screen.getByRole("article", { name });
    const grid = app.within(page).getByRole("grid", { name: `Pistes de « ${name} »` });
    const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
    const selected = () =>
      rowsOf(app, grid)
        .filter((r) => r.getAttribute("aria-selected") === "true")
        .map((r) => r.id);
    return { app, page, grid, sent, selected };
  }

  it("plays the album from the track double-clicked", async () => {
    const { app, grid, sent, selected } = await open();
    await app.user.dblClick(app.within(grid).getByText("All Blues"));
    expect(sent("audio_add")).toEqual([
      expect.objectContaining({
        ids: [1, 2, 3],
        start: 1,
        mode: "play",
        origin: { kind: "album", title: "Kind of Blue", artist: "Miles Davis" },
      }),
    ]);
    expect(selected()).toEqual(["track-2"]);
  });

  it("goes from track to track with the keyboard, over the discs, and plays", async () => {
    const { app, grid, sent, selected } = await open();
    grid.focus();
    expect(grid.getAttribute("aria-activedescendant")).toBeNull();
    await app.user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(grid.getAttribute("aria-activedescendant")).toBe("track-3");
    expect(brought).toEqual(["track-1", "track-2", "track-3"]);
    await app.user.keyboard("{Enter}");
    expect(sent("audio_add")).toEqual([expect.objectContaining({ ids: [1, 2, 3], start: 2 })]);
    await app.user.keyboard("{Home}{Shift>}{ArrowDown}{/Shift}");
    expect(selected()).toEqual(["track-1", "track-2"]);
    await app.user.keyboard("{Enter}");
    expect(sent("audio_add")[1]).toMatchObject({ ids: [1, 2], start: null });
    // Rated as in the list.
    await app.user.keyboard("{End}4");
    expect(sent("tracks_mark")).toEqual([{ ids: [3], rating: 4, favorite: null }]);
  });

  it("goes a page at a time, as many rows as the window shows", async () => {
    backend({
      tracks: () => {
        nextId = 1;
        return Array.from({ length: 520 }, (_, i) =>
          row({ title: `Piste ${String(i + 1)}`, album: "Long", track: i + 1 }),
        );
      },
    });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Long"));
    const page = app.screen.getByRole("article", { name: "Long" });
    const grid = app.within(page).getByRole("grid");
    grid.focus();
    // Nothing scrolls yet: ten at a time.
    await app.user.keyboard("{Home}{PageDown}");
    expect(grid.getAttribute("aria-activedescendant")).toBe("track-11");
    page.style.overflowY = "auto";
    vi.spyOn(page, "scrollHeight", "get").mockReturnValue(9_000);
    const tall = parseInt(grid.style.getPropertyValue("--track-row-height"));
    vi.spyOn(page, "clientHeight", "get").mockReturnValue(tall * 21);
    await app.user.keyboard("{PageDown}");
    expect(grid.getAttribute("aria-activedescendant")).toBe("track-31");
    await app.user.keyboard("{PageUp}{PageUp}");
    expect(grid.getAttribute("aria-activedescendant")).toBe("track-1");
    // To the last one drawn; played from there, the album goes on after it.
    await app.user.keyboard("{End}");
    expect(grid.getAttribute("aria-activedescendant")).toBe("track-500");
  });

  it("opens the menu of the list: right click, or the menu key", async () => {
    const { app, grid, sent } = await open();
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.within(grid).getByText("Flamenco Sketches"),
    });
    const menu = () => app.screen.getByRole("menu", { name: "Actions sur les morceaux" });
    // The folder under the library is known, so it can be left out.
    expect((await openSubMenu(app, "Fichier")).textContent).toContain(
      "Exclure le dossier « Kind of Blue »…",
    );
    await app.user.click(app.within(menu()).getByRole("menuitem", { name: "Lire ensuite" }));
    expect(sent("audio_add")).toEqual([expect.objectContaining({ ids: [3], mode: "next" })]);
    expect(document.activeElement).toBe(grid);

    await app.user.keyboard("{ContextMenu}");
    // Escape closes the menu, not the page.
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(app.screen.getByRole("article", { name: "Kind of Blue" })).toBeTruthy();
    expect(document.activeElement).toBe(grid);
  });

  it("puts a track among the favourites with its heart", async () => {
    const { app, grid, sent, selected } = await open();
    const heart = () => app.within(rowsOf(app, grid)[1]).getByRole("button", { name: "Favori" });
    await app.user.click(heart());
    expect(sent("tracks_mark")).toEqual([{ ids: [2], favorite: true, rating: null }]);
    expect(heart().getAttribute("aria-pressed")).toBe("true");
    expect(selected()).toEqual([]);
  });

  it("has three buttons to listen to it, and the rest in « Plus » (KAN-170)", async () => {
    const { app, page } = await open();
    const actions = app.within(page.querySelector<HTMLElement>(".group-actions") as HTMLElement);
    expect(actions.getAllByRole("button").map((b) => b.textContent || b.ariaLabel)).toEqual([
      "Lire",
      "Lancer un mix",
      "Ajouter à une liste…",
      "Plus",
    ]);
    expect(entriesOf(await openMore(app))).toEqual([
      "Lire ensuite",
      "Ajouter à la file d'attente",
      "Modifier les tags…",
      "Chercher les tags en ligne…",
      "Voir et changer la pochette…",
      "Alléger les pochettes…",
      "Envoyer vers un dossier…",
      "Envoyer vers le téléphone",
      "Analyser le volume…",
      "Afficher dans l'Explorateur",
    ]);
  });

  it("adds the whole album to what plays", async () => {
    const { app, sent } = await open();
    await chooseMore(app, "Lire ensuite");
    await chooseMore(app, "Ajouter à la file d'attente");
    expect(sent("audio_add")).toEqual([
      expect.objectContaining({ ids: [1, 2, 3], mode: "next" }),
      expect.objectContaining({ ids: [1, 2, 3], mode: "last" }),
    ]);
  });

  it("offers another player only what it can do", async () => {
    const vlc = { id: "vlc", name: "VLC", path: "C:\\VLC\\vlc.exe", enqueue: true };
    const { app, sent } = await open("Kind of Blue", {
      players_list: () => ({
        chosen: { kind: "program", player: vlc, available: true },
        detected: [vlc],
      }),
    });
    const more = app.within(await openMore(app));
    const add = await more.findByRole("menuitem", { name: "Ajouter à la file de VLC" });
    expect(more.queryByRole("menuitem", { name: "Lire ensuite" })).toBeNull();
    await app.user.click(add);
    expect(sent("tracks_play")).toEqual([{ ids: [1, 2, 3], enqueue: true, allowOnline: false }]);
    const { cleanup } = await import("@testing-library/react");
    cleanup();

    const windows = await open("Kind of Blue", {
      players_list: () => ({ chosen: { kind: "default", opensWith: null }, detected: [] }),
    });
    const theirs = windows.app.within(await openMore(windows.app));
    await windows.app.waitFor(() => {
      expect(theirs.queryByRole("menuitem", { name: /^Ajouter à la file/ })).toBeNull();
    });
  });

  it("opens the page of each of the album's artists", async () => {
    nextId = 1;
    const tracks = [
      row({ title: "Un", album: "Duo", artist: "Guest", albumArtist: "Ella feat. Joe; Louis" }),
      row({ title: "Deux", album: "Solo", artist: "Louis" }),
    ];
    backend({ tracks: () => tracks });
    const app = await renderApp();
    await albums(app);
    await app.user.click(app.screen.getByText("Duo"));
    const page = () => app.within(app.screen.getByRole("article"));
    await app.user.click(page().getByRole("button", { name: "Louis" }));
    expect(trailOf(app)).toEqual(["Toute la musique", "Artistes", "Louis"]);
    expect(page().getByRole("heading", { level: 1 }).textContent).toBe("Louis");
    // Filed under Ella, her guest aside; not under the track's own artist.
    await app.user.click(page().getByRole("button", { name: /^Duo/ }));
    await app.user.click(page().getByRole("button", { name: "Ella feat. Joe" }));
    expect(page().getByRole("heading", { level: 1 }).textContent).toBe("Ella");
  });
});
