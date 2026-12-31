// @vitest-environment jsdom
// « Chercher les tags en ligne… » (KAN-30) as a user meets it: from an
// album or a track's menu, the setting asked for first, the editions found,
// the preview of the one chosen, then the writing and its undo. The fake
// MusicBrainz answers; some tests answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { EditionSummary, PreviewRow, Shown } from "../lib/online";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(options: { tracks?: TrackRow[]; overrides?: Record<string, Override> } = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  const real = (cmd: string, args?: InvokeArgs) =>
    handleMockCommand(cmd, args, { libraries: mock });
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list" && options.tracks) return options.tracks;
      return real(cmd, args);
    },
    { shouldMockEvents: true },
  );
  const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { sent, real };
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

const OPEN = "Chercher les tags en ligne…";

/** The rows of « Toute la musique », its heading row left out. */
async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(2);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

/** Opens the search from the menu of these rows, the first one right-clicked. */
async function fromMenu(app: App, chosen: HTMLElement[]) {
  await app.user.click(chosen[0]);
  if (chosen.length > 1) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(chosen[chosen.length - 1]);
    await app.user.keyboard("{/Shift}");
  }
  await app.user.pointer({ keys: "[MouseRight]", target: chosen[0] });
  await app.user.click(app.screen.getByRole("menuitem", { name: OPEN }));
  return lookup(app);
}

async function lookup(app: App) {
  return app.within(await app.screen.findByRole("dialog", { name: "Chercher les tags en ligne" }));
}

type Dialog = Awaited<ReturnType<typeof lookup>>;

const editions = (dialog: Dialog) => dialog.findAllByRole("radio", undefined, { timeout: 5000 });

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

/** A promise the test settles when it wants. */
function later<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const edition = (fields: Partial<EditionSummary>): EditionSummary => ({
  id: "a",
  title: "Kind of Blue",
  artist: "Miles Davis",
  date: "1959",
  country: "US",
  status: "Official",
  formats: ["CD"],
  discs: 1,
  tracks: 5,
  matched: 5,
  files: 5,
  lengthGapMs: 0,
  known: false,
  covers: 0,
  ...fields,
});

const shown = (fields: Partial<Shown> = {}): Shown => ({
  title: "So What",
  artist: "Miles Davis",
  album: "Kind of Blue",
  albumArtist: "Miles Davis",
  year: 1959,
  track: 1,
  trackTotal: 5,
  disc: 1,
  discTotal: 1,
  ...fields,
});

