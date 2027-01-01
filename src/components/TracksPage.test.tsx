// @vitest-environment jsdom
// The list of tracks as a user sees it: the fake libraries of the preview,
// and tracks made by hand so that each test knows what it sorts and selects.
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
import { app as appCss } from "../dev/sheets";
import themesCss from "../themes.css?raw";
import {
  cacheAppearance,
  choosePalette,
  DEFAULT_APPEARANCE,
  ROW_HEIGHTS,
  type Appearance,
} from "../lib/appearance";
import { PLAYER_EVENTS } from "../lib/audio";
import { COLUMNS, type TrackRow, type TrackView } from "../lib/tracks";
import { chooseIn, openSubMenu } from "../dev/testMenus";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
/** A track of the library `library` (1 Musique, 2 OneDrive, 3 offline). */
function row(fields: {
  title: string;
  artist?: string | null;
  album?: string | null;
  track?: number | null;
  year?: number | null;
  library?: number;
  status?: number;
  durationMs?: number;
  size?: number;
}): TrackRow {
  const id = nextId++;
  return [
    id,
    fields.library ?? 1,
    fields.status ?? 0,
    fields.status ? 1_700_000_000_000 : null,
    `D:\\Musique\\${fields.title}.flac`,
    fields.title,
    fields.artist ?? null,
    fields.artist ?? null,
    fields.album ?? null,
    fields.track ?? null,
    1,
    fields.year ?? null,
    "Rock",
    "FLAC",
    fields.durationMs ?? 180_000,
    900,
    fields.size ?? 20_000_000,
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

/** `r` moved into `folder`, under its library's folder (KAN-43). */
function inFolder(r: TrackRow, folder: string): TrackRow {
  const moved: TrackRow = [...r];
  moved[4] = r[4].replace(/\\([^\\]+)$/, `\\${folder}\\$1`);
  return moved;
}

const SAMPLE = (): TrackRow[] => [
  row({ title: "Yesterday", artist: "The Beatles", album: "Help!", track: 13, year: 1965 }),
  row({
    title: "Andy",
    artist: "Les Rita Mitsouko",
    album: "The No Comprendo",
    track: 2,
    year: 1986,
  }),
  row({ title: "Été indien", artist: "Joe Dassin", album: "Le Jardin", track: 1, year: 1975 }),
  row({ title: "Piste 10", artist: "Abba", album: "Gold", track: 10, year: 1992 }),
  row({ title: "Piste 2", artist: "Abba", album: "Gold", track: 2, year: 1992 }),
  row({ title: "Cloud song", library: 2, artist: "Air", year: 1998 }),
  row({ title: "Gone", library: 3, artist: "Zazie", status: 2 }),
  row({ title: "Broken", library: 3, artist: "Zazie", status: 1 }),
];

/** The fake Rust side; `overrides` answer some commands differently. */
function backend(
  options: {
    scenario?: LibrariesScenario;
    tracks?: TrackRow[] | null;
    overrides?: Record<string, Override>;
    /** Windows' own player chosen instead of Kanade's (KAN-45 before KAN-8). */
    windowsPlayer?: boolean;
  } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({
    scenario: options.scenario ?? "sample",
    stepMs: 5,
    trackScale: 0.002,
  });
  const mock = libraries;
  if (options.windowsPlayer) mock.handle("player_set", { id: null });
  const tracks = options.tracks === undefined ? SAMPLE() : options.tracks;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list" && tracks) return tracks;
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
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The titles of the rows drawn, in order. */
function titles(app: App) {
  return app.screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("[role=gridcell]")?.firstChild?.textContent);
}

async function grid(app: App, name = "Toute la musique") {
  const found = await app.screen.findByRole("grid", { name });
  await app.waitFor(() => {
    expect(app.within(found).getAllByRole("row").length).toBeGreaterThan(1);
  });
  return found;
}

const header = (app: App, name: string) =>
  app.screen.getAllByRole("columnheader").find((h) => h.textContent.startsWith(name));

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Tracks page", () => {
  it("lists every track, in the base order, with the totals", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    // Album artist then album, articles aside: Abba, Air, The Beatles, Joe Dassin, Rita Mitsouko, Zazie.
    expect(titles(app)).toEqual([
      "Piste 2",
      "Piste 10",
      "Cloud song",
      "Yesterday",
      "Été indien",
      "Andy",
      "Gone",
      "Broken",
    ]);
    expect(app.screen.getByText("8 morceaux · 24:00 · 152,6 Mo")).toBeTruthy();
    expect(app.screen.getByRole("row", { name: /Gone/ }).textContent).toContain("introuvable");
    expect(app.screen.getByRole("row", { name: /Broken/ }).className).toContain("dim");
  });

  it("shows one library at a time, and says when it is offline", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    // In the médiathèque's column (KAN-66), each saying what it is.
    const side = app.within(app.screen.getByRole("navigation", { name: "Bibliothèques suivies" }));
    const all = side.getByRole("button", { name: /^Toute la musique/ });
    expect(all.getAttribute("aria-current")).toBe("true");
    expect(all.textContent).toMatch(
      /^Toute la musiqueToutes les bibliothèques · [\d\s]+ morceaux$/,
    );
    await app.user.click(side.getByRole("button", { name: /^OneDrive/ }));
    await grid(app, "OneDrive");
    expect(titles(app)).toEqual(["Cloud song"]);
    await app.user.click(side.getByRole("button", { name: /^Toute la musique/ }));
    await grid(app);
    expect(titles(app)).toHaveLength(8);

    await app.user.click(side.getByRole("button", { name: /^Disque externe/ }));
    await grid(app, "Disque externe");
    expect(
      app.screen.getByText(
        "« Disque externe » est hors ligne : ses morceaux restent, grisés, jusqu'à son retour.",
      ),
    ).toBeTruthy();
    expect(app.screen.getByRole("row", { name: /Gone/ }).className).toContain("dim");
    expect(side.getByRole("button", { name: /^Disque externe/ }).textContent).toContain(
      "hors ligne",
    );
    expect(side.getByRole("button", { name: /^Disque externe/ }).getAttribute("aria-current")).toBe(
      "true",
    );

    // Removed while shown: back to all of them, even going back to it.
    await app.user.click(app.screen.getByRole("button", { name: "Bibliothèques" }));
    const external = await app.screen.findByRole("article", { name: "Disque externe" });
    await app.user.click(app.within(external).getByRole("button", { name: "Retirer…" }));
    await app.user.click(
      app.within(app.screen.getByRole("alertdialog")).getByRole("button", { name: "Retirer" }),
    );
    await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    expect(await app.screen.findByRole("grid", { name: "Toute la musique" })).toBeTruthy();
    expect(side.queryByRole("button", { name: /^Disque externe/ })).toBeNull();
  });

  it("starts empty, and fills as the first library is scanned", async () => {
    backend({ scenario: "empty", tracks: null });
    const app = await renderApp();
    const title = (name: string) => app.screen.findByRole("heading", { level: 1, name });
    expect(await title("Bienvenue dans Kanade")).toBeTruthy();
    // What follows, and what Kanade leaves alone; nothing to search or to sort yet.
    expect(app.screen.getByText(/^Tes fichiers restent où ils sont/)).toBeTruthy();
    expect(app.screen.queryByRole("tablist")).toBeNull();
    expect(app.screen.queryByRole("searchbox")).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Ajouter un dossier…" }));
    expect(await app.screen.findByRole("button", { name: /^Music/ })).toBeTruthy();
    // The first scan in the place of the welcome, then its tracks.
    expect(await title("Kanade lit ta musique")).toBeTruthy();
    await grid(app);
    expect(app.screen.getByRole("tablist")).toBeTruthy();
    expect(app.screen.getByRole("searchbox")).toBeTruthy();
  });

  it("says where the first scans are, and when they found nothing (KAN-193)", async () => {
    const library = (id: number, name: string, scan: unknown) => ({
      watch: true,
      watcher: { state: "off" },
      exclusions: { folders: [], extensions: [] },
      id,
      name,
      root: `D:\\${name}`,
      addedMs: 0,
      lastScan: null,
      tracks: 0,
      scan,
    });
    const progress = { seen: 1200, added: 1180, updated: 0, removed: 0, errors: 3, folder: "D:" };
    let found = [
      library(1, "Musique", { state: "scanning", progress }),
      library(2, "Vinyles", { state: "queued" }),
    ];
    backend({ tracks: [], overrides: { libraries_list: () => found } });
    const app = await renderApp();
    expect(await app.screen.findByRole("progressbar", { name: "Scan de Musique" })).toBeTruthy();
    expect(
      app.screen.getByText(
        /^« Musique » : 1.200 fichiers vus, 1.180 morceaux ajoutés, 3 en erreur$/,
      ),
    ).toBeTruthy();
    expect(app.screen.getByText("« Vinyles » attend son tour.")).toBeTruthy();

    // Over, and nothing was there.
    const { emit } = await import("@tauri-apps/api/event");
    const over = async (...names: string[]) => {
      found = names.map((name, i) => library(i + 1, name, { state: "idle" }));
      await app.act(() => emit("libraries-changed"));
      await app.screen.findByRole("heading", { level: 1, name: "Aucun morceau pour l'instant" });
    };
    await over("Musique", "Vinyles");
    expect(app.screen.getByText(/pas trouvé de musique dans tes bibliothèques\.$/)).toBeTruthy();
    await over("Musique");
    expect(await app.screen.findByText(/pas trouvé de musique dans « Musique »\.$/)).toBeTruthy();
    expect(app.screen.getByRole("button", { name: "Ajouter un dossier…" })).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Voir les bibliothèques" }));
    expect(await app.screen.findByRole("article", { name: "Musique" })).toBeTruthy();
  });

  it("says a library has no track yet, beside others that have some", async () => {
    const mock = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0005 });
    const sample = mock.handle("libraries_list") as { id: number; name: string; scan: unknown }[];
    mock.dispose();
    const progress = { seen: 0, added: 0, updated: 0, removed: 0, errors: 0, folder: "D:" };
    backend({
      overrides: {
        libraries_list: () => [
          ...sample,
          { ...sample[0], id: 98, name: "Cassettes", scan: { state: "scanning", progress } },
          { ...sample[0], id: 99, name: "Vinyles", lastScan: null, scan: { state: "idle" } },
        ],
      },
    });
    const app = await renderApp();
    await grid(app);
    const side = app.within(app.screen.getByRole("navigation", { name: "Bibliothèques suivies" }));
    await app.user.click(side.getByRole("button", { name: /^Cassettes/ }));
    expect(await app.screen.findByText("Scan en cours : les morceaux arrivent.")).toBeTruthy();
    await app.user.click(side.getByRole("button", { name: /^Vinyles/ }));
    expect(app.screen.getByText("Aucun morceau pour l'instant.")).toBeTruthy();
    // The others are a click away: the tabs and the search stay.
    expect(app.screen.getByRole("tablist")).toBeTruthy();
  });

  it("says when the tracks cannot be read, or a folder is refused", async () => {
    backend({
      scenario: "empty",
      overrides: {
        tracks_list: refuse({ code: "database", message: "locked" }),
        library_add: refuse({ code: "too_broad", root: "C:\\" }),
      },
    });
    const app = await renderApp();
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Impossible de lire les morceaux : Erreur de la base de Kanade : locked",
    );
    expect(app.screen.queryByText("Chargement…")).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Ajouter un dossier…" }));
    expect(await app.screen.findByText(/^C:\\ est trop large/)).toBeTruthy();
  });

  it("reads the list again while a scan runs, every few seconds", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await grid(app);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const asked = () => calls.filter((c) => c.cmd === "tracks_list").length;
    const before = asked();
    const progress = {
      libraryId: 1,
      progress: { seen: 1, added: 1, updated: 0, removed: 0, errors: 0, folder: "D:" },
    };
    await app.act(() => emit("library-scan-progress", progress));
    await app.act(() => emit("library-scan-progress", progress));
    expect(asked()).toBe(before);
    await app.act(() => vi.advanceTimersByTimeAsync(3000));
    expect(asked()).toBe(before + 1);
    // One more on the way when the page goes: dropped.
    await app.act(() => emit("library-scan-progress", progress));
    app.cleanup();
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked()).toBe(before + 1);
  });
});

