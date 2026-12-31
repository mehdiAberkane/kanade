// @vitest-environment jsdom
// The Statistiques page (KAN-36) as a user meets it: the whole App, the
// fake libraries of the preview, and tracks made by hand, so that each test
// knows the figures.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { NO_HISTORY, type History } from "../lib/listening";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;
let nextId = 1;

/** A present track of library `library` (1 Musique, 2 OneDrive). */
function row(
  fields: {
    library?: number;
    folder?: string;
    artist?: string;
    album?: string | null;
    genre?: string | null;
    year?: number | null;
    format?: string;
    bitrate?: number;
    size?: number;
    status?: number;
    favorite?: boolean;
    rating?: number;
    plays?: number;
    playedMs?: number | null;
    added?: number | null;
  } = {},
): TrackRow {
  const id = nextId++;
  const library = fields.library ?? 1;
  const root = library === 1 ? "D:\\Musique" : "C:\\Users\\you\\OneDrive\\Musique";
  return [
    id,
    library,
    fields.status ?? 0,
    null,
    // An empty folder: right in the library's folder.
    [root, fields.folder ?? "Album", `${String(id)}.flac`].filter(Boolean).join("\\"),
    `Titre ${String(id)}`,
    fields.artist ?? "Miles Davis",
    null,
    fields.album === undefined ? "Kind of Blue" : fields.album,
    id,
    null,
    fields.year === undefined ? 1959 : fields.year,
    fields.genre === undefined ? "Jazz" : fields.genre,
    fields.format ?? "FLAC",
    300_000,
    fields.bitrate ?? 900,
    fields.size ?? 30_000_000,
    fields.added === undefined ? Date.now() - 86_400_000 : fields.added,
    1,
    true,
    false,
    fields.favorite ?? false,
    fields.rating ?? 0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    fields.plays ?? 0,
    fields.playedMs ?? null,
    0,
  ];
}

const SAMPLE = (): TrackRow[] => [
  row({ favorite: true, rating: 5 }),
  row(),
  row({
    artist: "AC/DC",
    album: "Highway",
    folder: "Rock\\Highway",
    genre: "Rock",
    year: 1979,
    format: "MP3",
    bitrate: 320,
    size: 8_000_000,
  }),
  row({ library: 2, artist: "Air", album: "Moon Safari", genre: null, year: null }),
  row({ status: 2 }),
];

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(tracks: TrackRow[] = SAMPLE(), overrides: Record<string, Override> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd] as Override | undefined;
      if (override) return override(args);
      if (cmd === "tracks_list") return tracks;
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

async function openStats() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const user = userEvent.setup();
  await user.click(rtl.screen.getByRole("button", { name: "Statistiques" }));
  return { ...rtl, user };
}

type App = Awaited<ReturnType<typeof openStats>>;

/** The summary card, once the figures are worked out. */
async function summary(app: App) {
  return (await app.screen.findByRole("img", { name: /^Résumé/ })).getAttribute("aria-label");
}

