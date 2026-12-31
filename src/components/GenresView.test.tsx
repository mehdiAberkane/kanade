// @vitest-environment jsdom
// The genres as a user sees them (KAN-111): the « Genres » tab of the music
// page, its list, a genre's page and the albums opened from it, with tracks
// made by hand so that each test knows what it groups.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { backTo, trailOf } from "../dev/testPages";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
/** A track of library `library` (1 Musique, 2 OneDrive, 3 offline), in its album's folder. */
function row(fields: {
  title: string;
  artist: string | null;
  album: string | null;
  albumArtist?: string | null;
  year?: number | null;
  track?: number;
  library?: number;
  genre?: string | null;
}): TrackRow {
  const id = nextId++;
  return [
    id,
    fields.library ?? 1,
    0,
    null,
    `D:\\Musique\\${fields.album ?? "Divers"}\\${fields.title}.flac`,
    fields.title,
    fields.artist,
    fields.albumArtist ?? null,
    fields.album,
    fields.track ?? id,
    null,
    fields.year === undefined ? 2000 : fields.year,
    fields.genre === undefined ? "Jazz" : fields.genre,
    "FLAC",
    240_000,
    900,
    25_000_000,
    null,
    1_700_000_000_000,
    false,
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
  nextId = 1;
  return [
    row({ title: "So What", artist: "Miles Davis", album: "Kind of Blue", year: 1959 }),
    row({ title: "Blue in Green", artist: "Miles Davis", album: "Kind of Blue", year: 1959 }),
    // The same genre, case, accents and spaces aside: its commoner spelling.
    row({ title: "Milestones", artist: "Miles Davis", album: "Milestones", genre: " jazz" }),
    row({ title: "Nobody", artist: "Air", album: "Moon Safari", genre: "Électro" }),
    row({ title: "Sexy Boy", artist: "Air", album: "Moon Safari", genre: "electro" }),
    row({ title: "Kelly", artist: "Air", album: "Moon Safari", genre: "Électro" }),
    // Several genres in one tag: each of them, as in the filter (KAN-59).
    row({ title: "Hey Jude", artist: "The Beatles", album: "Past Masters", genre: "Rock; Pop" }),
    row({ title: "Untitled", artist: null, album: null, genre: null }),
    row({ title: "Interlude", artist: "Air", album: "Moon Safari", genre: null }),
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
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list") return tracks();
      // No cover: the tiles of their own.
      if (cmd === "track_cover") return new Uint8Array(0);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The genres tab, once its list is drawn. */
async function genres(app: App, name = "Genres : Toute la musique") {
  await app.user.click(await app.screen.findByRole("tab", { name: "Genres" }));
  const list = await app.screen.findByRole("listbox", { name });
  await app.waitFor(() => {
    expect(app.within(list).getAllByRole("option").length).toBeGreaterThan(0);
  });
  return list;
}

/** The names of the rows drawn, in order. */
const names = (app: App) =>
  app
    .within(app.screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((o) => o.getAttribute("aria-label") ?? "");

/** The genre the keyboard is on. */
function focused(app: App, list: HTMLElement) {
  const id = list.getAttribute("aria-activedescendant") ?? "";
  return app.screen
    .getAllByRole("option")
    .find((o) => o.id === id)
    ?.getAttribute("aria-label");
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Genres", () => {
  it("lists the genres by name, one per spelling, « Sans genre » last", async () => {
    backend();
    const app = await renderApp();
    await genres(app);
    expect(names(app)).toEqual([
      "Électro, 1 album · 3 morceaux",
      "Jazz, 2 albums · 3 morceaux",
      "Pop, 1 album · 1 morceau",
      "Rock, 1 album · 1 morceau",
      "Sans genre, 1 album · 2 morceaux",
    ]);
    expect(app.screen.getByText("5 genres")).toBeTruthy();
  });

  it("opens a genre and an album from it, and goes back one step at a time", async () => {
    backend();
    const app = await renderApp();
    const list = await genres(app);
    list.focus();
    await app.user.keyboard("{ArrowDown}{Enter}");
    const page = app.screen.getByRole("article", { name: "Jazz" });
    expect(app.within(page).getByText("2 albums · 3 morceaux")).toBeTruthy();
    // Its albums by artist, then title; all its tracks.
    const albums = app.screen.getByRole("region", { name: "Albums" });
    expect(
      app
        .within(albums)
        .getAllByRole("button", { name: /^(?!Lire « )/ })
        .map((b) => b.querySelector(".album-title")?.textContent),
    ).toEqual(["Kind of Blue", "Milestones"]);
    const tracks = app.screen.getByRole("grid", { name: "Morceaux du genre Jazz" });
    expect(app.within(tracks).getAllByRole("row")).toHaveLength(4);
    await app.user.click(app.within(albums).getByText("Kind of Blue"));
    expect(app.screen.getByRole("article", { name: "Kind of Blue" })).toBeTruthy();
    expect(trailOf(app)).toEqual(["Toute la musique", "Genres", "Jazz", "Kind of Blue"]);
    await backTo(app, "Jazz");
    expect(app.screen.getByRole("article", { name: "Jazz" })).toBeTruthy();
    await app.user.click(
      app.within(app.screen.getByRole("region", { name: "Albums" })).getByText("Milestones"),
    );
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByRole("article", { name: "Jazz" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    const again = await app.screen.findByRole("listbox");
    expect(document.activeElement).toBe(again);
    expect(focused(app, again)).toMatch(/^Jazz/);
    // By the trail too.
    await app.user.keyboard("{Enter}");
    await backTo(app, "Genres");
    expect(await app.screen.findByRole("listbox")).toBeTruthy();
  });

  it("closes the track menu with Escape without leaving the genre", async () => {
    backend();
    const app = await renderApp();
    await genres(app);
    await app.user.click(app.screen.getByText("Jazz"));
    const table = app.screen.getByRole("grid", { name: "Morceaux du genre Jazz" });
    app.fireEvent.contextMenu(app.within(table).getAllByRole("row")[1]);
    expect(app.screen.getByRole("menu")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    // Another key, on the page itself: the page stays.
    await app.user.keyboard("{ArrowDown}");
    expect(app.screen.getByRole("article", { name: "Jazz" })).toBeTruthy();
  });

  it("plays a genre, and the queue says it comes from it", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await genres(app);
    await app.user.click(app.screen.getByText("Électro"));
    const page = app.screen.getByRole("article", { name: "Électro" });
    await app.user.click(app.within(page).getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(calls.some((c) => c.cmd === "audio_add")).toBe(true);
    });
    const add = calls.find((c) => c.cmd === "audio_add");
    expect(add?.args).toMatchObject({ ids: [4, 5, 6], origin: { kind: "genre", name: "Électro" } });
  });

  it("plays a genre from its row, as its page does (KAN-174)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await genres(app);
    await app.user.click(app.within(list).getByTitle("Lire « Électro »"));
    expect(app.screen.getByRole("listbox")).toBe(list);
    expect(calls.find((c) => c.cmd === "audio_add")?.args).toMatchObject({
      ids: [4, 5, 6],
      origin: { kind: "genre", name: "Électro" },
    });
  });

  it("shows a genre's albums sixty at a time", async () => {
    const many = () => {
      nextId = 1;
      return Array.from({ length: 130 }, (_, i) =>
        row({ title: `T${String(i)}`, artist: "Band", album: `Album ${String(1000 + i)}` }),
      );
    };
    backend({ tracks: many });
    const app = await renderApp();
    await genres(app);
    await app.user.click(app.screen.getByText("Jazz"));
    const tiles = () =>
      app.within(app.screen.getByRole("region", { name: "Albums" })).getAllByRole("listitem");
    expect(tiles()).toHaveLength(60);
    await app.user.click(
      app.screen.getByRole("button", { name: "Afficher 60 albums de plus (70 restants)" }),
    );
    expect(tiles()).toHaveLength(120);
    await app.user.click(
      app.screen.getByRole("button", { name: "Afficher les 10 derniers albums" }),
    );
    expect(tiles()).toHaveLength(130);
    expect(app.screen.queryByRole("button", { name: /^Afficher/ })).toBeNull();
  });

  it("goes back to the list, or the genre, when what was open is gone", async () => {
    let list = SAMPLE();
    backend({ tracks: () => list });
    const app = await renderApp();
    await genres(app);
    await app.user.click(app.screen.getByText("Jazz"));
    await app.user.click(
      app.within(app.screen.getByRole("region", { name: "Albums" })).getByText("Milestones"),
    );
    list = list.filter((r) => r[8] !== "Milestones");
    await app.act(() => emit("libraries-changed"));
    expect(await app.screen.findByRole("article", { name: "Jazz" })).toBeTruthy();
    list = list.filter((r) => r[12] !== "Jazz");
    await app.act(() => emit("libraries-changed"));
    expect(await app.screen.findByRole("listbox")).toBeTruthy();
    expect(app.screen.queryByText("Jazz")).toBeNull();
  });
});

describe("AlbumTiles", () => {
  it("says the last album alone", async () => {
    const { render, screen } = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { AlbumTiles } = await import("./TrackGroup");
    const { groupAlbums } = await import("../lib/albums");
    const { fromRow } = await import("../lib/tracks");
    nextId = 1;
    const albums = groupAlbums(
      ["Un", "Deux", "Trois"].map((album) => fromRow(row({ title: album, artist: "A", album }))),
    );
    render(<AlbumTiles albums={albums} onOpen={() => undefined} step={2} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    // Outside the app, no player nor playlists: the artist's page only (KAN-174).
    expect(screen.queryByRole("button", { name: /^Lire/ })).toBeNull();
    const [first] = screen.getAllByRole("button");
    first.focus();
    await userEvent.keyboard("{Control>}{Enter}{/Control}{ContextMenu}");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Aller à l'artiste",
    ]);
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(first);
    await userEvent.click(screen.getByRole("button", { name: "Afficher le dernier album" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