describe("The watch of the folders", () => {
  it("says what it brought, adds up what comes close, then lets it go", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const news = () => app.screen.queryByText(/^\d+ morceaux? ajoutés?/)?.textContent;
    expect(news()).toBeUndefined();
    const updated = (libraryId: number, added: number, removed = 0) =>
      app.act(() => emit("library-updated", { libraryId, added, updated: 0, removed }));
    await updated(1, 12);
    expect(news()).toBe("12 morceaux ajoutés.");
    await app.act(() => vi.advanceTimersByTimeAsync(3000));
    await updated(2, 3, 1);
    expect(news()).toBe("15 morceaux ajoutés · 1 morceau retiré.");
    // As long as any notice, after the last one.
    await app.act(() => vi.advanceTimersByTimeAsync(7000));
    expect(news()).toBeDefined();
    await app.act(() => vi.advanceTimersByTimeAsync(1000));
    expect(news()).toBeUndefined();
    // Then counted from nothing.
    await updated(1, 1);
    expect(news()).toBe("1 morceau ajouté.");
  });
});

describe("Sort and columns", () => {
  it("sorts by a column, then the other way, and keeps the choice", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await grid(app);
    const title = () => header(app, "Titre") as HTMLElement;
    await app.user.click(app.within(title()).getByRole("button", { name: "Titre" }));
    expect(title().getAttribute("aria-sort")).toBe("ascending");
    // Accents aside, numbers in their order.
    expect(titles(app)).toEqual([
      "Andy",
      "Broken",
      "Cloud song",
      "Été indien",
      "Gone",
      "Piste 2",
      "Piste 10",
      "Yesterday",
    ]);
    await app.user.click(app.within(title()).getByRole("button", { name: /^Titre/ }));
    expect(title().getAttribute("aria-sort")).toBe("descending");
    expect(titles(app)[0]).toBe("Yesterday");
    await app.waitFor(() => {
      expect(calls.some((c) => c.cmd === "track_view_set")).toBe(true);
    });
    const saved = calls.filter((c) => c.cmd === "track_view_set").reverse()[0].args as {
      view: TrackView;
    };
    expect(saved.view.sort).toEqual({ column: "title", descending: true });
  });

  it("sorts the equal ones by a second column with Maj+clic, and says it (KAN-113)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await grid(app);
    const sortButton = (name: RegExp) =>
      app.within(header(app, name.source.slice(1)) as HTMLElement).getByRole("button", { name });
    await app.user.click(sortButton(/^Artiste/));
    expect(titles(app)).toEqual([
      "Piste 2",
      "Piste 10",
      "Cloud song",
      "Yesterday",
      "Été indien",
      "Andy",
      "Gone",
      "Broken",
    ]);
    await app.user.keyboard("{Shift>}");
    await app.user.click(sortButton(/^Titre/));
    // Each artist's tracks by title.
    expect(titles(app).slice(-2)).toEqual(["Broken", "Gone"]);
    expect(header(app, "Titre")?.getAttribute("aria-sort")).toBe("none");
    expect(
      app.screen.getByRole("button", { name: "Titre, tri secondaire croissant" }),
    ).toBeTruthy();
    await app.user.click(sortButton(/^Titre/));
    await app.user.keyboard("{/Shift}");
    expect(titles(app).slice(0, 2)).toEqual(["Piste 10", "Piste 2"]);
    expect(
      app.screen.getByRole("button", { name: "Titre, tri secondaire décroissant" }),
    ).toBeTruthy();
    // The first column turned: the second kept.
    await app.user.click(sortButton(/^Artiste/));
    expect(header(app, "Artiste")?.getAttribute("aria-sort")).toBe("descending");
    expect(titles(app).slice(0, 2)).toEqual(["Gone", "Broken"]);
    await app.waitFor(() => {
      const saved = calls.filter((c) => c.cmd === "track_view_set").reverse()[0]?.args as
        { view: TrackView } | undefined;
      expect(saved?.view.sort).toEqual({
        column: "artist",
        descending: true,
        then: { column: "title", descending: true },
      });
    });
    // A plain click on another column: by it alone.
    await app.user.click(sortButton(/^Année/));
    expect(app.screen.queryByRole("button", { name: /tri secondaire/ })).toBeNull();
  });

  it("goes on when the columns cannot be saved", async () => {
    const { calls } = backend({ overrides: { track_view_set: refuse("read-only") } });
    const app = await renderApp();
    await grid(app);
    await app.user.click(app.screen.getByRole("button", { name: "Année" }));
    await app.waitFor(() => {
      expect(calls.some((c) => c.cmd === "track_view_set")).toBe(true);
    });
    expect(header(app, "Année")?.getAttribute("aria-sort")).toBe("ascending");
  });

  it("puts « The Beatles » under T when the articles count", async () => {
    backend({
      overrides: { settings_get: () => ({ scanOnStartup: true, ignoreArticles: false }) },
    });
    const app = await renderApp();
    await grid(app);
    await app.user.click(app.screen.getByRole("button", { name: "Artiste" }));
    expect(titles(app).slice(-3)).toEqual(["Yesterday", "Gone", "Broken"]);
  });

  it("starts from the columns and sort kept, the defaults if none can be read", async () => {
    // Kept by a version before the favourite and the rating (KAN-32).
    const older = COLUMNS.filter((c) => !["path", "title", "favorite", "rating"].includes(c.id));
    const kept: TrackView = {
      columns: [
        { id: "path", width: 400, visible: true },
        { id: "title", width: 200, visible: true },
        ...older.map((c) => ({ id: c.id, width: c.width, visible: false })),
      ],
      sort: { column: "year", descending: true },
    };
    backend({ overrides: { track_view_get: () => kept } });
    const app = await renderApp();
    await grid(app);
    const headers = app.screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Chemin", "Titre", "Favori", "Note"]);
    expect(titles(app)[0]).toBe("D:\\Musique\\Cloud song.flac");
    app.cleanup();

    backend({ overrides: { track_view_get: refuse("unreadable") } });
    const again = await renderApp();
    await grid(again);
    expect(again.screen.getAllByRole("columnheader")).toHaveLength(9);
  });

  it("keeps the rows with covers from one launch to the next, the words searched marked (KAN-202)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await grid(app);
    await app.user.click(app.screen.getByRole("button", { name: "Lignes avec pochette" }));
    await app.waitFor(() => {
      expect(calls.some((c) => c.cmd === "track_view_set")).toBe(true);
    });
    const { view } = calls.filter((c) => c.cmd === "track_view_set").reverse()[0].args as {
      view: TrackView;
    };
    expect(view.covers).toBe(true);
    app.cleanup();

    backend({ overrides: { track_view_get: () => view } });
    const again = await renderApp();
    await grid(again);
    const headers = again.screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Titre", "Album", "Durée", "Favori"]);
    await again.user.type(again.screen.getByRole("searchbox"), "beat");
    await again.waitFor(() => {
      expect(document.querySelector(".cell-artist mark")?.textContent).toBe("Beat");
    });
  });

  it("shows the listens, and a track's as soon as the player tells them (KAN-48)", async () => {
    const tracks = SAMPLE();
    // Yesterday played twice, passed once.
    tracks[0][30] = 2;
    tracks[0][31] = Date.UTC(2026, 11, 3, 12);
    tracks[0][32] = 1;
    const shown = ["title", "plays", "played", "skips"];
    const view: TrackView = {
      columns: COLUMNS.map((c) => ({ id: c.id, width: c.width, visible: shown.includes(c.id) })),
      sort: { column: "plays", descending: true },
    };
    const { calls } = backend({ tracks, overrides: { track_view_get: () => view } });
    const app = await renderApp();
    await grid(app);
    const headers = app.screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Titre",
      "Écoutes",
      "Dernière écoute",
      "Passages",
    ]);
    expect(headers.map((h) => h.querySelector(".icon")?.classList[1])).toEqual([
      undefined,
      "icon-descending",
      undefined,
      undefined,
    ]);
    const cells = (title: string) =>
      app
        .within(app.screen.getByRole("row", { name: new RegExp(title) }))
        .getAllByRole("gridcell")
        .map((c) => c.textContent);
    expect(titles(app)[0]).toBe("Yesterday");
    expect(cells("Yesterday")).toEqual(["Yesterday", "2", "03/12/2026", "1"]);
    expect(cells("Andy")).toEqual(["Andy", "", "", ""]);

    // Andy played: its row changes, the list is not read again.
    const read = calls.filter((c) => c.cmd === "tracks_list").length;
    const andy = tracks[1][0];
    const played = Date.UTC(2026, 11, 4, 9);
    await app.act(() =>
      emit(PLAYER_EVENTS.heard, { id: andy, plays: 1, playedMs: played, skips: 0 }),
    );
    expect(cells("Andy")).toEqual(["Andy", "1", "04/12/2026", ""]);
    expect(calls.filter((c) => c.cmd === "tracks_list")).toHaveLength(read);
  });

  it("shows, hides and orders the columns", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    await app.user.click(app.screen.getByRole("button", { name: "Colonnes" }));
    const panel = app.within(app.screen.getByRole("group", { name: "Colonnes de la liste" }));
    expect(panel.getByRole<HTMLInputElement>("checkbox", { name: "Titre" }).disabled).toBe(true);
    await app.user.click(panel.getByRole("checkbox", { name: "Genre" }));
    await app.user.click(panel.getByRole("checkbox", { name: "Taille" }));
    await app.user.click(panel.getByRole("button", { name: "Monter Artiste" }));
    await app.user.click(panel.getByRole("button", { name: "Monter Artiste" }));
    await app.user.click(
      panel.getByRole("button", { name: "Descendre Bibliothèque" })
        .previousElementSibling as HTMLElement,
    );
    const names = () => app.screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(names()).toEqual([
      "Artiste",
      "Titre",
      "Favori",
      "Album",
      "N°",
      "Durée",
      "Année",
      "Note",
      "Taille",
    ]);
    expect(app.screen.getByRole("row", { name: /Yesterday/ }).textContent).toContain("19,1 Mo");
    expect(panel.getByRole("button", { name: "Monter Artiste" })).toHaveProperty("disabled", true);

    await app.user.click(panel.getByRole("button", { name: "Rétablir les colonnes" }));
    expect(names()[0]).toBe("Titre");
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("group", { name: "Colonnes de la liste" })).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Colonnes" }));
    await app.user.click(app.screen.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("group", { name: "Colonnes de la liste" })).toBeNull();
    await app.user.keyboard("{Escape}");
  });

  it("widens a column with the keyboard or the mouse, within limits", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    const edge = () => app.screen.getByRole("button", { name: /^Largeur de la colonne Titre/ });
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : automatique");
    edge().focus();
    await app.user.keyboard("{ArrowRight}{ArrowRight}{Enter}");
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : 312 pixels");
    await app.user.keyboard("{ArrowLeft}");
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : 296 pixels");

    app.fireEvent.pointerDown(edge(), { clientX: 100 });
    app.fireEvent.pointerMove(window, { clientX: 150 });
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : 346 pixels");
    app.fireEvent.pointerMove(window, { clientX: -900 });
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : 40 pixels");
    app.fireEvent.pointerUp(window);
    app.fireEvent.pointerMove(window, { clientX: 500 });
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : 40 pixels");

    // KAN-189: a double click gives it its part of the room again.
    await app.user.dblClick(edge());
    expect(edge().getAttribute("aria-label")).toBe("Largeur de la colonne Titre : automatique");
  });

  it("moves a column by its header, without sorting by it (KAN-189)", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    const names = () => app.screen.getAllByRole("columnheader").map((h) => h.textContent);
    const header = (name: string) => app.screen.getByRole("columnheader", { name });
    // Each one 100 pixels wide, from the left.
    const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const at = [...(this.parentElement?.children ?? [])].indexOf(this);
      return new DOMRect(at * 100, 0, 100, 30);
    });
    try {
      const title = app.within(header("Titre")).getByRole("button", { name: "Titre" });
      app.fireEvent.pointerDown(title, { clientX: 50, button: 0 });
      // Hardly moved: still a click.
      app.fireEvent.pointerMove(window, { clientX: 52 });
      expect(header("Titre").className).toBe("");
      app.fireEvent.pointerMove(window, { clientX: 320 });
      expect(header("Album").className).toBe("drop-before");
      app.fireEvent.pointerMove(window, { clientX: 5000 });
      expect(header("Note").className).toBe("num drop-after");
      app.fireEvent.pointerMove(window, { clientX: 320 });
      app.fireEvent.pointerUp(window, { clientX: 320 });
      app.fireEvent.click(title);
      expect(names().slice(0, 4)).toEqual(["Favori", "Artiste", "Titre", "Album"]);
      expect(header("Titre").getAttribute("aria-sort")).toBe("none");
      expect(header("Album").className).toBe("");

      // The right button drags nothing; a plain click sorts again.
      app.fireEvent.pointerDown(title, { clientX: 250, button: 2 });
      app.fireEvent.pointerMove(window, { clientX: 20 });
      app.fireEvent.pointerDown(title, { clientX: 250, button: 0 });
      app.fireEvent.pointerUp(window, { clientX: 250 });
      app.fireEvent.click(title);
      expect(names().slice(0, 4)).toEqual(["Favori", "Artiste", "Titre", "Album"]);
      expect(header("Titre").querySelector(".icon-ascending")).not.toBeNull();
    } finally {
      box.mockRestore();
    }
  });

  it("opens the columns where a header is right-clicked, and closes them outside", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    const panel = () => app.screen.queryByRole("group", { name: "Colonnes de la liste" });
    const header = app.screen.getByRole("columnheader", { name: "Artiste" });
    app.fireEvent.contextMenu(header, { clientX: 300, clientY: 120 });
    expect(panel()?.parentElement).toBe(document.body);
    expect(panel()?.style.left).toBe("300px");
    expect(panel()?.style.top).toBe("120px");
    expect(document.activeElement).toBe(panel());
    expect(app.screen.queryByRole("menu")).toBeNull();
    // A press in it keeps it open.
    await app.user.click(app.screen.getByRole("checkbox", { name: "Genre" }));
    expect(app.screen.queryByRole("columnheader", { name: "Genre" })).toBeNull();
    expect(panel()).not.toBeNull();
    await app.user.click(app.screen.getByRole("heading", { level: 1 }));
    expect(panel()).toBeNull();

    // Under the last row, a right click opens nothing.
    app.fireEvent.contextMenu(app.screen.getByRole("grid"));
    expect(panel()).toBeNull();
    expect(app.screen.queryByRole("menu")).toBeNull();

    // From its button too, under it, wherever the window's new size puts it.
    const button = app.screen.getByRole("button", { name: "Colonnes" });
    const sides = vi.spyOn(button, "getBoundingClientRect");
    sides.mockReturnValue({ left: 200, right: 300, top: 40, bottom: 72 } as DOMRect);
    await app.user.click(button);
    expect(panel()?.parentElement).toBe(document.body);
    expect([panel()?.style.left, panel()?.style.top]).toEqual(["200px", "76px"]);
    expect(document.activeElement).toBe(panel());
    sides.mockReturnValue({ left: 120, right: 220, top: 40, bottom: 72 } as DOMRect);
    app.fireEvent(window, new Event("resize"));
    expect(panel()?.style.left).toBe("120px");
    // The button closes it as well; « Fermer » gives it the keyboard back.
    await app.user.click(button);
    expect(panel()).toBeNull();
    await app.user.click(button);
    await app.user.click(app.screen.getByRole("button", { name: "Fermer" }));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe("The totals and the tools of the list (KAN-168)", () => {
  const TOOLS = ["Exporter en CSV…", "Colonnes"];
  const totals = (app: App) => app.screen.queryByText(/^8 morceaux · /, { selector: "p" });

  it("are beside the title and the tabs, no row of their own", async () => {
    backend();
    const app = await renderApp();
    const list = await grid(app);
    const title = app.screen.getByRole("heading", { level: 1, name: "Toute la musique" });
    expect(title.parentElement?.contains(totals(app))).toBe(true);
    // « Lire » of the page, on the same row.
    expect(
      app.within(title.parentElement as HTMLElement).getByRole("button", { name: /^Lire/ }),
    ).toBeTruthy();
    const tabs = app.screen.getByRole("tablist", { name: "Affichage" }).parentElement;
    for (const name of TOOLS)
      expect(tabs?.contains(app.screen.getByRole("button", { name }))).toBe(true);
    // The list is the first thing under them.
    expect(list.parentElement?.firstElementChild).toBe(list);

    // They are the list's: another tab has none.
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    expect(totals(app)).toBeNull();
    for (const name of TOOLS) expect(app.screen.queryByRole("button", { name })).toBeNull();
    await app.user.click(app.screen.getByRole("tab", { name: "Morceaux" }));
    await grid(app);
    expect(totals(app)).not.toBeNull();
  });

  it("are all in the row of the tabs in the classic layout, whose title is not drawn", async () => {
    const appearance: Appearance = { ...DEFAULT_APPEARANCE, layout: "classic" };
    cacheAppearance(appearance);
    backend({ overrides: { appearance_get: () => appearance } });
    const app = await renderApp();
    await grid(app);
    const row = app.screen.getByRole("tablist", { name: "Affichage" }).parentElement;
    expect(app.screen.getByRole("heading", { level: 1 }).textContent).toBe("Musique");
    expect(row?.contains(totals(app))).toBe(true);
    for (const name of ["Lire « Toute la musique »", ...TOOLS])
      expect(row?.contains(app.screen.getByRole("button", { name }))).toBe(true);
  });
});

describe("Selection", () => {
  it("selects with the mouse: click, Ctrl + clic, Maj + clic", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    const rowOf = (title: string) => app.screen.getByRole("row", { name: new RegExp(title) });
    const selected = () =>
      app.screen
        .getAllByRole("row", { selected: true })
        .map((r) => r.querySelector("[role=gridcell]")?.firstChild?.textContent);
    await app.user.click(rowOf("Cloud song"));
    expect(selected()).toEqual(["Cloud song"]);
    await app.user.keyboard("{Control>}");
    await app.user.click(rowOf("Andy"));
    await app.user.keyboard("{/Control}");
    expect(selected()).toEqual(["Cloud song", "Andy"]);
    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf("Yesterday"));
    await app.user.keyboard("{/Shift}");
    expect(selected()).toEqual(["Yesterday", "Été indien", "Andy"]);
    expect(app.screen.getByText("3 sélectionnés sur 8 morceaux · 9:00 · 57,2 Mo")).toBeTruthy();
    // A click on the header selects nothing.
    await app.user.click(app.screen.getAllByRole("columnheader")[0]);
    expect(selected()).toHaveLength(3);
  });

  it("opens an artist or an album with Ctrl and a click on its name (KAN-217)", async () => {
    const guest: TrackRow = [
      ...row({ title: "Invité", artist: "Ella; Louis", album: "Porgy", track: 2 }),
    ];
    guest[6] = "Louis; Chet";
    backend({
      tracks: [
        row({ title: "Duo", artist: "Ella; Louis", album: "Porgy", track: 1 }),
        guest,
        row({ title: "Solo", artist: "Ella", track: 2 }),
        row({ title: "Sans nom" }),
      ],
    });
    const app = await renderApp();
    await grid(app);
    const shown = () => app.screen.getByRole("heading", { level: 1 }).textContent;
    const selected = () =>
      app.screen
        .queryAllByRole("row", { selected: true })
        .map((r) => r.querySelector("[role=gridcell]")?.firstChild?.textContent);
    const named = (title: string, name: string) =>
      app.within(app.screen.getByRole("row", { name: new RegExp(title) })).getByText(name);
    const back = async () => {
      await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
      await grid(app);
    };
    // A click selects, on a name too; Ctrl held, the name says it is a link.
    await app.user.click(named("Solo", "Ella"));
    expect(selected()).toEqual(["Solo"]);
    const held = () => document.documentElement.hasAttribute("data-ctrl");
    await app.user.keyboard("{Control>}");
    expect(held()).toBe(true);
    await app.user.click(named("Duo", "Louis"));
    await app.user.keyboard("{/Control}");
    expect(held()).toBe(false);
    expect(shown()).toBe("Louis");
    // Back to the list, the rows chosen as they were.
    await back();
    expect(selected()).toEqual(["Solo"]);
    await app.user.keyboard("{Meta>}");
    await app.user.click(named("Duo", "Porgy"));
    await app.user.keyboard("{/Meta}");
    expect(shown()).toBe("Porgy");

    // In the tracks of the album too.
    await app.user.keyboard("{Control>}");
    await app.user.click(named("Invité", "Chet"));
    app.fireEvent.blur(window);
    expect(held()).toBe(false);
    await app.user.keyboard("{/Control}");
    expect(shown()).toBe("Chet");
    await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    await back();
    // Ctrl and a click elsewhere on the row: one more row chosen.
    await app.user.keyboard("{Control>}");
    await app.user.click(named("Sans nom", "Sans nom"));
    await app.user.keyboard("{/Control}");
    expect(selected()).toEqual(["Solo", "Sans nom"]);
  });

  it("moves and selects with the keyboard; letters are the player's", async () => {
    backend();
    const app = await renderApp();
    const table = await grid(app);
    const focused = () =>
      document
        .getElementById(table.getAttribute("aria-activedescendant") ?? "")
        ?.querySelector("[role=gridcell]")?.firstChild?.textContent;
    table.focus();
    await app.user.keyboard("{ArrowDown}");
    expect(focused()).toBe("Piste 2");
    await app.user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");
    expect(focused()).toBe("Piste 10");
    await app.user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    expect(app.screen.getAllByRole("row", { selected: true })).toHaveLength(3);
    await app.user.keyboard("{End}");
    expect(focused()).toBe("Broken");
    await app.user.keyboard("{Home}");
    expect(focused()).toBe("Piste 2");
    await app.user.keyboard("{PageDown}");
    expect(focused()).toBe("Broken");
    await app.user.keyboard("{PageUp}");
    expect(focused()).toBe("Piste 2");
    await app.user.keyboard("{Control>}a{/Control}");
    expect(app.screen.getAllByRole("row", { selected: true })).toHaveLength(8);
    // Ctrl+Espace takes the row out, then in; Space alone is the player's (KAN-180).
    await app.user.keyboard("{Control>} {/Control}");
    expect(app.screen.getAllByRole("row", { selected: true })).toHaveLength(7);
    await app.user.keyboard("{Control>} {/Control} ");
    expect(app.screen.getAllByRole("row", { selected: true })).toHaveLength(8);
    // No jump to a title typed: letters drive the player (KAN-75).
    await app.user.keyboard("ete");
    expect(focused()).toBe("Piste 2");
    // Other keys do nothing; nor do keys on a header button.
    await app.user.keyboard("{Alt>}x{/Alt}");
    expect(focused()).toBe("Piste 2");
    app.screen.getByRole("button", { name: "Titre" }).focus();
    await app.user.keyboard("{ArrowDown}");
    expect(focused()).toBe("Piste 2");
  });

  it("follows the window's height, scrolls to the focused row, keeps the first row on screen", async () => {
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
    const many = Array.from({ length: 300 }, (_, i) =>
      row({ title: `Song ${String(i).padStart(3, "0")}`, artist: "A", album: "B", track: i }),
    );
    backend({ tracks: many });
    const app = await renderApp();
    const table = await grid(app);
    Object.defineProperty(table, "clientHeight", { value: 280, configurable: true });
    app.act(() => {
      for (const observe of observers) observe();
    });
    table.focus();
    await app.user.keyboard("{End}");
    expect(table.scrollTop).toBeGreaterThan(7000);
    await app.user.keyboard("{Home}");
    expect(table.scrollTop).toBe(0);
    app.fireEvent.scroll(table, { target: { scrollTop: 280 } });
    expect(app.screen.getByRole("row", { name: /Song 010/ })).toBeTruthy();
    // A scan adds tracks above: the rows on screen stay.
    many.unshift(
      row({ title: "Aaa", artist: "A", album: "A" }),
      row({ title: "Aab", artist: "A", album: "A" }),
    );
    await app.act(() => emit("libraries-changed"));
    await app.waitFor(() => {
      expect(table.scrollTop).toBe(280 + 2 * ROW_HEIGHTS.airy.normal);
    });
    // No height known (a hidden window): a screenful anyway.
    Object.defineProperty(table, "clientHeight", { value: 0, configurable: true });
    app.act(() => {
      for (const observe of observers) observe();
    });
    expect(app.screen.getAllByRole("row").length).toBeGreaterThan(20);
  });
});