const list = (app: App, name: string) =>
  app
    .within(app.screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

beforeEach(() => {
  nextId = 1;
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.doUnmock("../lib/summaryImage");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Statistiques page", () => {
  it("shows the figures of all the music, then of one library", async () => {
    backend();
    const app = await openStats();
    // The file gone is not counted.
    expect(await summary(app)).toBe("Résumé : 4 morceaux, 20:00");
    expect(app.screen.getByText(/^1 fichier introuvable n'est pas compté/)).toBeTruthy();
    expect(list(app, "Morceaux par format")).toEqual([
      "FLAC3 morceaux · 15:00 · 85,8 Mo",
      "MP31 morceau · 5:00 · 7,6 Mo",
    ]);
    expect(list(app, "Morceaux par genre").map((g) => g.split(" ")[0])).toEqual([
      "Jazz2",
      "Rock1",
      "Sans",
    ]);
    expect(list(app, "Morceaux par décennie")[0]).toMatch(/^Années 19502 morceaux/);
    expect(list(app, "Artistes les plus représentés")[0]).toBe("1. Miles Davis2 morceaux");
    expect(list(app, "Favoris et notes")[0]).toBe("Favoris1 morceau");
    expect(
      app.screen.getByRole("img", { name: /^Morceaux par année, de 1959 à 1979/ }),
    ).toBeTruthy();
    expect(app.screen.getByRole("img", { name: /^Morceaux ajoutés par mois/ })).toBeTruthy();

    await app.user.selectOptions(app.screen.getByRole("combobox", { name: "Bibliothèque" }), "2");
    await app.waitFor(async () => {
      expect(await summary(app)).toBe("Résumé : 1 morceau, 5:00");
    });
    expect(list(app, "Place par dossier")).toEqual(["Album28,6 Mo · 1 morceau"]);
    await app.user.click(
      app
        .within(app.screen.getByRole("list", { name: "Place par dossier" }))
        .getByRole("button", { name: "Album" }),
    );
    expect(app.screen.getByRole("navigation", { name: "Dossier montré" }).textContent).toBe(
      "Bibliothèque › Album",
    );
    await app.user.selectOptions(app.screen.getByRole("combobox", { name: "Bibliothèque" }), "");
    await app.waitFor(async () => {
      expect(await summary(app)).toBe("Résumé : 4 morceaux, 20:00");
    });
  });

  it("opens the list of a genre, a format or the favourites, found again as it was", async () => {
    backend();
    const app = await openStats();
    await summary(app);
    await app.user.click(app.screen.getByRole("button", { name: "Rock" }));
    const chips = await app.screen.findByRole("list", { name: "Filtres actifs" });
    expect(
      app
        .within(chips)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Rock ×"]);

    await app.user.click(app.screen.getByRole("button", { name: "Statistiques" }));
    await summary(app);
    await app.user.click(app.screen.getByRole("button", { name: "Favoris" }));
    expect(await app.screen.findByRole("list", { name: "Filtres actifs" })).toBeTruthy();
    // From the top bar, the list as it was left (KAN-167), then its filter let go.
    await app.user.click(app.screen.getByRole("button", { name: "Bibliothèques" }));
    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    const kept = await app.screen.findByRole("list", { name: "Filtres actifs" });
    await app.user.click(app.within(kept).getByRole("button"));
    await app.screen.findByRole("grid");
    expect(app.screen.queryByRole("list", { name: "Filtres actifs" })).toBeNull();

    await app.user.click(app.screen.getByRole("button", { name: "Statistiques" }));
    await summary(app);
    for (const name of [
      "FLAC",
      "Sans perte",
      "Avec perte",
      "Années 1970",
      "Sans pochette dans les tags",
      "Tags incomplets",
    ]) {
      await app.user.click(app.screen.getByRole("button", { name }));
      expect(await app.screen.findByRole("list", { name: "Filtres actifs" })).toBeTruthy();
      await app.user.click(app.screen.getByRole("button", { name: "Statistiques" }));
      await summary(app);
    }
  });

  it("weighs the folders, library by library, then inside", async () => {
    backend();
    const app = await openStats();
    await summary(app);
    expect(list(app, "Place par dossier")).toEqual([
      "Musique64,8 Mo · 3 morceaux",
      "OneDrive28,6 Mo · 1 morceau",
    ]);
    const folder = (name: string) =>
      app.within(app.screen.getByRole("list", { name: "Place par dossier" })).getByRole("button", {
        name,
      });
    await app.user.click(folder("Musique"));
    expect(list(app, "Place par dossier")).toEqual([
      "Album57,2 Mo · 2 morceaux",
      "Rock7,6 Mo · 1 morceau",
    ]);
    await app.user.click(folder("Rock"));
    expect(list(app, "Place par dossier")).toEqual(["Highway7,6 Mo · 1 morceau"]);
    const path = app.within(app.screen.getByRole("navigation", { name: "Dossier montré" }));
    expect(path.getByText("Rock").getAttribute("aria-current")).toBe("location");
    await app.user.click(path.getByRole("button", { name: "Musique" }));
    expect(list(app, "Place par dossier")).toHaveLength(2);
    await app.user.click(path.getByRole("button", { name: "Toute la musique" }));
    expect(list(app, "Place par dossier")[0]).toMatch(/^Musique/);
  });

  it("copies the summary, and saves it as text or as a picture", async () => {
    vi.doMock("../lib/summaryImage", () => ({
      summaryPng: () => Promise.resolve(new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
    }));
    const { calls } = backend();
    const app = await openStats();
    await summary(app);
    await app.user.click(app.screen.getByRole("button", { name: "Copier le résumé" }));
    expect((await app.screen.findByRole("status")).textContent).toBe("Résumé copié.");
    expect(await navigator.clipboard.readText()).toMatch(
      /^Kanade : statistiques de « Toute la musique »/,
    );

    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en texte…" }));
    expect(await app.screen.findByText("Résumé enregistré.")).toBeTruthy();
    const text = calls.find((c) => c.cmd === "stats_save_text")?.args as { text: string };
    expect(text.text).toContain("4 morceaux, 3 albums, 3 artistes");

    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en image…" }));
    expect(await app.screen.findByText("Image enregistrée.")).toBeTruthy();
    const image = calls.find((c) => c.cmd === "stats_save_image")?.args;
    expect([...(image as Uint8Array)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("says nothing when a dialog is closed, and why a picture was not drawn", async () => {
    let drawn = true;
    vi.doMock("../lib/summaryImage", () => ({
      summaryPng: () =>
        drawn
          ? Promise.resolve(new Uint8Array([0x89]))
          : Promise.reject(new Error("Impossible de dessiner l'image du résumé.")),
    }));
    // No file gone, and the settings not read: « feat. » grouped.
    backend(SAMPLE().slice(0, 4), {
      stats_save_text: () => false,
      stats_save_image: () => false,
      settings_get: refuse({ code: "database", message: "locked" }),
    });
    const app = await openStats();
    await summary(app);
    expect(app.screen.queryByText(/introuvable/)).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en texte…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en image…" }));
    expect(app.screen.queryByRole("status")).toBeNull();
    drawn = false;
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en image…" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Impossible de dessiner l'image du résumé.",
    );
  });

  it("puts the genres beyond twelve together, and has no ranking of albums without any", async () => {
    backend([
      ...Array.from({ length: 14 }, (_, i) => row({ genre: `Genre ${String(i)}`, album: null })),
      row({ folder: "", album: null }),
    ]);
    const app = await openStats();
    await summary(app);
    const genres = app.within(app.screen.getByRole("list", { name: "Morceaux par genre" }));
    // « Autres genres » opens nothing: no filter tells them.
    expect(genres.getByText("Autres genres (3)").tagName).toBe("SPAN");
    expect(app.screen.queryByRole("heading", { name: "Albums les plus longs" })).toBeNull();
    const musique = app
      .within(app.screen.getByRole("list", { name: "Place par dossier" }))
      .getByRole("button", { name: "Musique" });
    await app.user.click(musique);
    expect(list(app, "Place par dossier")).toContain("Fichiers ici28,6 Mo · 1 morceau");
  });

  it("says how many tracks were added before the chart's months, or at a date not known", async () => {
    backend([row(), row({ added: null })]);
    const app = await openStats();
    await summary(app);
    expect(app.screen.getByText("Avant, ou à une date inconnue : 1 morceau.")).toBeTruthy();
  });

  it("tells a summary refused by the Rust side", async () => {
    backend(SAMPLE(), { stats_save_text: refuse({ code: "not_a_summary" }) });
    const app = await openStats();
    await summary(app);
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en texte…" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Kanade ne peut pas enregistrer ce contenu : il n'est pas celui qu'il attend.",
    );
  });

  it("has nothing to count without tracks, and says when they cannot be read", async () => {
    backend([]);
    const app = await openStats();
    expect(await app.screen.findByText(/^Rien à compter/)).toBeTruthy();
    // One library only: no choice of library.
    app.cleanup();

    backend(SAMPLE(), { tracks_list: refuse({ code: "database", message: "locked" }) });
    const again = await openStats();
    expect((await again.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : locked",
    );
  });
});

describe("Statistiques page, the listens (KAN-50)", () => {
  const HOUR = 3_600_000;
  /** On the PC's clock: `day` of `month` (0 for January) of `year`, at `hour`. */
  const at = (year: number, month: number, day: number, hour: number) =>
    new Date(year, month, day, hour).getTime();
  /**
   * So What in 2025, in June and today; Highway on 1 December; Freddie
   * Freeloader today. 30 min played in 2025, 44 min in 2026.
   */
  const HISTORY: History = {
    texts: ["", "So What", "Miles Davis", "Kind of Blue", "Highway", "AC/DC", "Freddie Freeloader"],
    listens: [
      [at(2025, 11, 20, 10), 1, 1, 2, 0, 3],
      [at(2026, 5, 1, 10), 1, 1, 2, 0, 3],
      [at(2026, 11, 1, 10), 3, 4, 5, 0, 4],
      [at(2026, 11, 6, 9), 1, 1, 2, 0, 3],
      [at(2026, 11, 6, 10), 2, 6, 2, 0, 3],
    ],
    hours: [
      [at(2025, 11, 20, 10) / HOUR, 30 * 60_000],
      [at(2026, 5, 1, 10) / HOUR, 20 * 60_000],
      [at(2026, 11, 1, 10) / HOUR, 5 * 60_000],
      [at(2026, 11, 6, 9) / HOUR, 10 * 60_000],
      [at(2026, 11, 6, 10) / HOUR, 9 * 60_000],
    ],
  };
  /** The first track a favourite never played; the second played this week. */
  const TRACKS = () => [
    row({ favorite: true }),
    row({ plays: 3, playedMs: at(2026, 11, 5, 20) }),
    ...SAMPLE().slice(2),
  ];

  beforeEach(() => {
    // Sunday 6 December 2026, 15:00: only the date is fixed, not the timers.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 6, 15) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function openListens(app: App) {
    await app.user.click(app.screen.getByRole("tab", { name: "Écoutes" }));
  }

  /** The time played: today, this week… */
  const figures = () =>
    [...document.querySelectorAll(".stats-figures div")].map((d) => d.textContent);

  it("shows the time played, the most played, the year's review and the collection", async () => {
    backend(TRACKS(), { listening_history: () => HISTORY });
    const app = await openStats();
    await summary(app);
    // The library's choice is for the collection only.
    expect(app.screen.getByRole("combobox", { name: "Bibliothèque" })).toBeTruthy();
    await openListens(app);
    expect(app.screen.queryByRole("combobox", { name: "Bibliothèque" })).toBeNull();
    expect(
      (await app.screen.findByRole("img", { name: /^Bilan/ })).getAttribute("aria-label"),
    ).toBe("Bilan 2026 : 44 min, 4 écoutes");
    expect(figures()).toEqual([
      "Aujourd'hui19 min",
      "Cette semaine24 min",
      "Ce mois-ci24 min",
      "Cette année44 min",
      "En tout1 h 14 min",
    ]);
    expect(
      app.screen.getByRole("img", { name: /^Temps écouté par jour/ }).querySelectorAll("rect"),
    ).toHaveLength(30);
    await app.user.selectOptions(
      app.screen.getByRole("combobox", { name: "Temps écouté" }),
      "weeks",
    );
    expect(app.screen.getByRole("img", { name: /^Temps écouté par semaine/ })).toBeTruthy();
    expect(
      app.screen.getByRole("img", { name: /^Temps écouté par semaine/ }).querySelector("title")
        ?.textContent,
    ).toMatch(/^Semaine du lundi/);
    await app.user.selectOptions(
      app.screen.getByRole("combobox", { name: "Temps écouté" }),
      "months",
    );
    expect(app.screen.getByRole("img", { name: /^Temps écouté par mois/ })).toBeTruthy();

    // The last 30 days: three listens, equal, the latest first.
    expect(app.screen.getByText("3 écoutes sur cette période.")).toBeTruthy();
    expect(list(app, "Morceaux")).toEqual([
      "1. Freddie Freeloader (Miles Davis)1 écoute",
      "2. So What (Miles Davis)1 écoute",
      "3. Highway (AC/DC)1 écoute",
    ]);
    expect(list(app, "Artistes")).toEqual(["1. Miles Davis2 écoutes", "2. AC/DC1 écoute"]);
    expect(list(app, "Albums")[0]).toBe("1. Kind of Blue (Miles Davis)2 écoutes");
    await app.user.selectOptions(app.screen.getByRole("combobox", { name: "Période" }), "all");
    expect(list(app, "Morceaux")[0]).toBe("1. So What (Miles Davis)3 écoutes");
    await app.user.selectOptions(app.screen.getByRole("combobox", { name: "Période" }), "week");
    expect(app.screen.getByText("3 écoutes sur cette période.")).toBeTruthy();

    // The review of 2026, compared with 2025.
    const review = app.within(app.screen.getByRole("region", { name: "Bilan 2026" }));
    expect(review.getByText("Temps écouté").nextElementSibling?.textContent).toBe(
      "44 min (+ 14 min par rapport à 2025)",
    );
    expect(review.getByText("Découvertes").nextElementSibling?.textContent).toBe("2");
    expect(review.getByText("Jour le plus écouté").nextElementSibling?.textContent).toBe(
      "lundi 1 juin 2026 (20 min)",
    );
    expect(list(app, "Morceaux les plus écoutés")[0]).toBe("1. So What (Miles Davis)2 écoutes");
    expect(list(app, "Temps écouté par mois en 2026")[5]).toBe("juin20 min");
    // 2025: nothing before it to compare.
    await app.user.selectOptions(
      app.screen.getByRole("combobox", { name: "Bilan de l'année" }),
      "2025",
    );
    expect(app.screen.getByRole("img", { name: /^Bilan/ }).getAttribute("aria-label")).toBe(
      "Bilan 2025 : 30 min, 1 écoute",
    );
    expect(
      app.within(app.screen.getByRole("region", { name: "Bilan 2025" })).getByText("Temps écouté")
        .nextElementSibling?.textContent,
    ).toBe("30 min");

    // The collection: the file gone is not counted.
    expect(list(app, "Morceaux écoutés")).toEqual([
      "Jamais écoutés3 morceaux · 75 %",
      "Déjà écoutés1 morceau · 25 %",
    ]);
    expect(list(app, "Favoris à redécouvrir")).toEqual(["Titre 1 (Miles Davis)jamais écouté"]);
    await app.user.click(app.screen.getByRole("button", { name: "Jamais écoutés" }));
    const chips = await app.screen.findByRole("list", { name: "Filtres actifs" });
    expect(
      app
        .within(chips)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Jamais écoutés ×"]);
    await app.user.click(app.screen.getByRole("button", { name: "Statistiques" }));
    await openListens(app);
    await app.user.click(await app.screen.findByRole("button", { name: "Voir les favoris" }));
    expect(
      app
        .within(await app.screen.findByRole("list", { name: "Filtres actifs" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Favoris ×"]);
  });

  it("goes from one tab to the other with the arrows", async () => {
    backend(TRACKS(), { listening_history: () => HISTORY });
    const app = await openStats();
    await summary(app);
    const tab = (name: string) => app.screen.getByRole("tab", { name });
    tab("Collection").focus();
    await app.user.keyboard("{ArrowRight}");
    expect(tab("Écoutes").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Écoutes"));
    await app.screen.findByRole("img", { name: /^Bilan/ });
    await app.user.keyboard("{ArrowRight}");
    expect(tab("Collection").getAttribute("aria-selected")).toBe("true");
    await app.user.keyboard("{ArrowLeft}");
    expect(tab("Écoutes").getAttribute("aria-selected")).toBe("true");
    // Another key: the tab stays.
    await app.user.keyboard("{Enter}");
    expect(tab("Écoutes").getAttribute("aria-selected")).toBe("true");
  });

  it("copies the year's review, and saves it as text or as a picture", async () => {
    vi.doMock("../lib/summaryImage", () => ({
      summaryPng: () => Promise.resolve(new Uint8Array([0x89, 0x50])),
    }));
    // A long title is cut on the card.
    const long = "Freddie Freeloader, the long take of the session";
    const { calls } = backend(TRACKS(), {
      listening_history: () => ({
        ...HISTORY,
        texts: HISTORY.texts.map((t) => (t === "Freddie Freeloader" ? long : t)),
      }),
    });
    const app = await openStats();
    await openListens(app);
    const card = await app.screen.findByRole("img", { name: /^Bilan/ });
    expect(card.textContent).toContain("2. Freddie Freeloader, the long take of the…3.");
    await app.user.click(app.screen.getByRole("button", { name: "Copier le résumé" }));
    expect((await app.screen.findByRole("status")).textContent).toBe("Résumé copié.");
    const copied = await navigator.clipboard.readText();
    expect(copied).toMatch(/^Kanade : écoutes\r\n6 décembre 2026/);
    expect(copied).toContain("Bilan 2026");
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en texte…" }));
    expect(await app.screen.findByText("Résumé enregistré.")).toBeTruthy();
    const text = calls.find((c) => c.cmd === "stats_save_text")?.args as { text: string };
    expect(text.text).toContain("  1. So What (Miles Davis) : 2 écoutes");
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer en image…" }));
    expect(await app.screen.findByText("Image enregistrée.")).toBeTruthy();
    expect([...(calls.find((c) => c.cmd === "stats_save_image")?.args as Uint8Array)]).toEqual([
      0x89, 0x50,
    ]);
  });

  it("reads the history again after a listen, an old answer aside", async () => {
    let answers = 0;
    let first: (history: History) => void = () => undefined;
    const { calls } = backend(TRACKS(), {
      listening_history: () => {
        answers += 1;
        // The first answer comes last: by then it is old.
        if (answers === 1) {
          return new Promise<History>((resolve) => {
            first = resolve;
          });
        }
        return HISTORY;
      },
    });
    const app = await openStats();
    await openListens(app);
    expect(app.screen.getByText("Calcul des statistiques…")).toBeTruthy();
    await emit("track-heard", { id: 1, plays: 1, playedMs: Date.now(), skips: 0 });
    expect(
      (await app.screen.findByRole("img", { name: /^Bilan/ })).getAttribute("aria-label"),
    ).toBe("Bilan 2026 : 44 min, 4 écoutes");
    first(NO_HISTORY);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.screen.getByRole("img", { name: /^Bilan/ })).toBeTruthy();
    // The data imported: read again.
    const before = calls.filter((c) => c.cmd === "listening_history").length;
    await emit("libraries-changed", null);
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "listening_history").length).toBe(before + 1);
    });
  });

  it("says when nothing was played yet, and when the history cannot be read", async () => {
    backend(
      [...SAMPLE(), row({ favorite: true, artist: "", plays: 2, playedMs: at(2026, 6, 1, 10) })],
      { listening_history: () => NO_HISTORY },
    );
    const app = await openStats();
    await openListens(app);
    expect(await app.screen.findByText(/^Aucune écoute pour l'instant/)).toBeTruthy();
    expect(app.screen.queryByRole("img", { name: /^Bilan/ })).toBeNull();
    // The collection still says what was never played, counted elsewhere.
    expect(list(app, "Morceaux écoutés")[0]).toBe("Jamais écoutés4 morceaux · 80 %");
    expect(list(app, "Favoris à redécouvrir")).toEqual([
      "Titre 1 (Miles Davis)jamais écouté",
      "Titre 6écouté le 01/07/2026",
    ]);
    app.cleanup();

    // The tracks not read yet, or none: no collection.
    backend([], {
      listening_history: () => HISTORY,
      tracks_list: () => new Promise(() => undefined),
    });
    const waiting = await openStats();
    await openListens(waiting);
    await waiting.screen.findByRole("img", { name: /^Bilan/ });
    expect(waiting.screen.queryByRole("list", { name: "Morceaux écoutés" })).toBeNull();
    waiting.cleanup();
    backend([], { listening_history: () => HISTORY });
    const none = await openStats();
    await openListens(none);
    await none.screen.findByRole("img", { name: /^Bilan/ });
    expect(none.screen.queryByRole("list", { name: "Morceaux écoutés" })).toBeNull();
    none.cleanup();

    // No favourite to rediscover; nothing listened to in the period.
    backend([row({ favorite: true, plays: 1, playedMs: at(2026, 11, 6, 9) })], {
      listening_history: () => ({ ...HISTORY, listens: HISTORY.listens.slice(0, 2) }),
    });
    const quiet = await openStats();
    await openListens(quiet);
    expect(await quiet.screen.findByText("Aucune écoute sur cette période.")).toBeTruthy();
    expect(quiet.screen.getByText(/^Aucun favori oublié/)).toBeTruthy();
    quiet.cleanup();

    backend(SAMPLE(), {
      listening_history: refuse({ code: "database", message: "locked" }),
    });
    const broken = await openStats();
    await openListens(broken);
    expect((await broken.screen.findByRole("alert")).textContent).toBe(
      "Impossible de lire les écoutes : Erreur de la base de Kanade : locked",
    );
  });
});
