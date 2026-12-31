// @vitest-environment jsdom
// Going to a track (KAN-93), as a user meets it: « Aller à l'album » and
// « Aller à l'artiste » from a track's menu, its title and artist in the
// player's bar and the « En cours » column, and « Montrer le morceau en
// cours » (its button, Maj+J) in the list the queue plays from. The fake
// backend plays the fake tracks.
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE } from "../lib/appearance";
import { PLAYER_EVENTS, type Playable, type PlayerState } from "../lib/audio";
import { FLAT_EQUALIZER } from "../lib/equalizer";
import type { Place } from "../lib/navigation";
import { defaultView, fromRow, type TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

/** The fake Rust side, in the médiathèque's layout. */
function backend() {
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  cacheAppearance(DEFAULT_APPEARANCE);
  mockIPC(
    (cmd, args) =>
      cmd === "appearance_get"
        ? DEFAULT_APPEARANCE
        : handleMockCommand(cmd, args, { libraries: mock }),
    { shouldMockEvents: true },
  );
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

const side = (app: App, name: string) => app.within(app.screen.getByRole("navigation", { name }));

const sideRead = async (app: App, name: string) =>
  app.within(await app.screen.findByRole("navigation", { name }));

const bar = (app: App) => app.within(app.screen.getByRole("region", { name: "Lecteur" }));

const column = (app: App) =>
  app.within(app.screen.getByRole("complementary", { name: "En cours" }));

/** The rows of a list, once drawn. */
async function rows(app: App, name: string) {
  const grid = await app.screen.findByRole("grid", { name });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

/** The text of a row's cell `n`: the title, then the heart, then the artist. */
const cell = (app: App, row: HTMLElement, n = 0) =>
  app.within(row).getAllByRole("gridcell")[n].firstChild?.textContent ?? "";
const ARTIST = 2;

/** The rows a list has now. */
const rowsNow = (app: App, name: string) =>
  app.within(app.screen.getByRole("grid", { name })).getAllByRole("row").slice(1);

/** The page shown: an album's or an artist's, by its heading. */
const article = async (app: App) =>
  (await app.screen.findByRole("article")).querySelector("h2")?.textContent;

/** The rows selected in the list `name`. */
const selected = (app: App, name: string) =>
  app
    .within(app.screen.getByRole("grid", { name }))
    .getAllByRole("row")
    .filter((r) => r.getAttribute("aria-selected") === "true");

/** Plays `row` with Kanade's own player, and waits for its bar. */
async function play(app: App, row: HTMLElement) {
  await app.user.dblClick(row);
  await app.waitFor(() => {
    expect(row.classList.contains("current-track")).toBe(true);
  });
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
});

describe("Aller à l'album, aller à l'artiste (KAN-93)", () => {
  it("opens a track's album and artist from its menu, the search cleared", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app, "Toute la musique");
    const title = cell(app, list[2]);
    // A search that the rest of the track's album would not pass: cleared.
    const field = app.screen.getByRole("searchbox", { name: "Rechercher dans la musique" });
    await app.user.type(field, title);
    await app.waitFor(() => {
      expect(rowsNow(app, "Toute la musique").length).toBeLessThan(list.length);
    });
    const row = rowsNow(app, "Toute la musique").find((r) => cell(app, r) === title) as HTMLElement;
    app.fireEvent.contextMenu(row);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Aller à l'album" }));
    expect(app.screen.getByRole("tab", { name: "Albums" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    const album = await article(app);
    const page = app.within(app.screen.getByRole("article"));
    expect(page.getByText(title)).toBeTruthy();
    expect((field as HTMLInputElement).value).toBe("");
    // « Albums » chosen again: all of them. Back to the album, then to the
    // search it was opened from (KAN-167).
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    expect(app.screen.queryByRole("article")).toBeNull();
    const back = () => app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    await back();
    expect(await article(app)).toBe(album);
    await back();
    expect((field as HTMLInputElement).value).toBe(title);
    await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    expect((field as HTMLInputElement).value).toBe("");
    expect(app.screen.getByRole("tab", { name: "Morceaux" }).getAttribute("aria-selected")).toBe(
      "true",
    );

    // Its artist: « A feat. B » under A.
    const again = await rows(app, "Toute la musique");
    const artistRow = again.find((r) => / feat\. /.test(cell(app, r, ARTIST))) ?? again[2];
    const credit = cell(app, artistRow, ARTIST).split(" feat. ")[0];
    app.fireEvent.contextMenu(artistRow);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Aller à l'artiste" }));
    expect(app.screen.getByRole("tab", { name: "Artistes" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect((await article(app))?.toLowerCase()).toBe(credit.toLowerCase());
    // Another tab chosen: what was brought forward is let go.
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    expect(app.screen.getByRole("listbox", { name: /^Artistes/ })).toBeTruthy();
  });

  it("stays in the library shown when the track is in it, else goes to all the music", async () => {
    backend();
    const app = await renderApp();
    const libs = await sideRead(app, "Bibliothèques suivies");
    await app.user.click(await libs.findByRole("button", { name: /^Musique/ }));
    const list = await rows(app, "Musique");
    app.fireEvent.contextMenu(list[1]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Aller à l'album" }));
    await article(app);
    expect(app.screen.getByRole("heading", { level: 1 }).textContent).toBe("Musique");

    // From the favourites: all the music.
    await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    const back = await rows(app, "Musique");
    await app.user.click(app.within(back[1]).getByRole("button", { name: "Favori" }));
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Favoris/ }));
    const favorites = await app.screen.findByRole("grid", { name: "Favoris" });
    app.fireEvent.contextMenu(app.within(favorites).getAllByRole("row")[1]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Aller à l'artiste" }));
    await article(app);
    expect(app.screen.getByRole("heading", { level: 1 }).textContent).toBe("Toute la musique");
    // All the music chosen again: its artists (KAN-167).
    await app.user.click(
      side(app, "Bibliothèques suivies").getByRole("button", { name: /^Toute/ }),
    );
    expect(app.screen.queryByRole("article")).toBeNull();
    expect(app.screen.getByRole("listbox", { name: /^Artistes/ })).toBeTruthy();

    // The same for an album.
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Favoris/ }));
    const listed = await app.screen.findByRole("grid", { name: "Favoris" });
    app.fireEvent.contextMenu(app.within(listed).getAllByRole("row")[1]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Aller à l'album" }));
    await article(app);
    await app.user.click(
      side(app, "Bibliothèques suivies").getByRole("button", { name: /^Toute/ }),
    );
    expect(app.screen.queryByRole("article")).toBeNull();
    expect(app.screen.getByRole("listbox", { name: /^Albums/ })).toBeTruthy();
  });

  it("opens them from the player's bar and the « En cours » column", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app, "Toute la musique");
    await play(app, list[3]);
    const title = cell(app, list[3]);
    await app.user.click(bar(app).getByRole("button", { name: `Aller à l'album « ${title} »` }));
    const album = await article(app);
    // The album's name in the bar: the same album.
    await app.user.click(app.screen.getByRole("tab", { name: "Morceaux" }));
    await app.user.click(bar(app).getByRole("button", { name: `Aller à l'album « ${album} »` }));
    expect(await article(app)).toBe(album);

    // From another page, the column's artist.
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Statistiques/ }));
    const artist = column(app).getAllByRole("button", { name: /^Aller à l'artiste/ })[0];
    const name = /« (.*) »/.exec(artist.getAttribute("aria-label") ?? "")?.[1] ?? "";
    await app.user.click(artist);
    expect((await article(app))?.toLowerCase()).toBe(name.split(" feat. ")[0].toLowerCase());
    await app.user.click(column(app).getByRole("button", { name: `Aller à l'album « ${title} »` }));
    expect(await article(app)).toBe(album);
  });

  it("comes back with « Précédent » to what was open on the tab before", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app, "Toute la musique");
    await play(app, list[3]);
    const title = cell(app, list[3]);
    const goAlbum = () =>
      app.user.click(bar(app).getByRole("button", { name: `Aller à l'album « ${title} »` }));
    const back = () => app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    const grid = () => app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    await grid();
    // Nothing open: the grid again.
    await goAlbum();
    const album = await article(app);
    await back();
    await app.waitFor(() => {
      expect(app.screen.queryByRole("article")).toBeNull();
    });
    // Another album open: that one again.
    const other = app
      .within(await grid())
      .getAllByRole("option")
      .find((o) => !o.textContent.startsWith(album ?? "")) as HTMLElement;
    await app.user.click(other);
    const first = await article(app);
    expect(first).not.toBe(album);
    await goAlbum();
    await app.waitFor(() => {
      expect(app.screen.getByRole("article").querySelector("h2")?.textContent).toBe(album);
    });
    await back();
    await app.waitFor(() => {
      expect(app.screen.getByRole("article").querySelector("h2")?.textContent).toBe(first);
    });

    // The artists: twice the same artist, once in the history: back to the list.
    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    await app.screen.findByRole("listbox", { name: /^Artistes/ });
    const goArtist = () =>
      app.user.click(bar(app).getByRole("button", { name: /^Aller à l'artiste/ }));
    await goArtist();
    await article(app);
    await goArtist();
    await back();
    await app.waitFor(() => {
      expect(app.screen.queryByRole("article")).toBeNull();
    });
    expect(app.screen.getByRole("listbox", { name: /^Artistes/ })).toBeTruthy();
  });

  it("leaves the title and artist of a track played in passing as text", async () => {
    backend();
    const app = await renderApp();
    await rows(app, "Toute la musique");
    const passing: Playable = {
      id: -4,
      title: "Démo",
      artist: "Inconnu",
      album: "Brouillons",
      durationMs: 60_000,
      hasCover: false,
      skip: null,
    };
    const state: PlayerState = {
      current: passing,
      playing: true,
      positionMs: 0,
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
      queueLength: 1,
      queueVersion: 1,
      at: 0,
      notice: null,
      leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
      gain: null,
      stopAfter: false,
      endless: false,
      alwaysPrevious: false,
      canRefill: false,
      ended: false,
      origin: null,
      crossfade: { seconds: 2, albumsGapless: true },
      equalizer: FLAT_EQUALIZER,
      sleep: null,
    };
    await app.act(() => emit(PLAYER_EVENTS.state, state));
    await app.waitFor(() => {
      expect(bar(app).getByText("Démo")).toBeTruthy();
    });
    expect(bar(app).queryByRole("button", { name: /^Aller à/ })).toBeNull();
    expect(bar(app).queryByRole("button", { name: "Montrer le morceau en cours" })).toBeNull();
    expect(bar(app).getByText("Inconnu")).toBeTruthy();
    // Nothing to show: Maj+J does nothing.
    await app.user.keyboard("{Shift>}J{/Shift}");
    expect(app.screen.getByRole("tab", { name: "Morceaux" })).toBeTruthy();
    // Without an artist: only the album, without its dot.
    await app.act(() =>
      emit(PLAYER_EVENTS.state, { ...state, current: { ...passing, id: 3, artist: null } }),
    );
    await app.waitFor(() => {
      expect(bar(app).getByRole("button", { name: "Aller à l'album « Brouillons »" })).toBeTruthy();
    });
    expect(document.querySelector(".now-dot")).toBeNull();
  });
});

describe("Montrer le morceau en cours (KAN-93)", () => {
  it("shows it selected in the playlist it plays from, with its button", async () => {
    backend();
    const app = await renderApp();
    const lists = await sideRead(app, "Listes de lecture");
    await app.user.click(await lists.findByRole("button", { name: /^Apéro jazz/ }));
    const list = await rows(app, "Liste Apéro jazz");
    await app.user.click(app.screen.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(list[0].classList.contains("current-track")).toBe(true);
    });
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Statistiques/ }));
    await app.user.click(bar(app).getByRole("button", { name: "Montrer le morceau en cours" }));
    await rows(app, "Liste Apéro jazz");
    const shown = selected(app, "Liste Apéro jazz");
    expect(shown).toHaveLength(1);
    expect(shown[0].classList.contains("current-track")).toBe(true);
    expect(document.activeElement).toBe(app.screen.getByRole("grid", { name: "Liste Apéro jazz" }));
  });

  it("shows it with Maj+J in its library, then in the favourites, the search cleared", async () => {
    backend();
    const app = await renderApp();
    const libs = await sideRead(app, "Bibliothèques suivies");
    await app.user.click(await libs.findByRole("button", { name: /^Musique/ }));
    const list = await rows(app, "Musique");
    await play(app, list[4]);
    const title = cell(app, list[4]);
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Statistiques/ }));
    await app.user.keyboard("{Shift>}J{/Shift}");
    await rows(app, "Musique");
    expect(selected(app, "Musique").map((r) => cell(app, r))).toEqual([title]);

    // A favourite played from the favourites' page.
    const again = await rows(app, "Musique");
    await app.user.click(app.within(again[1]).getByRole("button", { name: "Favori" }));
    await app.user.click(app.within(again[2]).getByRole("button", { name: "Favori" }));
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Favoris/ }));
    await app.screen.findByRole("grid", { name: "Favoris" });
    const second = rowsNow(app, "Favoris")[1];
    await play(app, second);
    const favorite = cell(app, second);
    // A search that leaves it out, then Maj+J from the list: cleared.
    const field = app.screen.getByRole("searchbox", { name: /Rechercher/ });
    await app.user.type(field, "zzzz");
    await app.screen.findByText(/Aucun favori ne correspond/);
    await app.user.click(app.screen.getByRole("heading", { level: 1, name: "Favoris" }));
    await app.user.keyboard("{Shift>}J{/Shift}");
    await app.waitFor(() => {
      expect(selected(app, "Favoris").map((r) => cell(app, r))).toEqual([favorite]);
    });
    expect((field as HTMLInputElement).value).toBe("");
    // The favourites chosen again: nothing brought forward, nothing undone.
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Favoris/ }));
    expect(selected(app, "Favoris")).toHaveLength(1);
  });

  it("shows a track of an album played in all the music", async () => {
    backend();
    const app = await renderApp();
    await rows(app, "Toute la musique");
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    const grid = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click(app.within(grid).getAllByRole("option")[0]);
    const page = app.within(await app.screen.findByRole("article"));
    await app.user.click(page.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(document.querySelectorAll(".album-tracks .current-track")).toHaveLength(1);
    });
    await app.user.click(bar(app).getByRole("button", { name: "Montrer le morceau en cours" }));
    expect(app.screen.getByRole("tab", { name: "Morceaux" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    await rows(app, "Toute la musique");
    const shown = selected(app, "Toute la musique");
    expect(shown).toHaveLength(1);
    expect(shown[0].classList.contains("current-track")).toBe(true);
  });
});

