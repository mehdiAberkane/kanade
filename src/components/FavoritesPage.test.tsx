// @vitest-environment jsdom
// The favourites (KAN-52) as a user meets them: « Favoris » beside
// « Musique » with their number, their page listing those of every
// library, searched and filtered on their own, a heart taken off there
// kept until the page is left, and a favourite added elsewhere found on
// return. The tracks and their marks are answered here; the rest by the
// fake backend.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import { cacheAppearance, DEFAULT_APPEARANCE, type Layout } from "../lib/appearance";
import { LIBRARY_EVENTS } from "../lib/libraries";
import { TRACKS_MARKED, type Marked } from "../lib/marks";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
/** A track of the library `library` (1 Musique, 2 OneDrive, 3 offline). */
function row(fields: {
  title: string;
  artist?: string;
  favorite?: boolean;
  library?: number;
  status?: number;
  year?: number;
}): TrackRow {
  const id = nextId++;
  return [
    id,
    fields.library ?? 1,
    fields.status ?? 0,
    fields.status ? 1_700_000_000_000 : null,
    `D:\\Musique\\${fields.title}.flac`,
    fields.title,
    fields.artist ?? "Abba",
    fields.artist ?? "Abba",
    "Gold",
    null,
    1,
    fields.year ?? 1992,
    "Pop",
    "FLAC",
    180_000,
    900,
    20_000_000,
    null,
    1_700_000_000_000,
    false,
    false,
    fields.favorite ?? false,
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

const SAMPLE = (): TrackRow[] => [
  row({ title: "Waterloo", favorite: true, year: 1974 }),
  row({ title: "Yesterday", artist: "The Beatles", year: 1965 }),
  row({ title: "Andy", artist: "Les Rita Mitsouko", favorite: true, year: 1986 }),
  row({ title: "Cloud song", artist: "Air", library: 2, favorite: true, year: 1998 }),
  row({ title: "Gone", artist: "Zazie", library: 3, favorite: true, status: 2 }),
  row({ title: "Été indien", artist: "Joe Dassin", year: 1975 }),
];

/**
 * The fake Rust side: the tracks and their marks kept here, as tracks_list,
 * tracks_mark and favorites_count see them; the appearance in `layout`.
 */
function backend(
  options: {
    tracks?: TrackRow[];
    layout?: Layout;
    overrides?: Partial<Record<string, Override>>;
  } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  const rows = options.tracks ?? SAMPLE();
  const appearance = { ...DEFAULT_APPEARANCE, layout: options.layout ?? "library" };
  cacheAppearance(appearance);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      switch (cmd) {
        case "appearance_get":
          return appearance;
        case "tracks_list":
          return rows.map((r): TrackRow => [...r]);
        case "tracks_mark": {
          const { ids, favorite } = args as { ids: number[]; favorite: boolean | null };
          for (const r of rows) if (ids.includes(r[0]) && favorite !== null) r[21] = favorite;
          return null;
        }
        case "favorites_count":
          return rows.filter((r) => r[21]).length;
        default:
          return handleMockCommand(cmd, args, { libraries: mock });
      }
    },
    { shouldMockEvents: true },
  );
  return { calls, rows };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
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

/** French numbers use a narrow no-break space between thousands. */
const plain = (text: string | null | undefined) => (text ?? "").replace(/\s/g, " ");

/** The « Favoris » entry, whatever its number. */
const entry = (app: App) => app.screen.getByRole("button", { name: /^Favoris/ });

/** The number beside « Favoris », once there. */
async function entryCount(app: App, expected: string) {
  await app.waitFor(() => {
    expect(entry(app).textContent).toBe(`Favoris${expected}`);
  });
}

async function openFavorites(app: App) {
  await app.user.click(await app.screen.findByRole("button", { name: /^Favoris/ }));
  return app.screen.findByRole("region", { name: "Favoris" });
}

/** The titles of the favourites' rows, once drawn. */
async function titles(app: App, rows: number) {
  const grid = await app.screen.findByRole("grid", { name: "Favoris" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row")).toHaveLength(rows + 1);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

const titleOf = (r: HTMLElement) => r.querySelector("[role=gridcell]")?.firstChild?.textContent;

const heartOf = (app: App, r: HTMLElement) => app.within(r).getByRole("button", { name: "Favori" });

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("data-layout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Favoris page", () => {
  it("lists the favourites of every library, their number beside the entry", async () => {
    const { calls } = backend();
    const app = await renderApp();
    // Just under « Musique », with their number.
    const pages = app.within(app.screen.getByRole("navigation", { name: "Pages" }));
    expect(
      pages
        .getAllByRole("button")
        .slice(1, 3)
        .map((b) => b.textContent),
    ).toEqual(["Musique", expect.stringMatching(/^Favoris/)]);
    await entryCount(app, "4");

    const page = app.within(await openFavorites(app));
    expect(entry(app).getAttribute("aria-current")).toBe("page");
    expect(page.getByRole("heading", { level: 1 }).textContent).toBe("Favoris");
    expect(plain(page.getByText(/morceaux ·/, { selector: ".hint" }).textContent)).toBe(
      "4 morceaux · 12:00 · 76,3 Mo",
    );
    // In the music's order (its columns and sort are the same): by artist.
    const rows = await titles(app, 4);
    expect(rows.map(titleOf)).toEqual(["Waterloo", "Cloud song", "Andy", "Gone"]);
    // The missing one and the offline library's greyed.
    expect(rows.map((r) => r.classList.contains("dim"))).toEqual([false, false, false, true]);
    // Said once, under the title: over the list, only a selection's (KAN-168).
    const status = () => plain(document.querySelector(".status-line")?.textContent ?? "");
    expect(status()).toBe("");
    await app.user.click(rows[0]);
    await app.user.keyboard("{Shift>}");
    await app.user.click(rows[1]);
    await app.user.keyboard("{/Shift}");
    expect(status()).toBe("2 sélectionnés sur 4 morceaux · 6:00 · 38,1 Mo");

    // « Lire »: the favourites, in their order, with Kanade's player.
    await app.user.click(page.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(calls.find((c) => c.cmd === "audio_add")?.args).toMatchObject({ ids: [1, 4, 3, 5] });
    });
  });

  it("searches and filters the favourites only", async () => {
    backend();
    const app = await renderApp();
    await openFavorites(app);
    await titles(app, 4);
    // In the top bar, as the music's search; this one says what it searches.
    const top = document.querySelector<HTMLElement>(".topbar");
    if (!top) throw new Error("no top bar");
    const field = await app.within(top).findByRole("searchbox", {
      name: "Rechercher dans les favoris",
    });
    await app.user.type(field, "zazie");
    await app.waitFor(() => {
      expect(app.screen.getAllByRole("row")).toHaveLength(2);
    });
    expect(titleOf(app.screen.getAllByRole("row")[1])).toBe("Gone");
    // « Yesterday » is no favourite: nothing found.
    await app.user.clear(field);
    await app.user.type(field, "yesterday");
    const none = await app.screen.findByText(
      "Aucun favori ne correspond à cette recherche ni à ces filtres.",
    );
    if (!none.parentElement) throw new Error("no block");
    await app.user.click(
      app.within(none.parentElement).getByRole("button", { name: "Tout effacer" }),
    );
    expect(await titles(app, 4)).toHaveLength(4);

    // The filters count what the favourites hold: not « Yesterday » (1965)
    // nor « Été indien » (1975).
    await app.user.click(app.screen.getByRole("button", { name: /^Filtres/ }));
    const panel = app.within(app.screen.getByRole("group", { name: "Filtres" }));
    const decades = app.within(panel.getByRole("group", { name: "Décennie" }));
    expect(
      decades.getAllByRole("checkbox").map((b) => b.parentElement?.textContent.trim()),
    ).toEqual(["Années 1970 1", "Années 1980 1", "Années 1990 2"]);
    await app.user.click(decades.getByRole("checkbox", { name: /^Années 1970/ }));
    await app.waitFor(() => {
      expect(app.screen.getAllByRole("row").slice(1).map(titleOf)).toEqual(["Waterloo"]);
    });
  });

  it("keeps a heart taken off until the page is left, and puts it back", async () => {
    const { rows: kept } = backend();
    const app = await renderApp();
    await openFavorites(app);
    await entryCount(app, "4");
    let rows = await titles(app, 4);
    await app.user.click(heartOf(app, rows[1]));
    // Still listed, its heart empty; the number goes down.
    rows = await titles(app, 4);
    expect(heartOf(app, rows[1]).getAttribute("aria-pressed")).toBe("false");
    await entryCount(app, "3");
    expect(plain(app.screen.getByText(/morceaux ·/, { selector: ".hint" }).textContent)).toBe(
      "3 morceaux · 9:00 · 57,2 Mo",
    );
    expect(kept[3][21]).toBe(false);
    // A slip, put back in one click.
    await app.user.click(heartOf(app, rows[1]));
    await entryCount(app, "4");
    expect(heartOf(app, (await titles(app, 4))[1]).getAttribute("aria-pressed")).toBe("true");

    // Taken off again, then the page left: gone on return.
    await app.user.click(heartOf(app, (await titles(app, 4))[1]));
    await entryCount(app, "3");
    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    await app.screen.findByRole("grid", { name: "Toute la musique" });
    await openFavorites(app);
    expect((await titles(app, 3)).map(titleOf)).toEqual(["Waterloo", "Andy", "Gone"]);
  });

  it("finds a favourite added elsewhere on return", async () => {
    backend();
    const app = await renderApp();
    await entryCount(app, "4");
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row")).toHaveLength(7);
    });
    const yesterday = app
      .within(grid)
      .getAllByRole("row")
      .find((r) => titleOf(r) === "Yesterday");
    if (!yesterday) throw new Error("no Yesterday");
    await app.user.click(heartOf(app, yesterday));
    await entryCount(app, "5");
    await openFavorites(app);
    expect((await titles(app, 5)).map(titleOf)).toContain("Yesterday");
  });

  it("reads the number again when the libraries change", async () => {
    const { rows } = backend();
    const app = await renderApp();
    await entryCount(app, "4");
    // A library removed, or the duplicates sent to the bin: said by Rust.
    rows[0][21] = false;
    await emit(LIBRARY_EVENTS.changed);
    await entryCount(app, "3");
    rows[2][21] = false;
    await emit(LIBRARY_EVENTS.updated, {
      library: 1,
      update: { added: 0, updated: 1, removed: 0 },
    });
    await entryCount(app, "2");
  });

  it("follows a heart set from the mini player (KAN-78)", async () => {
    const { rows } = backend();
    const app = await renderApp();
    await entryCount(app, "4");
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    const yesterday = async () => {
      await app.waitFor(() => {
        expect(app.within(grid).getAllByRole("row")).toHaveLength(7);
      });
      const found = app
        .within(grid)
        .getAllByRole("row")
        .find((r) => titleOf(r) === "Yesterday");
      if (!found) throw new Error("no Yesterday");
      return found;
    };
    // Told by Rust once the other window marked it: the list and the number follow.
    rows[1][21] = true;
    await app.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [rows[1][0]], favorite: true, rating: null }),
    );
    await entryCount(app, "5");
    expect(heartOf(app, await yesterday()).getAttribute("aria-pressed")).toBe("true");
    // A rating only: the heart stays, the number is not read again.
    const counted = () => app.screen.getByRole("button", { name: /^Favoris/ }).textContent;
    await app.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [rows[1][0]], favorite: null, rating: 4 }),
    );
    expect(heartOf(app, await yesterday()).getAttribute("aria-pressed")).toBe("true");
    expect(counted()).toBe("Favoris5");
  });

  it("says how to add a favourite when there is none", async () => {
    backend({ tracks: [row({ title: "Yesterday" })] });
    const app = await renderApp();
    const page = app.within(await openFavorites(app));
    expect(
      await page.findByText(
        "Aucun favori pour l'instant. Pour en ajouter un, clique sur le cœur d'un morceau dans " +
          "la liste, ou choisis « Ajouter aux favoris » dans son menu.",
      ),
    ).toBeTruthy();
    // No number at 0, no search, no « Lire ».
    expect(entry(app).textContent).toBe("Favoris");
    expect(app.screen.queryByRole("searchbox")).toBeNull();
    expect(page.queryByRole("button", { name: "Lire" })).toBeNull();
    expect(page.queryByText(/morceau ·/)).toBeNull();
  });

  it("says what could not be read or kept", async () => {
    backend({ overrides: { tracks_list: refuse({ code: "database", message: "locked" }) } });
    const failed = await renderApp();
    await openFavorites(failed);
    expect((await failed.screen.findByRole("alert")).textContent).toBe(
      "Impossible de lire les morceaux : Erreur de la base de Kanade : locked",
    );
    expect(failed.screen.queryByText("Chargement…")).toBeNull();
    failed.cleanup();

    // The heart refused: put back as the Rust side has it, the number unchanged.
    backend({ overrides: { tracks_mark: refuse({ code: "database", message: "locked" }) } });
    const refused = await renderApp();
    await openFavorites(refused);
    await entryCount(refused, "4");
    const rows = await titles(refused, 4);
    await refused.user.click(heartOf(refused, rows[0]));
    expect((await refused.screen.findByRole("alert")).textContent).toBe(
      "Favori ou note non enregistré : Erreur de la base de Kanade : locked",
    );
    await refused.waitFor(() => {
      expect(
        heartOf(refused, refused.screen.getAllByRole("row")[1]).getAttribute("aria-pressed"),
      ).toBe("true");
    });
    expect(entry(refused).textContent).toBe("Favoris4");
    refused.cleanup();

    // Their number not read: no number, the page all the same.
    backend({ overrides: { favorites_count: refuse({ code: "database", message: "locked" }) } });
    const uncounted = await renderApp();
    await openFavorites(uncounted);
    await titles(uncounted, 4);
    expect(entry(uncounted).textContent).toBe("Favoris");
  });

  it("in the classic layout: a plain heading and the search on the page", async () => {
    backend({ layout: "classic" });
    const app = await renderApp();
    await entryCount(app, "4");
    const page = app.within(await openFavorites(app));
    await titles(app, 4);
    expect(page.getByRole("heading", { level: 1 }).textContent).toBe("Favoris");
    expect(page.getByRole("searchbox", { name: "Rechercher dans les favoris" })).toBeTruthy();
    expect(page.getByRole("button", { name: "Lire" }).textContent).toBe("Lire");
  });
});