describe("Favourites and ratings", () => {
  const rowOf = (app: App, title: string) =>
    app.screen.getByRole("row", { name: new RegExp(title) });
  const marked = (calls: { cmd: string; args: InvokeArgs | undefined }[]) =>
    calls.filter((c) => c.cmd === "tracks_mark").map((c) => c.args);

  it("marks a track with its heart and its stars, the selection as it is", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await grid(app);
    const row = () => app.within(rowOf(app, "Andy"));
    const heart = () => row().getByRole("button", { name: "Favori" });
    expect(heart().getAttribute("aria-pressed")).toBe("false");
    await app.user.click(heart());
    expect(heart().getAttribute("aria-pressed")).toBe("true");
    expect(app.screen.queryAllByRole("row", { selected: true })).toHaveLength(0);
    await app.user.click(heart());
    expect(heart().getAttribute("aria-pressed")).toBe("false");

    const star = (n: string) => row().getByRole("button", { name: n });
    await app.user.click(star("3 étoiles"));
    expect(star("3 étoiles").getAttribute("aria-pressed")).toBe("true");
    expect(star("4 étoiles").getAttribute("aria-pressed")).toBe("false");
    // The same star again: no rating.
    await app.user.click(star("3 étoiles"));
    expect(star("1 étoile").getAttribute("aria-pressed")).toBe("false");
    const andy = Number(rowOf(app, "Andy").id.replace("track-", ""));
    expect(marked(calls)).toEqual([
      { ids: [andy], favorite: true, rating: null },
      { ids: [andy], favorite: false, rating: null },
      { ids: [andy], favorite: null, rating: 3 },
      { ids: [andy], favorite: null, rating: 0 },
    ]);
  });

  it("rates the selection with 0 to 5, else the track with the focus", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const table = await grid(app);
    table.focus();
    // Nothing selected, no focus: nothing rated.
    await app.user.keyboard("4");
    expect(marked(calls)).toEqual([]);

    await app.user.click(rowOf(app, "Andy"));
    await app.user.keyboard("{Shift>}{ArrowDown}{/Shift}4");
    const [first, second] = app.screen.getAllByRole("row", { selected: true }).map((r) => r.id);
    const stars = (id: string) =>
      (document.getElementById(id) as HTMLElement).querySelectorAll("[aria-pressed=true]").length;
    expect([stars(first), stars(second)]).toEqual([4, 4]);
    expect(marked(calls)).toHaveLength(1);

    // The focus alone, once unselected.
    await app.user.keyboard("{ArrowUp}{Control>} {/Control}0");
    expect(app.screen.queryAllByRole("row", { selected: true })).toHaveLength(0);
    expect([stars(first), stars(second)]).toEqual([0, 4]);
    // A digit with Ctrl is not a rating.
    await app.user.keyboard("{Control>}5{/Control}");
    expect(marked(calls)).toHaveLength(2);
  });

  it("makes the selection a favourite with F, and no longer once it all is (KAN-182)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const table = await grid(app);
    table.focus();
    // Nothing chosen and nothing playing: nothing marked.
    await app.user.keyboard("f");
    expect(marked(calls)).toEqual([]);
    await app.user.click(rowOf(app, "Andy"));
    await app.user.keyboard("f{Shift>}{ArrowDown}{/Shift}f");
    const ids = app.screen
      .getAllByRole("row", { selected: true })
      .map((r) => Number(r.id.replace("track-", "")));
    // Held, it is pressed once.
    app.fireEvent.keyDown(table, { key: "f", code: "KeyF", repeat: true });
    await app.user.keyboard("f");
    expect(marked(calls)).toEqual([
      { ids: ids.slice(0, 1), favorite: true, rating: null },
      { ids, favorite: true, rating: null },
      { ids, favorite: false, rating: null },
    ]);
  });

  it("plays the selection next with Ctrl+Enter, adds it to the queue with Shift+Enter (KAN-182)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const table = await grid(app);
    const added = () =>
      calls
        .filter((c) => c.cmd === "audio_add")
        .map((c) => c.args as { ids: number[]; mode: string })
        .map(({ ids, mode }) => ({ ids, mode }));
    table.focus();
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(added()).toEqual([]);
    await app.user.click(rowOf(app, "Andy"));
    await app.user.keyboard("{Shift>}{ArrowDown}{/Shift}{Control>}{Enter}{/Control}");
    const ids = app.screen
      .getAllByRole("row", { selected: true })
      .map((r) => Number(r.id.replace("track-", "")));
    await app.user.keyboard("{Shift>}{Enter}{/Shift}");
    await app.waitFor(() => {
      expect(added()).toEqual([
        { ids, mode: "next" },
        { ids, mode: "last" },
      ]);
    });
    // The menu says them.
    await app.user.keyboard("{Shift>}{F10}{/Shift}");
    const keyOf = (name: string) =>
      app.screen.getByRole("menuitem", { name }).querySelector("kbd")?.textContent;
    expect(keyOf("Lire ensuite")).toBe("Ctrl+Entrée");
    expect(keyOf("Ajouter à la file d'attente")).toBe("Maj+Entrée");
    expect(keyOf("Mettre les 2 morceaux à la corbeille…")).toBe("Suppr");
  });

  it("plays nothing next with another player, which takes them at its end (KAN-182)", async () => {
    const { calls } = backend({ windowsPlayer: true });
    const app = await renderApp();
    await grid(app);
    await app.user.click(rowOf(app, "Andy"));
    const plays = () => calls.filter((c) => /^(audio_add|tracks_play)$/.test(c.cmd));
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(plays()).toEqual([]);
    await app.user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(plays().map((c) => [c.cmd, (c.args as { enqueue: boolean }).enqueue])).toEqual([
      ["tracks_play", true],
    ]);
  });

  it("asks before the bin with Suppr, but for a track with no file (KAN-182)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const table = await grid(app);
    table.focus();
    await app.user.keyboard("{Delete}");
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await app.user.click(rowOf(app, "Gone"));
    await app.user.keyboard("{Delete}");
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await app.user.click(rowOf(app, "Andy"));
    // Still held from elsewhere: it asks nothing.
    app.fireEvent.keyDown(table, { key: "Delete", repeat: true });
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await app.user.keyboard("{Delete}");
    expect(app.screen.getByRole("alertdialog")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    expect(calls.filter((c) => c.cmd === "tracks_trash")).toEqual([]);
  });

  it("marks the tracks of the menu, and its stars take a rating away", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await grid(app);
    const menuOn = async (title: string) => {
      await app.user.pointer({ keys: "[MouseRight]", target: rowOf(app, title) });
      return app.within(app.screen.getByRole("menu"));
    };
    let menu = await menuOn("Andy");
    const heart = () => menu.getByRole("menuitemcheckbox", { name: "Favori" });
    expect(heart().ariaChecked).toBe("false");
    expect(heart().title).toBe("Ajouter aux favoris (F)");
    await app.user.click(heart());
    menu = await menuOn("Andy");
    expect(heart().ariaChecked).toBe("true");
    expect(heart().title).toBe("Retirer des favoris (F)");
    await app.user.click(heart());
    menu = await menuOn("Andy");
    await app.user.click(menu.getByRole("menuitemradio", { name: "4 étoiles" }));
    menu = await menuOn("Andy");
    expect(
      menu.getByRole("menuitemradio", { name: "4 étoiles" }).getAttribute("aria-checked"),
    ).toBe("true");
    await app.user.click(menu.getByRole("menuitemradio", { name: "4 étoiles" }));

    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf(app, "Yesterday"));
    await app.user.keyboard("{/Shift}");
    menu = await menuOn("Yesterday");
    await app.user.click(heart());
    menu = await menuOn("Yesterday");
    expect(heart().ariaChecked).toBe("true");
    // Two of the three only: neither.
    await app.user.click(rowOf(app, "Andy"));
    menu = await menuOn("Andy");
    await app.user.click(heart());
    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf(app, "Yesterday"));
    await app.user.keyboard("{/Shift}");
    menu = await menuOn("Yesterday");
    expect(heart().ariaChecked).toBe("mixed");
    // Different ratings: none checked, a star gives them all its rating.
    await app.user.click(rowOf(app, "Andy"));
    await app.user.keyboard("2");
    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf(app, "Yesterday"));
    await app.user.keyboard("{/Shift}");
    menu = await menuOn("Yesterday");
    expect(menu.queryAllByRole("menuitemradio", { checked: true })).toHaveLength(0);
    await app.user.click(menu.getByRole("menuitemradio", { name: "5 étoiles" }));
    const all = marked(calls);
    const last = all[all.length - 1] as { ids: number[]; rating: number };
    expect(last.ids).toHaveLength(3);
    expect(last.rating).toBe(5);
  });

  it("says when a mark was not kept, and shows the list as it is", async () => {
    let refused = true;
    backend({
      overrides: {
        tracks_mark: () =>
          refused ? refuse({ code: "database", message: "locked" })() : Promise.resolve(1),
      },
    });
    const app = await renderApp();
    await grid(app);
    const heart = () => app.within(rowOf(app, "Andy")).getByRole("button", { name: "Favori" });
    await app.user.click(heart());
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Favori ou note non enregistré : Erreur de la base de Kanade : locked",
    );
    await app.waitFor(() => {
      expect(heart().getAttribute("aria-pressed")).toBe("false");
    });
    refused = false;
    await app.user.click(heart());
    await app.waitFor(() => {
      expect(heart().getAttribute("aria-pressed")).toBe("true");
    });
  });
});