describe("A track the albums and artists do not have (KAN-93)", () => {
  it("opens no album and no artist", async () => {
    backend();
    const mock = libraries as MockLibraries;
    const tracks = (mock.handle("tracks_list") as TrackRow[]).map(fromRow).slice(0, 20);
    const { cleanup, render, screen } = await import("@testing-library/react");
    const { AlbumsView } = await import("./AlbumsView");
    const { ArtistsView } = await import("./ArtistsView");
    const navigation = await import("../lib/navigation");
    const changes: Partial<Place>[] = [];
    const at = (kind: "album" | "artist", child: ReactNode) => (
      <navigation.NavigationContext.Provider
        value={{
          ...navigation.OUTSIDE,
          place: { ...navigation.HOME, tab: undefined, reveal: { kind, track: 999_999 } },
          amend: (change) => changes.push(change),
        }}
      >
        {child}
      </navigation.NavigationContext.Provider>
    );
    const shared = {
      tracks,
      everything: tracks,
      ignoreArticles: true,
      offline: new Set<number>(),
      context: { libraryNames: new Map<number, string>() },
    };
    render(at("album", <AlbumsView {...shared} label="Albums" />));
    expect(await screen.findByRole("listbox", { name: "Albums" })).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
    cleanup();
    render(
      at(
        "artist",
        <ArtistsView
          {...shared}
          groupFeaturing
          label="Artistes"
          view={defaultView()}
          onView={() => undefined}
        />,
      ),
    );
    expect(await screen.findByRole("listbox", { name: "Artistes" })).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
    // Nothing is open there: the place says so.
    expect(changes).toEqual([
      { reveal: undefined },
      { group: undefined, reveal: undefined, album: undefined },
    ]);
  });
});