describe("one list of tracks for the window (KAN-86)", () => {
  const listed = (calls: { cmd: string }[]) => calls.filter((c) => c.cmd === "tracks_list").length;
  const asked = (calls: { cmd: string }[], cmd: string) =>
    calls.filter((c) => c.cmd === cmd).length;
  const music = (app: App) => app.screen.findByRole("grid", { name: "Toute la musique" });
  /** The music's titles, in the list's order. */
  const order = async (app: App) => {
    const grid = await music(app);
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row")).toHaveLength(7);
    });
    return app.within(grid).getAllByRole("row").slice(1).map(titleOf);
  };

  it("reads them once for every page, then again when the libraries change", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await music(app);
    await openFavorites(app);
    await titles(app, 4);
    await openPage(app, "Statistiques");
    await app.screen.findByRole("list", { name: "Favoris et notes" });
    await openPage(app, "Musique");
    await order(app);
    expect(listed(calls)).toBe(1);

    // Changed while a page shows them: read again at once.
    await app.act(() => emit(LIBRARY_EVENTS.changed));
    await app.waitFor(() => {
      expect(listed(calls)).toBe(2);
    });
    // While none does: when the next one shows them, not before.
    await openPage(app, "Réglages");
    await app.act(() => emit(LIBRARY_EVENTS.changed));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listed(calls)).toBe(2);
    await openPage(app, "Musique");
    await app.waitFor(() => {
      expect(listed(calls)).toBe(3);
    });
  });

  it("says « Chargement… » on a page opened before the list comes", async () => {
    let answer: (rows: TrackRow[]) => void = () => undefined;
    backend({
      overrides: {
        tracks_list: () =>
          new Promise<TrackRow[]>((resolve) => {
            answer = resolve;
          }),
      },
    });
    const app = await renderApp();
    const page = app.within(await openFavorites(app));
    expect(page.getByText("Chargement…")).toBeTruthy();
    await app.act(async () => {
      answer(SAMPLE());
      await Promise.resolve();
    });
    await titles(app, 4);
  });

  it("sorts again for a heart only by a column that reads it", async () => {
    const { rows } = backend();
    const app = await renderApp();
    const before = await order(app);
    // By artist: a heart leaves the order as it was.
    await app.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [rows[1][0]], favorite: true, rating: null }),
    );
    expect(await order(app)).toEqual(before);
    // By the hearts: Yesterday, unmarked again, goes after the favourites.
    const header = app
      .within(await music(app))
      .getAllByRole("columnheader")
      .find((h) => h.textContent === "Favori");
    if (!header) throw new Error("no Favori column");
    await app.user.click(app.within(header).getByRole("button", { name: "Favori" }));
    expect((await order(app)).indexOf("Yesterday")).toBeLessThan(5);
    await app.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [rows[1][0]], favorite: false, rating: null }),
    );
    await app.waitFor(async () => {
      expect((await order(app)).slice(4).sort()).toEqual(["Yesterday", "Été indien"].sort());
    });
  });

  it("leaves the health checks and the statistics as they were for a heart, its count aside", async () => {
    const { calls, rows } = backend();
    const app = await renderApp();
    await openPage(app, "Santé");
    await app.screen.findByText(/des morceaux sans problème/);
    await app.waitFor(() => {
      expect(asked(calls, "health_details")).toBe(1);
      expect(asked(calls, "duplicates_find")).toBe(1);
    });
    const covers = asked(calls, "tracks_without_folder_cover");
    await app.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [rows[1][0]], favorite: true, rating: 3 }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked(calls, "health_details")).toBe(1);
    expect(asked(calls, "duplicates_find")).toBe(1);
    expect(asked(calls, "tracks_without_folder_cover")).toBe(covers);

    // The statistics count the hearts again, and only them.
    await openPage(app, "Statistiques");
    const favorites = async () => {
      const list = await app.screen.findByRole("list", { name: "Favoris et notes" });
      return app.within(list).getAllByRole("listitem")[0].textContent;
    };
    expect(await favorites()).toBe("Favoris4 morceaux");
    await app.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [rows[5][0]], favorite: true, rating: null }),
    );
    await app.waitFor(async () => {
      expect(await favorites()).toBe("Favoris5 morceaux");
    });
    expect(listed(calls)).toBe(1);
  });
});