describe("Playing with a player (KAN-45)", () => {
  const played = (fields: Record<string, unknown> = {}) => ({
    launched: true,
    player: "VLC",
    online: 0,
    playlist: false,
    onlyFirst: false,
    fellBack: false,
    ...fields,
  });
  const plays = (calls: { cmd: string; args: InvokeArgs | undefined }[]) =>
    calls.filter((c) => c.cmd === "tracks_play").map((c) => c.args);
  const last = <T,>(list: T[]) => list[list.length - 1];
  const idOf = (app: App, title: string) =>
    Number(app.screen.getByRole("row", { name: new RegExp(title) }).id.replace("track-", ""));

  it("plays a row double-clicked, the selection with Enter, and from the menu", async () => {
    const { calls } = backend({
      windowsPlayer: true,
      overrides: { tracks_play: () => played(), track_open_with: () => null },
    });
    const app = await renderApp();
    const table = await grid(app);
    const rowOf = (title: string) => app.screen.getByRole("row", { name: new RegExp(title) });
    const andy = idOf(app, "Andy");
    await app.user.dblClick(rowOf("Andy"));
    expect(plays(calls)).toEqual([{ ids: [andy], enqueue: false, allowOnline: false }]);

    // A heart clicked twice plays nothing.
    await app.user.dblClick(app.within(rowOf("Andy")).getByRole("button", { name: "Favori" }));
    expect(plays(calls)).toHaveLength(1);

    await app.user.click(rowOf("Yesterday"));
    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf("Andy"));
    await app.user.keyboard("{/Shift}");
    table.focus();
    await app.user.keyboard("{Enter}");
    expect((plays(calls)[1] as { ids: number[] }).ids).toHaveLength(3);
    // The focus alone, once unselected: Enter plays it.
    await app.user.keyboard("{ArrowDown}{Control>} {/Control}{Enter}");
    expect((plays(calls)[2] as { ids: number[] }).ids).toHaveLength(1);
    // A double click away from the rows plays nothing.
    await app.user.dblClick(app.screen.getAllByRole("columnheader")[0]);
    expect(plays(calls)).toHaveLength(3);

    const menu = async () => {
      await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Yesterday") });
      return app.within(app.screen.getByRole("menu"));
    };
    await app.user.click((await menu()).getByRole("menuitem", { name: "Lire avec VLC" }));
    await app.user.click(
      (await menu()).getByRole("menuitem", { name: "Ajouter à la file de VLC" }),
    );
    expect(last(plays(calls))).toMatchObject({ enqueue: true });
    await menu();
    await chooseIn(app, "Fichier", "Ouvrir avec…");
    expect(calls.find((c) => c.cmd === "track_open_with")?.args).toEqual({
      id: idOf(app, "Yesterday"),
    });
  });

  it("asks before files only in the cloud, and says what a play did", async () => {
    const { calls } = backend({
      windowsPlayer: true,
      overrides: {
        tracks_play: (args) =>
          (args as { allowOnline: boolean }).allowOnline
            ? played({ onlyFirst: true })
            : played({ launched: false, online: 2, player: "" }),
      },
    });
    const app = await renderApp();
    await grid(app);
    const rowOf = (title: string) => app.screen.getByRole("row", { name: new RegExp(title) });
    await app.user.dblClick(rowOf("Andy"));
    const ask = await app.screen.findByRole("alertdialog", { name: "Fichiers sur OneDrive" });
    expect(ask.textContent).toContain("2 morceaux ne sont que sur OneDrive");
    await app.user.click(app.within(ask).getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await app.user.dblClick(rowOf("Andy"));
    await app.user.click(await app.screen.findByRole("button", { name: "Les lire" }));
    expect(await app.screen.findByText(/^Le lecteur de Windows ne lit qu'un morceau/)).toBeTruthy();
    expect(last(plays(calls))).toMatchObject({ allowOnline: true });
  });

  it("says why nothing played", async () => {
    backend({
      windowsPlayer: true,
      overrides: {
        tracks_play: refuse({ code: "file_gone", name: "Andy.flac" }),
        track_open_with: refuse({ code: "launch_failed", message: "refusé" }),
      },
    });
    const app = await renderApp();
    await grid(app);
    const rowOf = (title: string) => app.screen.getByRole("row", { name: new RegExp(title) });
    await app.user.dblClick(rowOf("Andy"));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Ce fichier n'est plus sur le disque : Andy.flac. Rien n'a été lancé.",
    );
    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Andy") });
    await chooseIn(app, "Fichier", "Ouvrir avec…");
    expect(await app.screen.findByText("Le lecteur n'a pas démarré : refusé")).toBeTruthy();
  });

  it("uses Kanade's own player when the players cannot be read", async () => {
    backend({ overrides: { players_list: refuse({ code: "database", message: "fermée" }) } });
    const app = await renderApp();
    const table = await grid(app);
    table.focus();
    // Nothing selected nor focused: Enter plays nothing.
    await app.user.keyboard("{Enter}");
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.screen.getByRole("row", { name: /Andy/ }),
    });
    const menu = app.within(app.screen.getByRole("menu"));
    expect(menu.getByRole("menuitem", { name: "Lire" })).toBeTruthy();
    expect((await openSubMenu(app, "Fichier")).textContent).toMatch(
      /Lire avec le lecteur de Windows/,
    );
  });
});