let nextId = 1;
function row(fields: { title: string; artist: string | null; album: string | null }): TrackRow {
  return [
    nextId++,
    1,
    0,
    null,
    `D:\\Musique\\${fields.title}.flac`,
    fields.title,
    fields.artist,
    null,
    fields.album,
    1,
    1,
    1959,
    null,
    "FLAC",
    180_000,
    900,
    20_000_000,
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

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Chercher les tags en ligne", () => {
  it("asks first, then writes the edition and the fields chosen, and undoes them", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[0]);
    await app.user.click(await app.screen.findByRole("button", { name: OPEN }));

    let dialog = await lookup(app);
    // Off: what would be sent, and nothing asked of MusicBrainz yet.
    expect(
      await dialog.findByText(/Kanade envoie à MusicBrainz \(musicbrainz\.org\)/),
    ).toBeTruthy();
    const turnOn = dialog.getByRole("button", { name: "Activer et chercher" });
    expect(document.activeElement).toBe(turnOn);
    await app.user.click(turnOn);
    expect(sent("settings_set")).toEqual([
      { settings: expect.objectContaining({ onlineLookup: true }) as unknown },
    ]);

    const found = await editions(dialog);
    expect(found).toHaveLength(3);
    expect((found[0] as HTMLInputElement).checked).toBe(true);
    expect(document.activeElement).toBe(found[0]);
    expect(dialog.getByRole<HTMLInputElement>("checkbox", { name: "Disque" }).checked).toBe(false);
    const table = await dialog.findByRole("table", { name: "Ce que deviendrait chaque fichier" });
    expect(app.within(table).getByRole("columnheader", { name: "Titre" })).toBeTruthy();
    expect(app.within(table).queryByRole("columnheader", { name: "Disque" })).toBeNull();
    // The year changes, the old one is said too.
    expect(app.within(table).getAllByText("avant :").length).toBeGreaterThan(0);
    expect(dialog.getByText(/fichiers? changen?t? avec les champs cochés/)).toBeTruthy();

    // The deluxe edition has two discs: the disc is ticked.
    await app.user.click(dialog.getByRole("radio", { name: /\(Legacy Edition\)/ }));
    expect(dialog.getByRole<HTMLInputElement>("checkbox", { name: "Disque" }).checked).toBe(true);
    await app.user.click(dialog.getByRole("checkbox", { name: "Titre" }));
    const preview = await dialog.findByRole("table");
    await app.waitFor(() => {
      expect(app.within(preview).queryByRole("columnheader", { name: "Titre" })).toBeNull();
    });
    await app.user.click(dialog.getByRole("checkbox", { name: "Titre" }));
    await app.user.click(dialog.getByRole("checkbox", { name: "Album" }));
    await app.user.click(dialog.getByRole("button", { name: "Écrire les tags" }));

    expect(
      await app.screen.findByRole("heading", { name: "Tags enregistrés" }, { timeout: 5000 }),
    ).toBeTruthy();
    const [written] = sent("musicbrainz_write") as { release: string; fields: string[] }[];
    expect(written.fields).toEqual(["title", "artist", "albumArtist", "year", "track", "disc"]);
    await app.user.click(app.screen.getByRole("button", { name: "Annuler cette modification" }));
    expect(
      await app.screen.findByRole("heading", { name: "Modification annulée" }, { timeout: 5000 }),
    ).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();

    // On now: the next search goes straight to MusicBrainz.
    await app.user.click(app.screen.getByRole("tab", { name: "Morceaux" }));
    dialog = await fromMenu(app, [(await rows(app))[0]]);
    expect(await editions(dialog)).toHaveLength(3);
    expect(dialog.queryByRole("button", { name: "Activer et chercher" })).toBeNull();
  });

  it("gives the focus back to the button that opened it", async () => {
    backend();
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[0]);
    const opener = await app.screen.findByRole("button", { name: OPEN });
    await app.user.click(opener);
    const dialog = await lookup(app);
    expect(document.activeElement).toBe(
      await dialog.findByRole("button", { name: "Activer et chercher" }),
    );
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("is turned on in Réglages, and says when MusicBrainz cannot be reached", async () => {
    let tries = 0;
    const { real } = backend({
      overrides: {
        musicbrainz_search: (args) => {
          tries += 1;
          return tries === 1
            ? refuse({ code: "online", error: { kind: "offline" } })()
            : real("musicbrainz_search", args);
        },
      },
    });
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
    await app.user.click(app.screen.getByRole("button", { name: "En ligne" }));
    const setting = await app.screen.findByRole("checkbox", {
      name: "Chercher les tags et les pochettes d'un album en ligne quand je le demande",
    });
    await app.waitFor(() => {
      expect((setting as HTMLInputElement).disabled).toBe(false);
    });
    expect((setting as HTMLInputElement).checked).toBe(false);
    await app.user.click(setting);
    await app.waitFor(() => {
      expect((setting as HTMLInputElement).checked).toBe(true);
    });

    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    const [first, second] = await rows(app);
    const dialog = await fromMenu(app, [first, second]);
    expect(dialog.getByText(/· 2 morceaux$/)).toBeTruthy();
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "MusicBrainz ne répond pas : vérifie la connexion à Internet, puis réessaie.",
    );
    await app.user.click(dialog.getByRole("button", { name: "Réessayer" }));
    expect(await editions(dialog)).toHaveLength(3);
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("says when MusicBrainz knows no edition", async () => {
    backend({ overrides: { musicbrainz_search: () => [] } });
    const app = await renderApp();
    const dialog = await fromMenu(app, [(await rows(app))[0]]);
    expect(
      await dialog.findByText(/MusicBrainz ne connaît aucune édition de cet album/),
    ).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("says when the setting cannot be saved", async () => {
    const { sent } = backend({
      overrides: {
        musicbrainz_search: refuse({ code: "online_off" }),
        settings_set: refuse({ code: "database", message: "locked" }),
      },
    });
    const app = await renderApp();
    const dialog = await fromMenu(app, [(await rows(app))[0]]);
    await app.user.click(await dialog.findByRole("button", { name: "Activer et chercher" }));
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : locked",
    );
    expect(sent("musicbrainz_search")).toHaveLength(1);
  });

  it("names what it searches, even without an album or an artist", async () => {
    const tracks = [
      row({ title: "Sans rien", artist: null, album: null }),
      row({ title: "Peace Piece", artist: "Bill Evans", album: null }),
    ];
    backend({ tracks, overrides: { musicbrainz_search: refuse({ code: "nothing_to_search" }) } });
    const app = await renderApp();
    const listed = await rows(app);
    const alone = listed.find((r) => r.textContent.includes("Sans rien")) as HTMLElement;
    let dialog = await fromMenu(app, [alone]);
    expect(dialog.getByText("1 morceau")).toBeTruthy();
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "Ces morceaux n'ont pas de titre d'album : Kanade ne sait pas quoi chercher.",
    );
    await app.user.click(dialog.getByRole("button", { name: "Fermer" }));

    dialog = await fromMenu(app, listed);
    expect(dialog.getByText("Bill Evans · 2 morceaux")).toBeTruthy();
  });

  it("shows the files an edition leaves, and what it cannot preview", async () => {
    const left: PreviewRow = { id: -1, before: shown({ title: "Ancien titre" }), after: null };
    const untitled: PreviewRow = { id: -2, before: shown({ title: null }), after: null };
    const blank: PreviewRow = {
      id: -3,
      before: shown({ album: null }),
      after: shown({ title: null }),
    };
    backend({
      overrides: {
        musicbrainz_search: () => [
          edition({ id: "a", title: "", artist: "", known: true }),
          edition({ id: "b", title: "Kind of Blue (Legacy Edition)" }),
          edition({ id: "c", title: "Kind of Blue (Mono)" }),
        ],
        musicbrainz_preview: (args) => {
          const { release } = args as { release: string };
          if (release === "a") return [left, untitled];
          if (release === "b") return refuse({ code: "unknown_edition" })();
          return [blank, left];
        },
      },
    });
    const app = await renderApp();
    const dialog = await fromMenu(app, [(await rows(app))[0]]);
    const [known] = await editions(dialog);
    expect(known.closest("label")?.textContent).toMatch(/^Sans titre · déjà dans les fichiers/);

    let table = await dialog.findByRole("table");
    expect(app.within(table).getByRole("rowheader", { name: "Ancien titre" })).toBeTruthy();
    expect(
      app.within(table).getAllByText("Aucune piste dans cette édition : laissé tel quel"),
    ).toHaveLength(2);
    expect(
      dialog.getByRole<HTMLButtonElement>("button", { name: "Écrire les tags" }).disabled,
    ).toBe(true);
    // No field ticked: no column, and no cell to say it.
    for (const box of dialog.getAllByRole("checkbox")) {
      if ((box as HTMLInputElement).checked) await app.user.click(box);
    }
    expect(
      app.within(table).queryByText("Aucune piste dans cette édition : laissé tel quel"),
    ).toBeNull();
    expect(dialog.getByText(/^Aucun champ coché ne change\./)).toBeTruthy();

    await app.user.click(dialog.getByRole("radio", { name: /\(Legacy Edition\)/ }));
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "Cette édition n'est plus en mémoire : relance la recherche.",
    );
    expect(dialog.queryByRole("table")).toBeNull();

    await app.user.click(dialog.getByRole("radio", { name: /\(Mono\)/ }));
    table = await dialog.findByRole("table");
    // A value MusicBrainz lacks, or the file lacked, is said « (vide) ».
    expect(app.within(table).getAllByText("(vide)")).toHaveLength(2);
    expect(
      dialog.getByRole<HTMLButtonElement>("button", { name: "Écrire les tags" }).disabled,
    ).toBe(false);
  });

  it("forgets a search left before its answer", async () => {
    const searches = [later<EditionSummary[]>(), later<EditionSummary[]>()];
    let searched = 0;
    backend({ overrides: { musicbrainz_search: () => searches[searched++].promise } });
    const app = await renderApp();
    const [first] = await rows(app);

    // The answer, then a failure, change nothing.
    let dialog = await fromMenu(app, [first]);
    expect(dialog.getByRole("status").textContent).toBe("Recherche sur MusicBrainz…");
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));
    searches[0].resolve([edition({})]);
    dialog = await fromMenu(app, [first]);
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));
    searches[1].reject({ code: "online", error: { kind: "timed_out" } });
    await app.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("forgets the preview of an edition left before it came", async () => {
    const previews = [later<PreviewRow[]>(), later<PreviewRow[]>(), later<PreviewRow[]>()];
    let previewed = 0;
    backend({
      overrides: {
        musicbrainz_search: () => [edition({ id: "a" }), edition({ id: "b", title: "Mono" })],
        musicbrainz_preview: () => previews[previewed++].promise,
      },
    });
    const app = await renderApp();
    const dialog = await fromMenu(app, [(await rows(app))[0]]);
    await editions(dialog);
    expect(dialog.getByText("Préparation de l'aperçu…")).toBeTruthy();
    await app.user.click(dialog.getByRole("radio", { name: /^Mono/ }));
    await app.user.click(dialog.getAllByRole("radio")[0]);
    previews[0].resolve([{ id: -1, before: shown(), after: shown({ title: "Vieux" }) }]);
    previews[1].reject({ code: "unknown_edition" });
    previews[2].resolve([{ id: -1, before: shown(), after: shown({ title: "Neuf" }) }]);
    const table = await dialog.findByRole("table");
    expect(app.within(table).getByText("Neuf")).toBeTruthy();
    expect(app.within(table).queryByText("Vieux")).toBeNull();
    expect(dialog.queryByRole("alert")).toBeNull();
  });
});