describe("« Lire » of the page (KAN-77)", () => {
  /** Tracks of each kind: library 3 is offline, the others are not. */
  const TRACKS = (): TrackRow[] => [
    row({ title: "Bravo", artist: "Abba" }),
    row({ title: "Alpha", artist: "Abba" }),
    row({ title: "Delta", artist: "Blur", library: 3 }),
    row({ title: "Echo", artist: "Blur", status: 2 }),
    row({ title: "Foxtrot", artist: "Blur", status: 1 }),
    row({ title: "Golf", artist: "Cure" }),
  ];
  const idOf = (tracks: TrackRow[], title: string) => tracks.find((r) => r[5] === title)?.[0] ?? -1;
  const sent = (calls: { cmd: string; args: InvokeArgs | undefined }[], cmd: string) =>
    calls.filter((c) => c.cmd === cmd).map((c) => c.args);

  it("plays what the page shows, in its order, but the tracks that cannot play", async () => {
    const tracks = TRACKS();
    const { calls } = backend({ tracks });
    const app = await renderApp();
    await grid(app);
    expect(titles(app)).toEqual(["Bravo", "Alpha", "Delta", "Echo", "Foxtrot", "Golf"]);
    await app.user.click(app.screen.getByRole("button", { name: "Lire « Toute la musique »" }));
    // Neither the offline library's, nor a file gone, nor an unreadable one;
    // said to come from all the music (KAN-96).
    expect(sent(calls, "audio_add")).toEqual([
      {
        ids: ["Bravo", "Alpha", "Golf"].map((t) => idOf(tracks, t)),
        // No track to start with: the player draws one when shuffled (KAN-123).
        start: null,
        mode: "play",
        allowOnline: false,
        origin: { kind: "library", id: null },
      },
    ]);

    // Sorted by title: in that order.
    await app.user.click(app.screen.getByRole("button", { name: "Titre" }));
    await app.user.click(app.screen.getByRole("button", { name: "Lire « Toute la musique »" }));
    expect((sent(calls, "audio_add")[1] as { ids: number[] }).ids).toEqual(
      ["Alpha", "Bravo", "Golf"].map((t) => idOf(tracks, t)),
    );

    // A search: what it found, from the other tabs too.
    await app.user.type(app.screen.getByRole("searchbox", { name: /^Rechercher/ }), "golf");
    await app.waitFor(() => {
      expect(titles(app)).toEqual(["Golf"]);
    });
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    await app.user.click(app.screen.getByRole("button", { name: "Lire les morceaux trouvés" }));
    expect((sent(calls, "audio_add")[2] as { ids: number[] }).ids).toEqual([idOf(tracks, "Golf")]);

    // A library offline: nothing it can play.
    const side = app.within(app.screen.getByRole("navigation", { name: "Bibliothèques suivies" }));
    await app.user.click(side.getByRole("button", { name: /^Disque externe/ }));
    await app.user.clear(app.screen.getByRole("searchbox", { name: /^Rechercher/ }));
    const external = await app.screen.findByRole("button", { name: "Lire « Disque externe »" });
    expect(external).toHaveProperty("disabled", true);
  });

  it("gives the list to the player chosen, and is not there without a track", async () => {
    const tracks = TRACKS();
    const { calls } = backend({
      tracks,
      windowsPlayer: true,
      overrides: {
        tracks_play: () => ({
          launched: true,
          player: "VLC",
          online: 0,
          playlist: false,
          onlyFirst: false,
          fellBack: false,
        }),
      },
    });
    const app = await renderApp();
    await grid(app);
    await app.user.click(app.screen.getByRole("button", { name: "Lire « Toute la musique »" }));
    expect(sent(calls, "tracks_play")).toEqual([
      {
        ids: ["Bravo", "Alpha", "Golf"].map((t) => idOf(tracks, t)),
        enqueue: false,
        allowOnline: false,
      },
    ]);
    // A library without a track yet: nothing to play, no button.
    const side = app.within(app.screen.getByRole("navigation", { name: "Bibliothèques suivies" }));
    await app.user.click(side.getByRole("button", { name: /^OneDrive/ }));
    expect(await app.screen.findByText("Aucun morceau pour l'instant.")).toBeTruthy();
    expect(app.screen.queryByRole("button", { name: /^Lire « / })).toBeNull();
  });
});

/**
 * jsdom lays nothing out: here a track menu is 240 px wide and 20 px an
 * item tall. Gives back a function that ends it.
 */
function measureMenus() {
  const items = (menu: Element) => menu.querySelectorAll(ITEMS).length;
  const width = vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function (
    this: Element,
  ) {
    return this.classList.contains("track-menu") ? 240 : 0;
  });
  const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (
    this: Element,
  ) {
    return this.classList.contains("track-menu") ? 20 * items(this) : 0;
  });
  return {
    heightOf: (menu: Element) => 20 * items(menu),
    end: () => {
      width.mockRestore();
      height.mockRestore();
    },
  };
}

const ITEMS = "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]";

describe("Track menu", () => {
  it("opens at the pointer, on the page itself, and stays in the window (KAN-136)", async () => {
    backend();
    const app = await renderApp();
    await grid(app);
    expect([window.innerWidth, window.innerHeight]).toEqual([1024, 768]);
    const sizes = measureMenus();
    try {
      const row = app.screen.getByRole("row", { name: /Andy/ });
      const placeOf = (menu: HTMLElement) => [
        menu.style.left,
        menu.style.top,
        menu.style.maxHeight,
      ];
      await app.user.pointer({
        keys: "[MouseRight]",
        target: row,
        coords: { clientX: 40, clientY: 100 },
      });
      let menu = app.screen.getByRole("menu");
      // Out of the columns, whose glass would place it from their own corner.
      expect(menu.parentElement).toBe(document.body);
      expect(placeOf(menu)).toEqual(["40px", "100px", "752px"]);
      expect(menu.style.maxWidth).toBe("1008px");
      await app.user.keyboard("{Escape}");

      // Low and right in the window: above the pointer and to its left.
      await app.user.pointer({
        keys: "[MouseRight]",
        target: row,
        coords: { clientX: 1000, clientY: 700 },
      });
      menu = app.screen.getByRole("menu");
      const tall = sizes.heightOf(menu);
      expect(placeOf(menu)).toEqual(["760px", `${String(700 - tall)}px`, "752px"]);
      // What it holds changes its size: placed again, its bottom still at the pointer.
      await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
      menu = app.screen.getByRole("menu");
      const short = sizes.heightOf(menu);
      expect(short).toBeLessThan(tall);
      expect(menu.style.top).toBe(`${String(700 - short)}px`);

      // The window changing size: placed again in it, the pointer now under its bottom.
      vi.stubGlobal("innerHeight", 600);
      app.fireEvent(window, new Event("resize"));
      menu = app.screen.getByRole("menu");
      expect([menu.style.top, menu.style.maxHeight]).toEqual([`${String(600 - short)}px`, "584px"]);
    } finally {
      sizes.end();
    }
  });

  it("is placed from the window's corner over a background too (KAN-136)", async () => {
    // The real stylesheets: Shibuya's street is a background, and the
    // columns are glass over it.
    const sheets = [appCss, themesCss].map((text) => {
      const style = document.createElement("style");
      style.textContent = text;
      return document.head.appendChild(style);
    });
    const root = document.documentElement;
    try {
      const shibuya = { ...DEFAULT_APPEARANCE, ...choosePalette(DEFAULT_APPEARANCE, "shibuya") };
      backend({ overrides: { appearance_get: () => shibuya } });
      const app = await renderApp();
      await grid(app);
      await app.waitFor(() => {
        expect(root.dataset.backdrop).toBe("");
      });
      const column = document.querySelector(".center-column");
      expect(column && getComputedStyle(column).backdropFilter).toContain("blur");

      await app.user.pointer({
        keys: "[MouseRight]",
        target: app.screen.getByRole("row", { name: /Andy/ }),
      });
      const menu = app.screen.getByRole("menu");
      // Nothing around it makes itself the corner a fixed menu is placed from.
      for (let around = menu.parentElement; around; around = around.parentElement) {
        const style = getComputedStyle(around);
        for (const value of [style.backdropFilter, style.filter, style.transform]) {
          expect(["", "none"], around.className || around.tagName).toContain(value);
        }
      }
    } finally {
      for (const sheet of sheets) sheet.remove();
      for (const name of root.getAttributeNames()) root.removeAttribute(name);
    }
  });

  it("copies the paths and shows a track in the Explorer", async () => {
    const { calls } = backend({ overrides: { track_reveal: () => null } });
    const app = await renderApp();
    await grid(app);
    const rowOf = (title: string) => app.screen.getByRole("row", { name: new RegExp(title) });
    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Andy") });
    // First, Kanade's own player (KAN-8).
    expect(document.activeElement?.textContent).toBe("Lire");
    await chooseIn(app, "Fichier", "Copier le chemin");
    expect(await navigator.clipboard.readText()).toBe("D:\\Musique\\Andy.flac");
    expect(app.screen.queryByRole("menu")).toBeNull();

    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf("Yesterday"));
    await app.user.keyboard("{/Shift}");
    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Yesterday") });
    await chooseIn(app, "Fichier", "Copier les 3 chemins");
    expect((await navigator.clipboard.readText()).split("\r\n")).toHaveLength(3);

    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Andy") });
    await chooseIn(app, "Fichier", "Afficher dans l'Explorateur");
    expect(calls.filter((c) => c.cmd === "track_reveal")).toHaveLength(1);
    expect(app.screen.queryByRole("menu")).toBeNull();
  });

  it("opens from the keyboard, moves with the arrows, closes with Échap or a click away", async () => {
    backend();
    const app = await renderApp();
    const table = await grid(app);
    table.focus();
    await app.user.keyboard("{Shift>}{F10}{/Shift}");
    expect(app.screen.getByRole("menu")).toBeTruthy();
    expect(app.screen.getAllByRole("row", { selected: true })).toHaveLength(1);
    await app.user.keyboard("{ArrowUp}");
    expect(document.activeElement?.textContent).toBe("Mettre à la corbeille…Suppr");
    await app.user.keyboard("{ArrowUp}{ArrowUp}");
    expect(document.activeElement?.textContent).toBe("Fichier");
    // Into it, and back on it.
    await app.user.keyboard("{ArrowRight}");
    expect(document.activeElement?.textContent).toBe("Afficher dans l'Explorateur");
    await app.user.keyboard("{Escape}");
    expect(document.activeElement?.textContent).toBe("Fichier");
    // Up past the cover and the tags, then right, along the heart and the stars.
    await app.user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    expect(document.activeElement?.textContent).toBe("Favori");
    await app.user.keyboard("{ArrowRight}{ArrowRight}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("2 étoiles");
    await app.user.keyboard("{ArrowLeft}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("1 étoile");
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(table);

    await app.user.keyboard("{ArrowDown}{ContextMenu}");
    expect(app.screen.getByRole("menu")).toBeTruthy();
    await app.user.keyboard("x");
    expect(app.screen.getByRole("menu")).toBeTruthy();
    await app.user.click(app.screen.getByRole("menu"));
    expect(app.screen.getByRole("menu")).toBeTruthy();
    await app.user.click(app.screen.getByRole("heading", { level: 1 }));
    expect(app.screen.queryByRole("menu")).toBeNull();
    await app.user.keyboard("{Tab}");
    // A right click away from the rows opens nothing.
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.screen.getAllByRole("columnheader")[0],
    });
    expect(app.screen.queryByRole("menu")).toBeNull();
  });

  it("leaves out the folder of a track once asked, not its library's own (KAN-43)", async () => {
    const { calls } = backend({
      tracks: [
        inFolder(row({ title: "Yesterday", artist: "The Beatles" }), String.raw`The Beatles\Help!`),
        row({ title: "Racine" }),
      ],
      overrides: { track_exclude_folder: () => null },
    });
    const app = await renderApp();
    await grid(app);
    const rowOf = (title: string) => app.screen.getByRole("row", { name: new RegExp(title) });
    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Racine") });
    expect((await openSubMenu(app, "Fichier")).textContent).not.toMatch(/Exclure/);
    await app.user.keyboard("{Escape}{Escape}");

    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Yesterday") });
    // Not at the root: the track's folder.
    await chooseIn(app, "Fichier", "Exclure le dossier « Help! »…");
    // Asked in a window, in place of the menu.
    expect(app.screen.queryByRole("menu")).toBeNull();
    const question = { name: "Exclure le dossier « Help! » ?" };
    app.screen.getByRole("alertdialog", question);
    expect(document.activeElement?.textContent).toBe("Annuler");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    expect(app.screen.queryByRole("menu")).toBeNull();

    await app.user.pointer({ keys: "[MouseRight]", target: rowOf("Yesterday") });
    await chooseIn(app, "Fichier", /^Exclure le dossier/);
    const ask = app.within(app.screen.getByRole("alertdialog", question));
    await app.user.click(ask.getByText(/sans qu'aucun fichier soit touché/));
    await app.user.click(ask.getByRole("button", { name: "Exclure" }));
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    expect(app.screen.queryByRole("menu")).toBeNull();
    const yesterday = calls.find((c) => c.cmd === "track_exclude_folder");
    expect(yesterday?.args).toEqual({ id: Number(rowOf("Yesterday").id.replace("track-", "")) });
  });

  it("says why a folder could not be left out", async () => {
    backend({
      tracks: [inFolder(row({ title: "Andy" }), "Rita")],
      overrides: { track_exclude_folder: refuse({ code: "track_not_found" }) },
    });
    const app = await renderApp();
    await grid(app);
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.screen.getByRole("row", { name: /Andy/ }),
    });
    await chooseIn(app, "Fichier", /^Exclure le dossier/);
    await app.user.click(app.screen.getByRole("button", { name: "Exclure" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Ce morceau n'est plus dans Kanade.",
    );
  });

  it("says why a track cannot be shown or copied", async () => {
    backend({ overrides: { track_reveal: refuse({ code: "track_not_found" }) } });
    const app = await renderApp();
    await grid(app);
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.screen.getByRole("row", { name: /Andy/ }),
    });
    await chooseIn(app, "Fichier", "Afficher dans l'Explorateur");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Ce morceau n'est plus dans Kanade.",
    );
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await chooseIn(app, "Fichier", "Copier le chemin");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Impossible de copier : Error: denied",
    );
    vi.restoreAllMocks();
  });
});
