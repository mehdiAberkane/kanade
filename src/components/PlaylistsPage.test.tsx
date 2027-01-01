// @vitest-environment jsdom
// The playlists (KAN-31) as a user meets them: the « Listes » page, its
// playlists and folders, a playlist's tracks moved and taken out, the
// import and the export; and « Ajouter à une liste » from the music's
// menu, an album, an artist and the queue. The fake backend keeps them
// (src/dev/mockPlaylists.ts); some tests answer by hand instead.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { MOCK_LIST_FOLDER } from "../dev/mockPlaylists";
import { PLAYER_EVENTS } from "../lib/audio";
import { LIBRARY_EVENTS } from "../lib/libraries";
import { TRACKS_MARKED } from "../lib/marks";
import { PLAYLIST_FOLDER_EVENT } from "../lib/playlistFolder";
import { ROW_HEIGHTS } from "../lib/appearance";
import type { Imported, PlaylistEdit, Playlists } from "../lib/playlists";
import {
  chooseMore,
  createOrImport,
  entriesOf,
  openMore,
  openSubMenu,
  whyOf,
} from "../dev/testMenus";
import { openTab } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(
  options: {
    noPlaylists?: boolean;
    overrides?: Partial<Record<string, Override>>;
    /** The fake player's pace: slow enough for its bar to stay. */
    stepMs?: number;
    /** Share of the sample tracks listed. */
    trackScale?: number;
  } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({
    stepMs: options.stepMs ?? 5,
    trackScale: options.trackScale ?? 0.002,
    noPlaylists: options.noPlaylists,
  });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  /** The edits asked, in order. */
  const edits = () =>
    calls
      .filter((c) => c.cmd === "playlists_edit")
      .map((c) => (c.args as { edit: PlaylistEdit }).edit);
  return { calls, edits, mock };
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

/**
 * The Listes page, once the médiathèque lists the playlists (KAN-66): the
 * whole window, where its column chooses them and makes them.
 */
async function openPlaylists(app: App) {
  await app.user.click(await app.screen.findByRole("button", { name: "Listes" }));
  await app.screen.findByRole("button", { name: "Créer ou importer" });
  return app.within(document.body);
}

/** The folders « Ranger dans un groupe » offers, for the playlist shown. */
async function foldersOffered(app: App) {
  await openMore(app);
  return app.within(await openSubMenu(app, "Ranger dans un groupe"));
}

/** Files the playlist shown in a folder, or in none (« Aucun »). */
async function fileIn(app: App, folder: string) {
  const offered = await foldersOffered(app);
  await app.user.click(offered.getByRole("menuitemradio", { name: folder }));
}

/** The folder the playlist shown is in, as its menu marks it. */
async function filedIn(app: App) {
  const offered = await foldersOffered(app);
  const marked = offered.getAllByRole("menuitemradio", { checked: true }).map((m) => m.textContent);
  await app.user.keyboard("{Escape}{Escape}");
  expect(marked).toHaveLength(1);
  return marked[0];
}

/** A playlist's grid, once its rows are drawn. */
async function playlistGrid(app: App, name: string, rows: number) {
  const grid = await app.screen.findByRole("grid", { name: `Liste ${name}` });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row")).toHaveLength(rows + 1);
  });
  return grid;
}

const titles = (grid: HTMLElement) =>
  [...grid.querySelectorAll(".track-body [role=row]")].map(
    (r) => r.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "",
  );

const heading = (app: App) => app.screen.getByRole("heading", { level: 1 }).textContent;

// A window tall enough for a whole playlist: the médiathèque's rows, with
// their covers, are taller than jsdom's screenful (KAN-66).
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: () => void) {}
      observe() {
        this.callback();
      }
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("track-scroll") ? 1600 : 0;
  });
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Listes page", () => {
  it("lists the folders and playlists, and shows a playlist's tracks in its order", async () => {
    backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    await side.findByRole("button", { name: /Apéro jazz/ });
    // The médiathèque's column lists them, each saying what it is (KAN-66).
    const tree = app.within(app.screen.getByRole("navigation", { name: "Listes de lecture" }));
    expect(tree.getAllByRole("button").map((b) => b.textContent || b.ariaLabel)).toEqual([
      // What is over them: their page, a new one, the fold (KAN-171).
      "Listes",
      "Créer ou importer",
      "Replier les listes",
      "SoiréesGroupe · 2 listes",
      "Apéro jazzListe · 24 morceaux",
      "DînerListe · 12 morceaux",
      "DécouvertesListe · 0 morceau",
      "Longues écoutesListe par règle · 17 morceaux",
      "Rock des années 90Liste par règle · 0 morceau",
      "VoitureListe · 50 morceaux",
      // The automatic playlists that hold tracks (KAN-57).
      "Ajouts récentsAutomatique · 50 morceaux",
      "Top 50Automatique · 34 morceaux",
      "Écoutés récemmentAutomatique · 34 morceaux",
      "Jamais écoutésAutomatique · 50 morceaux",
      "Les moins écoutésAutomatique · 34 morceaux",
      "RedécouvertesAutomatique · 2 morceaux",
      "Mieux notésAutomatique · 11 morceaux",
    ]);
    expect(tree.getByRole("button", { name: /^Apéro jazz/ }).getAttribute("aria-current")).toBe(
      "true",
    );
    await app.user.click(app.screen.getByRole("button", { name: "Créer ou importer" }));
    expect(entriesOf(app.screen.getByRole("menu", { name: "Créer ou importer" }))).toEqual([
      "Nouvelle liste…",
      "Nouvelle liste par règle…",
      "Nouveau groupe de listes…",
      "Importer…",
    ]);
    await app.user.keyboard("{Escape}");
    // The first playlist, its sort left to its order.
    expect(heading(app)).toBe("Apéro jazz");
    const grid = await playlistGrid(app, "Apéro jazz", 24);
    expect(plain(app.screen.getByText(/· modifiée le/).textContent)).toMatch(
      /^24 morceaux · .+ · modifiée le \d\d\/\d\d\/\d{4}$/,
    );
    for (const sort of app.within(grid).getAllByRole("button", { name: /^(Titre|Artiste)/ })) {
      expect(sort).toHaveProperty("disabled", true);
    }
    expect(app.within(grid).getAllByRole("columnheader")[0].getAttribute("aria-sort")).toBe("none");

    await app.user.click(side.getByRole("button", { name: /^Découvertes/ }));
    expect(heading(app)).toBe("Découvertes");
    expect(app.screen.getByText(/Cette liste est vide/)).toBeTruthy();
    expect(app.screen.getByRole("button", { name: "Lire" })).toHaveProperty("disabled", true);
  });

  it("says when there is no playlist yet, or when they cannot be read", async () => {
    const { edits } = backend({ noPlaylists: true });
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("button", { name: "Listes" }));
    expect(await app.screen.findByText(/Aucune liste de lecture pour l'instant/)).toBeTruthy();
    // The first one, in no folder, from the page itself (KAN-186).
    const page = app.within(app.screen.getByRole("main"));
    await app.user.click(page.getByRole("button", { name: "Créer ou importer" }));
    await app.user.click(app.screen.getByRole("menuitem", { name: "Nouvelle liste…" }));
    await app.user.type(page.getByRole("textbox"), "Première{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Première");
    });
    expect(edits()).toEqual([{ kind: "create", name: "Première", folder: null, tracks: [] }]);
    // No folder to file it in, and why.
    const file = app
      .within(await openMore(app))
      .getByRole("menuitem", { name: "Ranger dans un groupe" });
    expect(whyOf(file)).toBe("Aucun groupe de listes pour l'instant.");
    app.cleanup();

    backend({ overrides: { playlists_get: refuse({ code: "database", message: "locked" }) } });
    const failed = await renderApp();
    await openPlaylists(failed);
    expect((await failed.screen.findByRole("alert")).textContent).toBe(
      "Impossible de lire les listes : Erreur de la base de Kanade : locked",
    );
    failed.cleanup();

    backend({ overrides: { tracks_list: refuse({ code: "database", message: "locked" }) } });
    const noTracks = await renderApp();
    await openPlaylists(noTracks);
    expect((await noTracks.screen.findByRole("alert")).textContent).toBe(
      "Impossible de lire les morceaux : Erreur de la base de Kanade : locked",
    );
    // Nothing to find a file's tracks among: no file is asked.
    await createOrImport(noTracks, "Importer…");
    expect(
      await noTracks.screen.findByText(
        "Les morceaux des bibliothèques ne se lisent pas : réessaie.",
      ),
    ).toBeTruthy();
  });

  it("shows nothing outside the app, which gives the playlists", async () => {
    backend();
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { PlaylistsPage } = await import("./PlaylistsPage");
    const { AddToPlaylist } = await import("./PlaylistChooser");
    const { container } = rtl.render(
      <>
        <PlaylistsPage />
        <AddToPlaylist tracks={[1]} />
      </>,
    );
    expect(container.innerHTML).toBe("");
  });

  it("creates, renames, copies, files and deletes a playlist, each name once", async () => {
    const { edits } = backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    await side.findByRole("button", { name: /Apéro jazz/ });

    await createOrImport(app, "Nouvelle liste…");
    const name = side.getByRole("textbox", { name: "Nom de la nouvelle liste" });
    expect(document.activeElement).toBe(name);
    await app.user.type(name, "voiture{Enter}");
    expect(side.getByRole("alert").textContent).toBe(
      "Le nom « voiture » est déjà pris : choisis-en un autre.",
    );
    await app.user.clear(name);
    await app.user.click(side.getByRole("button", { name: "Créer" }));
    expect(side.getByRole("alert").textContent).toBe("Il faut un nom.");
    await app.user.type(name, "  Route  {Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Route");
    });
    // Made in the folder of the playlist shown.
    expect(edits().slice(-1)[0]).toEqual({ kind: "create", name: "Route", folder: 1, tracks: [] });
    expect(await filedIn(app)).toBe("Soirées");

    await chooseMore(app, "Renommer…");
    const rename = app.screen.getByRole("textbox", { name: "Nouveau nom de la liste" });
    expect(rename).toHaveProperty("value", "Route");
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("textbox")).toBeNull();
    await chooseMore(app, "Renommer…");
    await app.user.type(app.screen.getByRole("textbox"), "{Control>}a{/Control}Trajet{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Trajet");
    });

    await chooseMore(app, "Dupliquer");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Trajet (copie)");
    });
    await fileIn(app, "Aucun");
    expect(edits().slice(-1)[0]).toEqual({ kind: "moveTo", id: 8, folder: null });
    expect(await filedIn(app)).toBe("Aucun");
    await fileIn(app, "Soirées");
    expect(edits().slice(-1)[0]).toEqual({ kind: "moveTo", id: 8, folder: 1 });

    // Not asked: « Annuler » puts it back (KAN-176).
    await chooseMore(app, "Supprimer la liste");
    expect((await app.screen.findByRole("status")).textContent).toBe(
      "Liste « Trajet (copie) » supprimée.",
    );
    expect(heading(app)).toBe("Apéro jazz");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await app.waitFor(() => {
      expect(heading(app)).toBe("Trajet (copie)");
    });
    expect(app.screen.getByRole("status").textContent).toBe("Liste « Trajet (copie) » restaurée.");
    expect(edits().slice(-1)[0]).toEqual({ kind: "undo", undo: 1 });
    // In the folder it was in.
    expect(await filedIn(app)).toBe("Soirées");
  });

  it("puts back a playlist or a folder once the page is left, and says it (KAN-176)", async () => {
    backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    const undo = async (said: string) => {
      const notice = (await app.screen.findByText(said)).closest<HTMLElement>(".toast");
      await app.user.click(
        app.within(notice as HTMLElement).getByRole("button", { name: "Annuler" }),
      );
    };
    await app.user.click(await side.findByRole("button", { name: /^Dîner/ }));
    await chooseMore(app, "Supprimer la liste");
    await app.user.click(await side.findByRole("button", { name: /^Soirées/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Supprimer le groupe" }));
    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    await undo("Groupe « Soirées » supprimé : ses listes restent.");
    expect(await app.screen.findByText("Groupe « Soirées » restauré.")).toBeTruthy();
    expect(app.screen.getByRole("button", { name: "Ouvrir le groupe" })).toBeTruthy();
    await undo("Liste « Dîner » supprimée.");
    expect(await app.screen.findByText("Liste « Dîner » restaurée.")).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Ouvrir la liste" }));
    await app.waitFor(() => {
      expect(heading(app)).toBe("Dîner");
    });
    expect(app.screen.queryByText("Liste « Dîner » restaurée.")).toBeNull();
  });

  it("says that what was deleted can no longer be put back (KAN-176)", async () => {
    backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    await app.user.click(await side.findByRole("button", { name: /^Dîner/ }));
    await chooseMore(app, "Supprimer la liste");
    await app.screen.findByText("Liste « Dîner » supprimée.");
    // Undone already, or too many edits since: Rust kept the last ones only.
    const { invoke } = await import("@tauri-apps/api/core");
    await app.act(() => invoke("playlists_edit", { edit: { kind: "undo", undo: 1 } }));
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Cette suppression ne peut plus être annulée.",
    );
  });

  it("renames by F2 or a double click on the name (KAN-186)", async () => {
    const { edits } = backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    const grid = await playlistGrid(app, "Apéro jazz", 24);
    // From its list as from anywhere on the page.
    grid.focus();
    await app.user.keyboard("{F2}");
    const name = app.screen.getByRole("textbox", { name: "Nouveau nom de la liste" });
    expect(document.activeElement).toBe(name);
    // Typed in a field, it is the field's.
    await app.user.keyboard("{F2}{Escape}");
    expect(app.screen.queryByRole("textbox")).toBeNull();
    await app.user.dblClick(app.screen.getByRole("heading", { level: 1 }));
    await app.user.type(app.screen.getByRole("textbox"), "{Control>}a{/Control}Brunch{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Brunch");
    });
    expect(edits()).toEqual([{ kind: "rename", id: 1, name: "Brunch" }]);

    await app.user.click(side.getByRole("button", { name: /^Soirées/ }));
    await app.user.keyboard("{F2}");
    expect(app.screen.getByRole("textbox", { name: "Nouveau nom du groupe" })).toBeTruthy();
    // Another one chosen: the name is given up.
    await app.user.click(side.getByRole("button", { name: /^Top 50/ }));
    expect(heading(app)).toBe("Top 50");
    // An automatic one keeps its name, and « Renommer… » says the key.
    await app.user.keyboard("{F2}");
    expect(app.screen.queryByRole("textbox")).toBeNull();
    await app.user.click(side.getByRole("button", { name: /^Brunch/ }));
    const more = app.within(await openMore(app));
    expect(more.getByRole("menuitem", { name: "Renommer…" }).textContent).toBe("Renommer…F2");
  });

  it("files a playlist by dragging it on a folder of the column (KAN-186)", async () => {
    const { edits } = backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    const row = (name: RegExp) => side.getByRole("button", { name });
    /** What the pointer is over: jsdom has no layout. */
    let under: Element | null = null;
    document.elementFromPoint = vi.fn(() => under);
    const press = (what: HTMLElement, button = 0) => {
      app.fireEvent.pointerDown(what, { button, clientX: 20, clientY: 20 });
    };
    const moveOver = (what: Element | null, clientY = 200) => {
      under = what;
      app.fireEvent.pointerMove(window, { clientX: 20, clientY });
    };
    const drop = () => {
      app.fireEvent.pointerUp(window);
    };
    const voiture = row(/^Voiture/);
    press(voiture);
    // Hardly moved: still a click.
    moveOver(voiture, 22);
    expect(voiture.className).not.toContain("dragged");
    moveOver(row(/^Soirées/));
    expect(voiture.className).toContain("dragged");
    expect(row(/^Soirées/).closest("li")?.className).toBe("drop-into");
    drop();
    // The click that the drop makes opens nothing.
    app.fireEvent.click(voiture);
    expect(heading(app)).toBe("Apéro jazz");
    expect((await app.screen.findByRole("status")).textContent).toBe(
      "« Voiture » rangée dans « Soirées ».",
    );
    expect(edits()).toEqual([{ kind: "moveTo", id: 3, folder: 1 }]);
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await app.waitFor(() => {
      expect(edits().slice(-1)[0]).toEqual({ kind: "moveTo", id: 3, folder: null });
    });

    // Where it is already, out of the column, by another button: nothing.
    press(row(/^Dîner/));
    moveOver(row(/^Soirées/));
    expect(document.querySelector(".drop-into")).toBeNull();
    drop();
    press(row(/^Dîner/));
    moveOver(app.screen.getByRole("main"));
    drop();
    press(row(/^Dîner/), 2);
    moveOver(row(/^Voiture/));
    drop();
    // Escape gives it up.
    press(row(/^Dîner/));
    moveOver(row(/^Voiture/));
    const tree = document.querySelector(".playlist-tree");
    expect(tree?.className).toBe("playlist-tree drop-into");
    await app.user.keyboard("a{Escape}");
    expect(tree?.className).toBe("playlist-tree");
    drop();
    expect(edits()).toHaveLength(2);
    // Out of its folder, over the rest of the column.
    press(row(/^Dîner/));
    moveOver(row(/^Voiture/));
    drop();
    expect(await app.screen.findByText("« Dîner » sortie de son groupe.")).toBeTruthy();
    expect(edits().slice(-1)[0]).toEqual({ kind: "moveTo", id: 2, folder: null });
  });

  it("says why a playlist dragged was not filed", async () => {
    backend({
      overrides: { playlists_edit: refuse({ code: "database", message: "locked" }) },
    });
    const app = await renderApp();
    const side = await openPlaylists(app);
    const folder = await side.findByRole("button", { name: /^Soirées/ });
    document.elementFromPoint = vi.fn(() => folder);
    app.fireEvent.pointerDown(side.getByRole("button", { name: /^Voiture/ }), { button: 0 });
    app.fireEvent.pointerMove(window, { clientY: 90 });
    app.fireEvent.pointerUp(window);
    expect((await app.screen.findByRole("alert")).textContent).toContain("locked");
  });

  it("says why the Rust side refused a name", async () => {
    backend({
      overrides: { playlists_edit: refuse({ code: "playlist_name_taken", name: "Jazz" }) },
    });
    const app = await renderApp();
    await openPlaylists(app);
    await chooseMore(app, "Renommer…");
    await app.user.type(app.screen.getByRole("textbox"), "{Control>}a{/Control}Jazz{Enter}");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Le nom « Jazz » est déjà pris : choisis-en un autre.",
    );
    // Its button usable again.
    expect(app.screen.getByRole("button", { name: "OK" })).toHaveProperty("disabled", false);
    // An action of the header refused: said the same way.
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("alert")).toBeNull();
    await chooseMore(app, "Dupliquer");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Le nom « Jazz » est déjà pris : choisis-en un autre.",
    );
    // A deletion refused: the playlist, or the folder, stays.
    await app.user.click(app.screen.getByRole("button", { name: "Fermer l'avis" }));
    await chooseMore(app, "Supprimer la liste");
    expect((await app.screen.findByRole("alert")).textContent).toContain("déjà pris");
    expect(heading(app)).toBe("Apéro jazz");
    await app.user.click(app.screen.getByRole("button", { name: "Fermer l'avis" }));
    const side = app.within(app.screen.getByRole("navigation", { name: "Listes de lecture" }));
    await app.user.click(side.getByRole("button", { name: /^Soirées/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Supprimer le groupe" }));
    expect((await app.screen.findByRole("alert")).textContent).toContain("déjà pris");
    expect(heading(app)).toBe("Soirées");
  });

  it("makes, renames and deletes folders, their playlists kept", async () => {
    const { edits } = backend();
    const app = await renderApp();
    const side = await openPlaylists(app);
    await side.findByRole("button", { name: /Apéro jazz/ });

    await createOrImport(app, "Nouveau groupe de listes…");
    await app.user.type(
      side.getByRole("textbox", { name: "Nom du nouveau groupe" }),
      "soirées{Enter}",
    );
    expect(side.getByRole("alert").textContent).toContain("« soirées » est déjà pris");
    await app.user.click(side.getByRole("button", { name: "Annuler" }));
    await createOrImport(app, "Nouveau groupe de listes…");
    await app.user.type(side.getByRole("textbox"), "Voyages{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Voyages");
    });
    expect(app.screen.getByText(/^0 liste\./)).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Renommer le groupe…" }));
    await app.user.type(
      app.screen.getByRole("textbox", { name: "Nouveau nom du groupe" }),
      "{Control>}a{/Control}Vacances{Enter}",
    );
    await app.waitFor(() => {
      expect(heading(app)).toBe("Vacances");
    });
    await app.user.click(app.screen.getByRole("button", { name: "Renommer le groupe…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    // A new playlist goes into the folder shown.
    await createOrImport(app, "Nouvelle liste…");
    await app.user.type(side.getByRole("textbox"), "Plage{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Plage");
    });
    // « Vacances », the fake's seventh id.
    expect(edits().slice(-1)[0]).toEqual({ kind: "create", name: "Plage", folder: 7, tracks: [] });

    // A folder's page opens its playlists.
    await app.user.click(side.getByRole("button", { name: /^Soirées/ }));
    expect(app.screen.getByText(/^2 listes\./)).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Dîner · 12 morceaux" }));
    expect(heading(app)).toBe("Dîner");

    await app.user.click(side.getByRole("button", { name: /^Soirées/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Supprimer le groupe" }));
    await app.waitFor(() => {
      expect(side.queryByRole("button", { name: /^Soirées/ })).toBeNull();
    });
    expect(edits().slice(-1)[0]).toEqual({ kind: "deleteFolder", id: 1 });
    // Its playlists stay, out of any folder; « Annuler » files them again.
    expect(side.getByRole("button", { name: /^Apéro jazz/ })).toBeTruthy();
    expect(app.screen.getByRole("status").textContent).toBe(
      "Groupe « Soirées » supprimé : ses listes restent.",
    );
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await app.waitFor(() => {
      expect(heading(app)).toBe("Soirées");
    });
    expect(app.screen.getByText(/^2 listes\./)).toBeTruthy();
  });

  it("moves tracks with Alt and the arrows, and takes them out with Delete or the menu", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    const grid = await playlistGrid(app, "Apéro jazz", 24);
    const before = titles(grid);
    const rows = () => app.within(grid).getAllByRole("row").slice(1);

    // No row chosen yet: Delete takes nothing out.
    grid.focus();
    await app.user.keyboard("{Delete}");
    await app.user.click(rows()[0]);
    await app.user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(edits()).toEqual([]);
    await app.user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await app.waitFor(() => {
      expect(titles(grid).slice(0, 3)).toEqual([before[1], before[0], before[2]]);
    });
    // The focus follows the track moved.
    expect(rows()[1].getAttribute("aria-selected")).toBe("true");
    await app.user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await app.waitFor(() => {
      expect(titles(grid).slice(0, 2)).toEqual([before[0], before[1]]);
    });
    // The last one cannot go further down.
    await app.user.keyboard("{End}{Alt>}{ArrowDown}{/Alt}");
    expect(edits()).toHaveLength(2);
    await app.user.keyboard("{Delete}");
    await app.waitFor(() => {
      expect(rows()).toHaveLength(23);
    });
    // The moves undone, the last one taken out.
    expect(titles(grid)).toEqual(before.slice(0, 23));
    // Put back in one click (KAN-176), then taken out again.
    expect(app.screen.getByRole("status").textContent).toBe("1 morceau retiré de « Apéro jazz ».");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await app.waitFor(() => {
      expect(titles(grid)).toEqual(before);
    });
    expect(app.screen.getByRole("status").textContent).toBe("1 morceau remis dans « Apéro jazz ».");
    await app.user.click(rows()[23]);
    await app.user.keyboard("{Delete}");
    await app.waitFor(() => {
      expect(rows()).toHaveLength(23);
    });

    // The menu takes out the selection.
    await app.user.click(rows()[0]);
    await app.user.keyboard("{Shift>}");
    await app.user.click(rows()[1]);
    await app.user.keyboard("{/Shift}");
    await app.user.pointer({ keys: "[MouseRight]", target: rows()[1] });
    await app.user.click(
      app.screen.getByRole("menuitem", { name: "Retirer les 2 morceaux de cette liste" }),
    );
    await app.waitFor(() => {
      expect(rows()).toHaveLength(21);
    });
    await app.user.pointer({ keys: "[MouseRight]", target: rows()[5] });
    // The longest of the menus: 14 lines at most at its first level (KAN-172),
    // the heart and the stars being one.
    expect(app.screen.getAllByRole("menuitem").length + 1).toBe(14);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Retirer de cette liste" }));
    await app.waitFor(() => {
      expect(rows()).toHaveLength(20);
    });
    expect(edits().slice(-1)[0]).toEqual({ kind: "remove", id: 1, tracks: [expect.any(Number)] });
  });

  it("keeps its view when the playlist is read again, and brings a track moved back on screen", async () => {
    const { calls } = backend();
    // A window of five rows: the playlist's others are not drawn.
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("track-scroll") ? 300 : 0;
    });
    const app = await renderApp();
    await openPlaylists(app);
    const grid = await app.screen.findByRole("grid", { name: "Liste Apéro jazz" });
    const rows = () => app.within(grid).getAllByRole("row").slice(1);
    await app.waitFor(() => {
      expect(rows().length).toBeGreaterThan(0);
    });
    const ROW = ROW_HEIGHTS.covered.normal;
    await app.user.click(rows()[0]);
    expect(grid.getAttribute("aria-activedescendant")).toMatch(/^track-\d+$/);

    // Scrolled far below the row chosen: it is not drawn, so no reader is
    // pointed at it (KAN-89).
    app.fireEvent.scroll(grid, { target: { scrollTop: 18 * ROW } });
    await app.waitFor(() => {
      expect(grid.hasAttribute("aria-activedescendant")).toBe(false);
    });

    // The library read again (a scan, a watch update): the view stays.
    const reads = () => calls.filter((c) => c.cmd === "tracks_list").length;
    const before = reads();
    await emit(LIBRARY_EVENTS.changed);
    await app.waitFor(() => {
      expect(reads()).toBeGreaterThan(before);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(grid.scrollTop).toBe(18 * ROW);

    // The track chosen moved down: it comes back on screen.
    grid.focus();
    await app.user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await app.waitFor(() => {
      expect(grid.scrollTop).toBe(ROW);
    });
  });

  it("moves tracks dragged with the mouse between two rows", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    const grid = await playlistGrid(app, "Apéro jazz", 24);
    const before = titles(grid);
    const { fireEvent } = app;
    const row = (i: number) => app.within(grid).getAllByRole("row")[i + 1];
    const body = grid.querySelector(".track-body") as HTMLElement;
    document.elementFromPoint = vi.fn(() => null);
    // jsdom lays nothing out: a row is its height from the body's top, at 0.
    const ROW = ROW_HEIGHTS.covered.normal;
    const drag = (from: number, to: number, start = from * ROW + 10) => {
      fireEvent.pointerDown(row(from), { button: 0, clientY: start, pointerId: 1 });
      fireEvent.pointerMove(window, { clientY: start + 2 });
      fireEvent.pointerMove(window, { clientY: to });
      expect(body.querySelector(".drop-line")).toBeTruthy();
      fireEvent.pointerUp(window, { clientY: to });
      fireEvent.click(row(from));
    };

    // The third row, dropped above the first.
    drag(2, 0);
    await app.waitFor(() => {
      expect(titles(grid).slice(0, 3)).toEqual([before[2], before[0], before[1]]);
    });
    expect(body.querySelector(".drop-line")).toBeNull();
    // The click the drop made selected nothing.
    expect(app.within(grid).queryAllByRole("row", { selected: true })).toHaveLength(0);

    // A selection of two, dropped at the end.
    await app.user.click(row(0));
    await app.user.keyboard("{Control>}");
    await app.user.click(row(1));
    await app.user.keyboard("{/Control}");
    drag(1, 24 * ROW);
    await app.waitFor(() => {
      expect(titles(grid).slice(-2)).toEqual([before[2], before[0]]);
    });

    // Pressed without moving, on a heart, with Ctrl, or with the right button: not dragged.
    const asked = edits().length;
    fireEvent.pointerDown(row(3), { button: 0, clientY: 3 * ROW + 10 });
    fireEvent.pointerMove(window, { clientY: 3 * ROW + 12 });
    fireEvent.pointerUp(window, { clientY: 3 * ROW + 12 });
    fireEvent.pointerDown(row(3).querySelector("button") as HTMLElement, { button: 0 });
    fireEvent.pointerDown(row(3), { button: 0, ctrlKey: true });
    fireEvent.pointerDown(row(3), { button: 0, shiftKey: true });
    fireEvent.pointerDown(row(3), { button: 0, metaKey: true });
    fireEvent.pointerDown(row(3), { button: 2 });
    fireEvent.pointerDown(body, { button: 0, clientY: 2 });
    expect(edits()).toHaveLength(asked);

    // Dragged near the top or the bottom of the list, it scrolls.
    const box = vi
      .spyOn(grid, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 800, 300));
    fireEvent.pointerDown(row(2), { button: 0, clientY: 2 * ROW + 10 });
    fireEvent.pointerMove(window, { clientY: 290 });
    fireEvent.pointerMove(window, { clientY: 5 });
    fireEvent.pointerMove(window, { clientY: 150 });
    fireEvent.pointerUp(window, { clientY: 150 });
    // Past a side of it, they go nowhere (KAN-184); back over it, they do.
    const line = () => body.querySelector(".drop-line");
    fireEvent.pointerDown(row(2), { button: 0, clientX: 400, clientY: 2 * ROW + 10 });
    fireEvent.pointerMove(window, { clientX: 400, clientY: 150 });
    expect(line()).toBeTruthy();
    fireEvent.pointerMove(window, { clientX: 900, clientY: 150 });
    expect(line()).toBeNull();
    fireEvent.pointerUp(window, { clientX: 900, clientY: 150 });
    box.mockRestore();
    await app.waitFor(() => {
      expect(edits()).toHaveLength(asked + 1);
    });
  });

  it("plays a playlist with Kanade's player, or another", async () => {
    const { calls, mock } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    await app.user.click(app.screen.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(calls.some((c) => c.cmd === "audio_add")).toBe(true);
    });
    const added = calls.find((c) => c.cmd === "audio_add")?.args as { ids: number[] };
    expect(added.ids).toHaveLength(24);
    app.cleanup();

    mock.handle("player_set", { id: null });
    const other = await renderApp();
    await openPlaylists(other);
    await playlistGrid(other, "Apéro jazz", 24);
    await other.user.click(other.screen.getByRole("button", { name: "Lire" }));
    await other.waitFor(() => {
      expect(calls.some((c) => c.cmd === "tracks_play")).toBe(true);
    });
  });

  it("says when a rating given in a playlist was not kept", async () => {
    backend({ overrides: { tracks_mark: refuse({ code: "database", message: "locked" }) } });
    const app = await renderApp();
    await openPlaylists(app);
    const grid = await playlistGrid(app, "Apéro jazz", 24);
    await app.user.click(app.within(grid).getAllByRole("row")[1]);
    await app.user.keyboard("3");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Favori ou note non enregistré : Erreur de la base de Kanade : locked",
    );
  });

  it("tells about tracks its library leaves out, and takes them out", async () => {
    const playlists: Playlists = {
      folders: [],
      playlists: [
        { id: 1, name: "Mêlée", folder: null, tracks: [1_000_001, 999], changedMs: 1, rule: null },
      ],
      auto: [],
    };
    const { edits } = backend({ overrides: { playlists_get: () => playlists } });
    const app = await renderApp();
    await openPlaylists(app);
    expect(
      await app.screen.findByText(/1 morceau de cette liste est exclu de sa bibliothèque/),
    ).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Les retirer de la liste" }));
    expect(edits()).toEqual([{ kind: "remove", id: 1, tracks: [999] }]);
  });
});

describe("Import and export", () => {
  it("imports a M3U playlist, then Ongaku's backup, and says what it found", async () => {
    backend();
    const app = await renderApp();
    await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    await createOrImport(app, "Importer…");
    const report = app.within(await app.screen.findByRole("region", { name: "Import de listes" }));
    expect(
      report.getByText("« Soirée d'été » : 8 morceaux retrouvés sur 10 ; 2 introuvables."),
    ).toBeTruthy();
    expect(report.getByText("1 adresse web écartée ; 1 ligne non comprise.")).toBeTruthy();
    expect(report.getByText("2 morceaux introuvables dans tes bibliothèques")).toBeTruthy();
    expect(report.getByText("Ligne 23 (adresse web) : https://radio.example/flux")).toBeTruthy();
    expect(heading(app)).toBe("Soirée d'été");
    await playlistGrid(app, "Soirée d'été", 8);

    await createOrImport(app, "Importer…");
    await app.waitFor(() => {
      expect(
        report.getByText("« Voiture (2) » : 5 morceaux retrouvés sur 6 ; 1 introuvable."),
      ).toBeTruthy();
    });
    expect(report.getByText("« Course à pied » : 5 morceaux retrouvés sur 5.")).toBeTruthy();
    // Its playlists by rule (KAN-57): made again, a folder to check, one refused.
    expect(
      plain(report.getByText(/^« Années 80 »/).textContent).replace(/\d+ morceaux?/, "N morceaux"),
    ).toBe("« Années 80 » : liste par règle, N morceaux pour l'instant.");
    expect(report.getByText(/^« Rock de mon dossier »/).textContent).toMatch(
      /pour l'instant\. Son dossier « Rock » se lit depuis la racine de chaque bibliothèque : vérifie qu'il y est\.$/,
    );
    expect(report.getByText(/^« Tout »/).textContent).toBe(
      "« Tout » : non importée. Cette règle n'a ni condition ni limite : elle prendrait toute la musique.",
    );
    expect(app.screen.getByRole("button", { name: /^Rock de mon dossier/ })).toBeTruthy();
    expect(report.queryByText("Lignes écartées")).toBeNull();
    await app.user.click(report.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("region", { name: "Import de listes" })).toBeNull();
  });

  it("lists the first tracks not found, and says when a backup has no playlist", async () => {
    let answer: Imported | null = {
      kind: "m3u",
      name: "Perdus",
      entries: Array.from({ length: 205 }, (_, i) => ({
        line: i + 1,
        text: `perdu ${String(i)}.mp3`,
        path: `E:\\perdu ${String(i)}.mp3`,
        artist: null,
        title: null,
        seconds: null,
      })),
      leftOut: [],
      moreLeftOut: 4,
      beyond: 0,
    };
    backend({ overrides: { playlist_import: () => answer } });
    const app = await renderApp();
    await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    await createOrImport(app, "Importer…");
    const report = app.within(await app.screen.findByRole("region", { name: "Import de listes" }));
    expect(report.getAllByRole("listitem")).toHaveLength(200);
    expect(report.getByText("… et 5 autres.")).toBeTruthy();
    expect(report.getByText("4 lignes non comprises.")).toBeTruthy();

    answer = { kind: "ongaku", playlists: [], ruleLists: [] };
    await createOrImport(app, "Importer…");
    expect(
      await report.findByText("Cette sauvegarde ne contient aucune liste de lecture."),
    ).toBeTruthy();

    // The dialog closed: nothing changes.
    answer = null;
    await createOrImport(app, "Importer…");
    expect(report.getByText("Cette sauvegarde ne contient aucune liste de lecture.")).toBeTruthy();
  });

  it("names a playlist after its file when the edit says no more", async () => {
    backend({
      overrides: {
        playlists_edit: () => ({
          playlists: { folders: [], playlists: [], auto: [] },
          created: null,
          added: 0,
          already: 0,
        }),
      },
    });
    const app = await renderApp();
    const side = await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    // An automatic playlist copied: named as it was (KAN-57).
    await app.user.click(side.getByRole("button", { name: /^Top 50/ }));
    await chooseMore(app, "Copier en liste");
    expect((await app.screen.findByRole("status")).textContent).toBe("Liste « Top 50 » créée.");
    await createOrImport(app, "Importer…");
    expect(
      await app.screen.findByText(
        "« Soirée d'été » : 8 morceaux retrouvés sur 10 ; 2 introuvables.",
      ),
    ).toBeTruthy();
    await createOrImport(app, "Importer…");
    expect(
      await app.screen.findByText("« Années 80 » : liste par règle, 0 morceau pour l'instant."),
    ).toBeTruthy();
  });

  it("says why a file could not be imported", async () => {
    backend({ overrides: { playlist_import: refuse({ code: "not_playlist_file" }) } });
    const app = await renderApp();
    await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    await createOrImport(app, "Importer…");
    expect((await app.screen.findByRole("alert")).textContent).toContain(
      "Ce fichier n'est pas une liste de lecture",
    );
  });

  it("exports a playlist with the paths chosen", async () => {
    let saved: { tracks: number } | null = null;
    const { calls } = backend({
      overrides: {
        playlist_export: () => saved,
      },
    });
    const app = await renderApp();
    await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    await chooseMore(app, "Exporter en liste M3U8…");
    const window = { name: "Exporter « Apéro jazz » en liste M3U8" };
    const options = app.within(app.screen.getByRole("dialog", window));
    expect(options.getByRole("radio", { name: /Chemins relatifs/ })).toHaveProperty(
      "checked",
      true,
    );
    await app.user.click(options.getByRole("radio", { name: "Chemins complets" }));
    await app.user.click(options.getByRole("checkbox", { name: /« \/ »/ }));
    // The dialog closed: the options stay.
    await app.user.click(options.getByRole("button", { name: "Choisir le fichier…" }));
    expect(calls.find((c) => c.cmd === "playlist_export")?.args).toEqual({
      id: 1,
      options: { relative: false, slash: true },
    });
    expect(app.screen.getByRole("dialog", window)).toBeTruthy();
    saved = { tracks: 24 };
    await app.user.click(options.getByRole("button", { name: "Choisir le fichier…" }));
    expect((await app.screen.findByRole("status")).textContent).toBe(
      "24 morceaux enregistrés dans la liste M3U8.",
    );
    expect(app.screen.queryByRole("dialog")).toBeNull();
    // Back to relative paths, then given up.
    await chooseMore(app, "Exporter en liste M3U8…");
    await app.user.click(app.screen.getByRole("radio", { name: /Chemins relatifs/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("says why a playlist could not be exported", async () => {
    backend({ overrides: { playlist_export: refuse({ code: "io", message: "disque plein" }) } });
    const app = await renderApp();
    await openPlaylists(app);
    await chooseMore(app, "Exporter en liste M3U8…");
    await app.user.click(app.screen.getByRole("button", { name: "Choisir le fichier…" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de fichier : disque plein",
    );
  });
});

describe("Ajouter à une liste", () => {
  async function musicRows(app: App) {
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
    });
    return app.within(grid).getAllByRole("row").slice(1);
  }

  it("adds from the music's menu to a playlist, or a new one, and says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { edits } = backend();
    const app = await renderApp();
    const rows = await musicRows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: rows[0] });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    const menu = app.within(app.screen.getByRole("menu"));
    expect(menu.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      // The last three changed first, then the others (KAN-187).
      "Nouvelle liste…",
      "Voiture50",
      "Apéro jazz24",
      "Découvertes0",
      "Dîner12",
    ]);
    // Few enough to be read at once: no field.
    expect(menu.queryByRole("searchbox")).toBeNull();
    // The arrows go along them.
    expect(document.activeElement?.textContent).toBe("Nouvelle liste…");
    await app.user.keyboard("{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("Voiture50");
    await app.user.click(menu.getByRole("menuitem", { name: /^Découvertes/ }));
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(await app.screen.findByText("1 morceau ajouté à « Découvertes ».")).toBeTruthy();
    // Said for a moment.
    await app.act(() => vi.advanceTimersByTimeAsync(8_000));
    await app.waitFor(() => {
      expect(app.screen.queryByText("1 morceau ajouté à « Découvertes ».")).toBeNull();
    });

    await app.user.pointer({ keys: "[MouseRight]", target: rows[0] });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    await app.user.click(app.screen.getByRole("menuitem", { name: /^Découvertes/ }));
    expect(await app.screen.findByText("Déjà dans « Découvertes ».")).toBeTruthy();

    await app.user.pointer({ keys: "[MouseRight]", target: rows[1] });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    await app.user.click(app.screen.getByRole("menuitem", { name: "Nouvelle liste…" }));
    const name = app.screen.getByRole("textbox", { name: "Nom de la nouvelle liste" });
    // The keys typed stay in the field: the menu does not take them.
    await app.user.type(name, "Soir{ArrowLeft}{Escape}");
    expect(app.screen.getByRole("menuitem", { name: "Nouvelle liste…" })).toBeTruthy();
    await app.user.click(app.screen.getByRole("menuitem", { name: "Nouvelle liste…" }));
    await app.user.type(app.screen.getByRole("textbox"), "Soirée calme{Enter}");
    expect(await app.screen.findByText("1 morceau ajouté à « Soirée calme ».")).toBeTruthy();
    expect(edits().slice(-1)[0]).toEqual({
      kind: "create",
      name: "Soirée calme",
      folder: null,
      tracks: [expect.any(Number)],
    });
  });

  it("adds to the last one used in two clicks, and finds one among many (KAN-187)", async () => {
    const { edits, mock } = backend();
    for (const name of ["Route de nuit", "Dimanche", "Été", "Café du matin"]) {
      mock.handle("playlists_edit", { edit: { kind: "create", name, folder: null, tracks: [] } });
    }
    const app = await renderApp();
    const rows = await musicRows(app);
    const choose = async (row: HTMLElement) => {
      await app.user.pointer({ keys: "[MouseRight]", target: row });
      await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
      return app.within(app.screen.getByRole("menu"));
    };
    const offered = (menu: Awaited<ReturnType<typeof choose>>) =>
      menu.getAllByRole("menuitem").map((i) => i.textContent);
    let menu = await choose(rows[0]);
    await app.user.click(menu.getByRole("menuitem", { name: /^Dîner/ }));
    expect(await app.screen.findByText("1 morceau ajouté à « Dîner ».")).toBeTruthy();
    menu = await choose(rows[1]);
    expect(offered(menu).slice(0, 2)).toEqual(["Nouvelle liste…", "Dîner13"]);

    // The field has the keyboard, and finds a name without its accents.
    const field = menu.getByRole("searchbox", { name: "Chercher une liste" });
    expect(document.activeElement).toBe(field);
    await app.user.keyboard("ete");
    expect(offered(menu)).toEqual(["Nouvelle liste…", "Été0"]);
    expect(menu.getByRole("menuitem", { name: /^Été/ }).querySelector("mark")?.textContent).toBe(
      "Été",
    );
    await app.user.keyboard(" rien{Enter}");
    expect(offered(menu)).toEqual(["Nouvelle liste…"]);
    expect(menu.getByRole("status").textContent).toBe("Aucune liste ne porte ce nom.");
    // Down goes to the first one; a letter goes back to the field.
    await app.user.clear(field);
    await app.user.keyboard("{Enter}{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("Dîner13");
    await app.user.keyboard("nuit");
    expect(field).toHaveProperty("value", "nuit");
    expect(offered(menu)).toEqual(["Nouvelle liste…", "Route de nuit0"]);
    // A new name given up: back in the field, as it was.
    await app.user.click(menu.getByRole("menuitem", { name: "Nouvelle liste…" }));
    expect(menu.queryByRole("searchbox")).toBeNull();
    await app.user.keyboard("nom{Escape}");
    expect(document.activeElement).toBe(menu.getByRole("searchbox"));
    // Enter adds to the first one found.
    await app.user.keyboard("{Enter}");
    expect(await app.screen.findByText("1 morceau ajouté à « Route de nuit ».")).toBeTruthy();
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(edits()).toHaveLength(2);
  });

  it("says why tracks were not added", async () => {
    backend({ overrides: { playlists_edit: refuse({ code: "playlist_full", max: 100_000 }) } });
    const app = await renderApp();
    const rows = await musicRows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: rows[0] });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    await app.user.click(app.screen.getByRole("menuitem", { name: /^Voiture/ }));
    expect(plain((await app.screen.findByRole("alert")).textContent)).toBe(
      "Une liste de lecture contient au plus 100 000 morceaux.",
    );
    // A new playlist refused too: said under its name.
    await app.user.click(app.screen.getByRole("menuitem", { name: "Nouvelle liste…" }));
    await app.user.type(app.screen.getByRole("textbox"), "Pleine{Enter}");
    await app.waitFor(() => {
      expect(app.screen.getAllByRole("alert")).toHaveLength(1);
    });
  });

  it("makes a new playlist when the playlists could not be read", async () => {
    const { edits } = backend({
      overrides: { playlists_get: refuse({ code: "database", message: "locked" }) },
    });
    const app = await renderApp();
    const rows = await musicRows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: rows[0] });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    expect(app.screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Nouvelle liste…",
    ]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Nouvelle liste…" }));
    await app.user.type(app.screen.getByRole("textbox"), "Neuve{Enter}");
    expect(await app.screen.findByText("1 morceau ajouté à « Neuve ».")).toBeTruthy();
    expect(edits()).toHaveLength(1);
  });

  it("adds an album's or an artist's tracks, from a button under its name", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await musicRows(app);
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    const grid = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(grid).findAllByRole("option"))[0]);
    const add = await app.screen.findByRole("button", { name: "Ajouter à une liste…" });
    await app.user.click(add);
    expect(add.getAttribute("aria-expanded")).toBe("true");
    // Escape closes it, and the album stays.
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog", { name: "Ajouter à une liste" })).toBeNull();
    const albumTitle = () =>
      app.within(app.screen.getByRole("main")).getByRole("heading", { level: 1 });
    expect(albumTitle()).toBeTruthy();
    await app.user.click(add);
    // Another key leaves it open, a click in it too.
    await app.user.keyboard("{Shift}");
    await app.user.click(app.screen.getByText("Ajouter à une liste"));
    expect(app.screen.getByRole("dialog", { name: "Ajouter à une liste" })).toBeTruthy();
    // A click away closes it.
    await app.user.click(albumTitle());
    expect(app.screen.queryByRole("dialog", { name: "Ajouter à une liste" })).toBeNull();
    await app.user.click(add);
    const chooser = app.within(app.screen.getByRole("dialog", { name: "Ajouter à une liste" }));
    await app.user.click(chooser.getByRole("button", { name: /^Voiture/ }));
    expect(app.screen.queryByRole("dialog", { name: "Ajouter à une liste" })).toBeNull();
    const album = edits().slice(-1)[0] as { kind: string; tracks: number[] };
    expect(album.kind).toBe("add");
    expect(album.tracks.length).toBeGreaterThan(0);

    await openTab(app, "Artistes");
    const artists = await app.screen.findByRole("listbox", { name: "Artistes : Toute la musique" });
    await app.user.click((await app.within(artists).findAllByRole("option"))[0]);
    await app.user.click(await app.screen.findByRole("button", { name: "Ajouter à une liste…" }));
    const chosen = app.within(app.screen.getByRole("dialog", { name: "Ajouter à une liste" }));
    await app.user.click(chosen.getByRole("button", { name: /^Dîner/ }));
    expect((edits().slice(-1)[0] as { kind: string }).kind).toBe("add");
  });

  it("saves the queue as a playlist", async () => {
    const { edits, calls } = backend({ stepMs: 400, trackScale: 0.0002 });
    const app = await renderApp();
    const rows = await musicRows(app);
    await app.user.dblClick(rows[0]);
    const bar = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    await app.user.click(await bar.findByRole("button", { name: "File d'attente" }));
    const panel = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    await app.user.click(panel.getByRole("button", { name: "Enregistrer comme liste…" }));
    await app.user.click(panel.getByRole("button", { name: "Annuler" }));
    await app.user.click(panel.getByRole("button", { name: "Enregistrer comme liste…" }));
    await app.user.type(
      panel.getByRole("textbox", { name: "Nom de la nouvelle liste" }),
      "voiture{Enter}",
    );
    expect(panel.getByRole("alert").textContent).toContain("déjà pris");
    await app.user.type(panel.getByRole("textbox"), "{Control>}a{/Control}Ce soir{Enter}");
    await app.waitFor(() => {
      expect(edits().slice(-1)[0]).toMatchObject({ kind: "create", name: "Ce soir" });
    });
    const made = edits().slice(-1)[0] as { tracks: number[] };
    expect(made.tracks).toHaveLength(rows.length);
    // Its ids only, not each track read again (KAN-87).
    expect(calls.filter((c) => c.cmd === "audio_queue_ids")).toHaveLength(1);
    expect(calls.filter((c) => c.cmd === "audio_queue").map((c) => c.args)).not.toContainEqual(
      expect.objectContaining({ count: rows.length }),
    );
    expect(panel.queryByRole("textbox")).toBeNull();
  });

  it("saves the queue even when the playlists could not be read", async () => {
    const { edits } = backend({
      stepMs: 400,
      trackScale: 0.0002,
      overrides: { playlists_get: refuse({ code: "database", message: "locked" }) },
    });
    const app = await renderApp();
    const rows = await musicRows(app);
    await app.user.dblClick(rows[0]);
    const bar = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    await app.user.click(await bar.findByRole("button", { name: "File d'attente" }));
    const panel = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    await app.user.click(panel.getByRole("button", { name: "Enregistrer comme liste…" }));
    await app.user.type(panel.getByRole("textbox"), "Neuve{Enter}");
    await app.waitFor(() => {
      expect(edits()).toHaveLength(1);
    });
  });

  it("reads the playlists again when a library changes", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "playlists_get")).toHaveLength(1);
    });
    await emit(LIBRARY_EVENTS.changed);
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "playlists_get")).toHaveLength(2);
    });
  });
});

describe("Playlists by rule and automatic playlists (KAN-57)", () => {
  /** The page's own column, in the médiathèque. */
  const sideOf = (app: App) =>
    app.within(app.screen.getByRole("navigation", { name: "Listes de lecture" }));
  const lastEdit = (edits: () => PlaylistEdit[]) => edits().slice(-1)[0];

  it("shows a playlist by rule: its rule in words, its tracks in its order", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await app.user.click(await sideOf(app).findByRole("button", { name: /^Longues écoutes/ }));
    expect(heading(app)).toBe("Longues écoutes");
    expect(app.screen.getByText("Liste par règle", { selector: ".page-kind" })).toBeTruthy();
    expect(app.screen.getByText(/^Durée de 6:00 ou plus/).textContent).toBe(
      "Durée de 6:00 ou plus · par artiste, album et piste · 2 h au plus",
    );
    const grid = await playlistGrid(app, "Longues écoutes", 17);
    for (const sort of app.within(grid).getAllByRole("button", { name: /^(Titre|Artiste)/ })) {
      expect(sort).toHaveProperty("disabled", true);
    }
    // Its tracks come from its rule: nothing dropped joins it.
    expect(
      app.screen.getByRole("region", { name: "Longues écoutes" }).getAttribute("data-drop"),
    ).toBeNull();
    expect(entriesOf(await openMore(app))).toEqual([
      "Lire ensuite",
      "Ajouter à la file d'attente",
      "Modifier la règle…",
      "Figer…",
      "Renommer…",
      "Dupliquer",
      "Ranger dans un groupe",
      "Écrire les notes dans les fichiers…",
      "Envoyer vers un dossier…",
      "Envoyer vers le téléphone",
      "Exporter en liste M3U8…",
      "Supprimer la liste",
    ]);
    await app.user.keyboard("{Escape}");

    // At random, it can be shuffled again; empty, it says why.
    await app.user.click(sideOf(app).getByRole("button", { name: /^Rock des années 90/ }));
    expect(app.screen.getByText(/Aucun morceau ne répond à cette règle/)).toBeTruthy();
    await chooseMore(app, "Remélanger");
    await app.waitFor(() => {
      expect(lastEdit(edits)).toMatchObject({ kind: "setRule", id: 5 });
    });
    const shuffled = lastEdit(edits) as Extract<PlaylistEdit, { kind: "setRule" }>;
    expect(shuffled.rule).toEqual({
      genre: "Rock",
      yearFrom: 1990,
      yearTo: 1999,
      order: "random",
      seed: expect.any(Number) as number,
      limit: { unit: "tracks", value: 50 },
    });
  });

  it("changes a rule, says what it would hold, and what is wrong", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await app.user.click(await sideOf(app).findByRole("button", { name: /^Longues écoutes/ }));
    await chooseMore(app, "Modifier la règle…");
    const form = app.within(app.screen.getByRole("form", { name: "Modifier la règle" }));
    const minimum = form.getByRole("textbox", { name: "Durée de" });
    expect(document.activeElement).toBe(form.getByRole("combobox", { name: "Genre" }));
    expect(minimum).toHaveProperty("value", "6:00");
    expect(form.getByRole("checkbox", { name: "Au plus" })).toHaveProperty("checked", true);
    expect(form.getByRole("combobox", { name: "Unité de la limite" })).toHaveProperty(
      "value",
      "hours",
    );
    // What it holds, once the form rests.
    await app.waitFor(() => {
      expect(plain(form.getByRole("status").textContent)).toMatch(/^17 morceaux · 1 h 5\d min · /);
    });

    await app.user.clear(minimum);
    await app.user.type(minimum, "six");
    expect(form.getByRole("status").textContent).toBe(
      "Une durée s'écrit 3:30, ou en secondes (210).",
    );
    const save = form.getByRole("button", { name: "Enregistrer la règle" });
    expect(save).toHaveProperty("disabled", true);
    await app.user.clear(minimum);
    expect(form.getByRole("status").textContent).toBe("Calcul de ce que la règle prend…");
    await app.user.type(minimum, "5:00");
    await app.user.selectOptions(form.getByRole("combobox", { name: "Qualité" }), "Sans perte");
    await app.user.selectOptions(form.getByRole("combobox", { name: "Bibliothèque" }), "Musique");
    await app.user.click(save);
    await app.waitFor(() => {
      expect(app.screen.queryByRole("form")).toBeNull();
    });
    expect(lastEdit(edits)).toEqual({
      kind: "setRule",
      id: 6,
      rule: {
        minSeconds: 300,
        lossless: true,
        library: 1,
        order: "library",
        limit: { unit: "minutes", value: 120 },
      },
    });
    expect(app.screen.getByText(/^Durée de 5:00 ou plus/).textContent).toBe(
      "Durée de 5:00 ou plus, sans perte, bibliothèque « Musique » · par artiste, album et piste · 2 h au plus",
    );

    // Échap or « Annuler » leave it as it was.
    await chooseMore(app, "Modifier la règle…");
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("form")).toBeNull();
    await chooseMore(app, "Modifier la règle…");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("form")).toBeNull();
    expect(edits()).toHaveLength(1);

    // At random, another order and back: the same draw.
    await app.user.click(sideOf(app).getByRole("button", { name: /^Rock des années 90/ }));
    await chooseMore(app, "Modifier la règle…");
    const order = app.screen.getByRole("combobox", { name: "Ordre" });
    await app.user.selectOptions(order, "Par artiste, album et piste");
    await app.user.selectOptions(order, "Au hasard");
    await app.user.click(app.screen.getByRole("button", { name: "Enregistrer la règle" }));
    await app.waitFor(() => {
      expect(edits()).toHaveLength(2);
    });
    expect(lastEdit(edits)).toMatchObject({ kind: "setRule", id: 5, rule: { seed: 7 } });
  });

  it("makes a new playlist by rule, in the folder shown", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    await createOrImport(app, "Nouvelle liste par règle…");
    const form = app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    const name = form.getByRole("textbox", { name: "Nom de la liste" });
    expect(document.activeElement).toBe(name);
    expect(form.getByRole("status").textContent).toBe(
      "Choisis au moins une condition ou une limite : sans elles, la liste prendrait toute la musique.",
    );
    const create = form.getByRole("button", { name: "Créer la liste" });
    expect(create).toHaveProperty("disabled", true);

    // The decades of the tracks, the latest first; one fills both years.
    const decade = form.getByRole("combobox", { name: "ou la décennie" });
    const offered = app.within(decade).getAllByRole("option").slice(1);
    expect(offered.length).toBeGreaterThan(0);
    const latest = (offered[0] as HTMLOptionElement).value;
    await app.user.selectOptions(decade, latest);
    expect(form.getByRole("textbox", { name: "Années de" })).toHaveProperty("value", latest);
    expect(form.getByRole("textbox", { name: "Jusqu'à l'année" })).toHaveProperty(
      "value",
      String(Number(latest) + 9),
    );
    await app.user.click(form.getByRole("checkbox", { name: "Au plus" }));
    await app.user.selectOptions(form.getByRole("combobox", { name: "Unité de la limite" }), "Go");
    await app.user.selectOptions(form.getByRole("combobox", { name: "Ordre" }), "Au hasard");
    await app.user.selectOptions(form.getByRole("combobox", { name: "Note" }), "2 étoiles ou plus");

    await app.user.click(create);
    expect(form.getByRole("alert").textContent).toBe("Il faut un nom.");
    await app.user.type(name, "voiture{Enter}");
    expect(form.getByRole("alert").textContent).toBe(
      "Le nom « voiture » est déjà pris : choisis-en un autre.",
    );
    await app.user.clear(name);
    await app.user.type(name, "Ma décennie{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Ma décennie");
    });
    expect(lastEdit(edits)).toEqual({
      kind: "createRule",
      name: "Ma décennie",
      folder: 1,
      rule: {
        yearFrom: Number(latest),
        yearTo: Number(latest) + 9,
        minRating: 2,
        order: "random",
        limit: { unit: "megabytes", value: 50 * 1024 },
        seed: expect.any(Number) as number,
      },
    });
    // Back to « —, the decade empties both years.
    await createOrImport(app, "Nouvelle liste par règle…");
    const again = app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    await app.user.selectOptions(again.getByRole("combobox", { name: "ou la décennie" }), latest);
    await app.user.selectOptions(again.getByRole("combobox", { name: "ou la décennie" }), "—");
    expect(again.getByRole("textbox", { name: "Années de" })).toHaveProperty("value", "");
    await app.user.click(again.getByRole("button", { name: "Annuler" }));
    expect(heading(app)).toBe("Ma décennie");
  });

  it("offers the formats found, and tells what the Rust side refused", async () => {
    const fake = backend({
      overrides: {
        playlist_rule_preview: refuse({ code: "database", message: "locked" }),
        playlists_edit: refuse({ code: "invalid_rule", problem: "library" }),
      },
    });
    const { edits } = fake;
    const app = await renderApp();
    const side = await openPlaylists(app);
    await playlistGrid(app, "Apéro jazz", 24);
    // From a playlist in no folder.
    await app.user.click(side.getByRole("button", { name: /^Voiture/ }));
    await createOrImport(app, "Nouvelle liste par règle…");
    const form = app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    const formats = app.within(form.getByRole("group", { name: "Formats (un de ceux cochés)" }));
    const first = formats.getAllByRole("checkbox")[0];
    await app.user.click(first);
    expect(first).toHaveProperty("checked", true);
    await app.user.click(first);
    expect(first).toHaveProperty("checked", false);
    await app.user.type(form.getByRole("combobox", { name: "Genre" }), "Jazz");
    await app.user.type(form.getByRole("textbox", { name: "Artiste (ou invité)" }), "Nina");
    // Its folders: one blank row, then as many as wanted (KAN-129).
    expect(form.queryByRole("button", { name: /^Retirer le dossier/ })).toBeNull();
    await app.user.type(form.getByRole("textbox", { name: /^Dossier,/ }), "Rock");
    await app.user.click(form.getByRole("button", { name: "Ajouter un dossier" }));
    await app.user.type(form.getByRole("textbox", { name: /^Dossier 2,/ }), "Live");
    await app.user.selectOptions(
      form.getByRole("combobox", { name: "Bibliothèque du dossier 2" }),
      "OneDrive",
    );
    await app.user.click(form.getByRole("button", { name: "Retirer le dossier 1" }));
    expect(form.getByRole("textbox", { name: /^Dossier,/ })).toHaveProperty("value", "Live");
    await app.user.click(form.getByRole("button", { name: "Retirer le dossier" }));
    expect(form.getByRole("textbox", { name: /^Dossier,/ })).toHaveProperty("value", "");
    await app.user.selectOptions(
      form.getByRole("combobox", { name: "Bibliothèque du dossier" }),
      "OneDrive",
    );
    expect(form.getByRole("status").textContent).toBe(
      "Écris le dossier à suivre dans cette bibliothèque, ou retire sa ligne.",
    );
    await app.user.type(form.getByRole("textbox", { name: /^Dossier,/ }), "Live");
    await app.user.type(form.getByRole("textbox", { name: "Ajoutés depuis (jours)" }), "30");
    await app.user.selectOptions(form.getByRole("combobox", { name: "Bibliothèque" }), "Musique");
    await app.user.selectOptions(form.getByRole("combobox", { name: "Écoutes" }), "Au moins…");
    await app.user.type(form.getByRole("textbox", { name: "fois" }), "2");
    await app.user.type(form.getByRole("textbox", { name: "Années de" }), "1960");
    const lastYear = form.getByRole("textbox", { name: "Jusqu'à l'année" });
    const longest = form.getByRole("textbox", { name: "Durée jusqu'à" });
    await app.user.type(lastYear, "1969");
    await app.user.type(longest, "8:00");
    await app.user.click(form.getByRole("checkbox", { name: "Au plus" }));
    const most = form.getByRole("textbox", { name: "Limite" });
    await app.user.clear(most);
    await app.user.type(most, "20");
    expect(
      await form.findByText("Erreur de la base de Kanade : locked", { selector: "[role=status]" }),
    ).toBeTruthy();
    await app.user.type(form.getByRole("textbox", { name: "Nom de la liste" }), "Nina{Enter}");
    expect((await form.findByRole("alert")).textContent).toBe(
      "Cette bibliothèque n'existe plus : choisis-en une autre.",
    );
    expect(form.getByRole("button", { name: "Créer la liste" })).toHaveProperty("disabled", false);
    expect(edits()).toEqual([
      {
        kind: "createRule",
        name: "Nina",
        folder: null,
        rule: {
          order: "library",
          genre: "Jazz",
          artist: "Nina",
          yearFrom: 1960,
          yearTo: 1969,
          maxSeconds: 480,
          library: 1,
          folders: [{ library: 2, folder: "Live" }],
          minPlays: 2,
          addedDays: 30,
          limit: { unit: "tracks", value: 20 },
        },
      },
    ]);
    // A form with a problem is not sent, even submitted by hand.
    await app.user.clear(lastYear);
    await app.user.type(lastYear, "1950");
    app.fireEvent.submit(app.screen.getByRole("form"));
    expect(edits()).toHaveLength(1);

    // From a folder: made in it.
    await app.user.click(form.getByRole("button", { name: "Annuler" }));
    await app.user.click(side.getByRole("button", { name: /^Soirées/ }));
    await createOrImport(app, "Nouvelle liste par règle…");
    const other = app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    await app.user.type(other.getByRole("combobox", { name: "Genre" }), "Soul");
    await app.user.type(other.getByRole("textbox", { name: "Nom de la liste" }), "Soul{Enter}");
    await app.waitFor(() => {
      expect(edits()).toHaveLength(2);
    });
    expect(edits()[1]).toMatchObject({ kind: "createRule", folder: 1 });
  });

  it("freezes a playlist by rule into one by hand, once asked", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await app.user.click(await sideOf(app).findByRole("button", { name: /^Longues écoutes/ }));
    await playlistGrid(app, "Longues écoutes", 17);
    await chooseMore(app, "Figer…");
    const ask = app.screen.getByRole("alertdialog", { name: "Figer « Longues écoutes » ?" });
    expect(plain(ask.querySelector("p")?.textContent)).toBe(
      "Elle garde ses 17 morceaux d'aujourd'hui, devient une liste ordinaire et ne suit plus sa règle.",
    );
    await app.user.click(app.within(ask).getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await chooseMore(app, "Figer…");
    await app.user.click(app.screen.getByRole("button", { name: "Figer" }));
    expect((await app.screen.findByRole("status")).textContent).toBe(
      "« Longues écoutes » est figée : 17 morceaux gardés.",
    );
    expect(lastEdit(edits)).toEqual({ kind: "freeze", id: 6 });
    expect(entriesOf(await openMore(app))).not.toContain("Modifier la règle…");
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByText("Liste de lecture", { selector: ".page-kind" })).toBeTruthy();
    expect(sideOf(app).getByRole("button", { name: /^Longues écoutes/ }).textContent).toBe(
      "Longues écoutesListe · 17 morceaux",
    );
  });

  it("says why a playlist could not be frozen", async () => {
    backend({ overrides: { playlists_edit: refuse({ code: "playlist_by_hand" }) } });
    const app = await renderApp();
    await openPlaylists(app);
    await app.user.click(await sideOf(app).findByRole("button", { name: /^Longues écoutes/ }));
    await chooseMore(app, "Figer…");
    await app.user.click(app.screen.getByRole("button", { name: "Figer" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Cette liste n'a pas de règle : elle a peut-être été figée entre-temps.",
    );
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await app.user.click(sideOf(app).getByRole("button", { name: /^Top 50/ }));
    await chooseMore(app, "Copier en liste");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Cette liste n'a pas de règle : elle a peut-être été figée entre-temps.",
    );
    expect(heading(app)).toBe("Top 50");
  });

  it("waits for the tracks before showing an automatic playlist or a rule's choices", async () => {
    backend({ overrides: { tracks_list: () => new Promise(() => undefined) } });
    const app = await renderApp();
    const side = await openPlaylists(app);
    await app.user.click(await side.findByRole("button", { name: /^Top 50/ }));
    expect(app.screen.getByText("Chargement…")).toBeTruthy();
    await createOrImport(app, "Nouvelle liste par règle…");
    const form = app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    expect(form.queryByRole("group", { name: /^Formats/ })).toBeNull();
    expect(
      app.within(form.getByRole("combobox", { name: "ou la décennie" })).getAllByRole("option"),
    ).toHaveLength(1);
  });

  it("shows an automatic playlist, copies it into a playlist and sends it", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    await app.user.click(await sideOf(app).findByRole("button", { name: /^Top 50/ }));
    expect(heading(app)).toBe("Top 50");
    expect(app.screen.getByText("Liste automatique", { selector: ".page-kind" })).toBeTruthy();
    expect(
      app.screen.getByText("Les morceaux les plus écoutés avec le lecteur de Kanade."),
    ).toBeTruthy();
    const grid = await playlistGrid(app, "Top 50", 34);
    expect(app.within(grid).getAllByRole("columnheader")[0].getAttribute("aria-sort")).toBe("none");

    await chooseMore(app, "Envoyer vers un dossier…");
    const sending = await app.screen.findByRole("dialog", {
      name: "Envoyer vers un dossier : Top 50",
    });
    await app.user.click(app.within(sending).getByRole("button", { name: "Annuler" }));

    await chooseMore(app, "Copier en liste");
    expect((await app.screen.findByRole("status")).textContent).toBe("Liste « Top 50 » créée.");
    const copied = lastEdit(edits) as Extract<PlaylistEdit, { kind: "import" }>;
    expect([copied.kind, copied.name, copied.tracks.length]).toEqual(["import", "Top 50", 34]);
    expect(app.screen.getByText("Liste de lecture", { selector: ".page-kind" })).toBeTruthy();
    expect(
      sideOf(app)
        .getAllByRole("button", { name: /^Top 50/ })
        .map((b) => b.textContent),
    ).toEqual(["Top 50Liste · 34 morceaux", "Top 50Automatique · 34 morceaux"]);
  });

  it("keeps an automatic playlist shown once it holds nothing", async () => {
    let emptied = false;
    const fake = backend({
      overrides: {
        playlists_get: async (args) => {
          const real = (await handleMockCommand("playlists_get", args, {
            libraries: fake.mock,
          })) as Playlists;
          const emptying = (kind: string) => kind === "bestRated" || (emptied && kind === "top");
          return {
            ...real,
            auto: real.auto.map((a) => (emptying(a.kind) ? { ...a, tracks: [] } : a)),
          };
        },
      },
    });
    const app = await renderApp();
    await openPlaylists(app);
    await app.user.click(await sideOf(app).findByRole("button", { name: /^Top 50/ }));
    await playlistGrid(app, "Top 50", 34);
    // An empty one is not listed.
    expect(sideOf(app).queryByRole("button", { name: /^Mieux notés/ })).toBeNull();
    emptied = true;
    await emit(LIBRARY_EVENTS.changed);
    expect(await app.screen.findByText(/^Rien pour l'instant/)).toBeTruthy();
    expect(sideOf(app).getByRole("button", { name: /^Top 50/ }).textContent).toBe(
      "Top 50Automatique · 0 morceau",
    );
    // Nothing to do with it, and why.
    const more = app.within(await openMore(app));
    for (const name of ["Lire ensuite", "Copier en liste", "Envoyer vers un dossier…"]) {
      const entry = more.getByRole("menuitem", { name });
      expect(entry.getAttribute("aria-disabled")).toBe("true");
      expect(whyOf(entry)).toBe("Aucun morceau.");
    }
  });

  it("reads the playlists again, once, as tracks are played, rated or found", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await openPlaylists(app);
    const reads = () => calls.filter((c) => c.cmd === "playlists_get").length;
    await app.waitFor(() => {
      expect(reads()).toBe(1);
    });
    await emit(PLAYER_EVENTS.heard, { id: 1, plays: 1, playedMs: 1, skips: 0 });
    await emit(TRACKS_MARKED, { ids: [], favorite: null, rating: null });
    await emit(LIBRARY_EVENTS.updated, { libraryId: 1, added: 1, updated: 0, removed: 0 });
    expect(reads()).toBe(1);
    await app.waitFor(
      () => {
        expect(reads()).toBe(2);
      },
      { timeout: 2000 },
    );
    await emit(TRACKS_MARKED, { ids: [], favorite: null, rating: null });
    app.cleanup();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(reads()).toBe(2);
  });
});

describe("Réglages › Listes de lecture (KAN-57)", () => {
  async function openSettings(app: App) {
    await app.user.click(await app.screen.findByRole("button", { name: "Réglages" }));
    await app.user.click(app.screen.getByRole("button", { name: "Bibliothèque et listes" }));
    const title = await app.screen.findByRole("heading", { level: 2, name: "Listes de lecture" });
    return app.within(title.parentElement as HTMLElement);
  }

  it("sizes the automatic playlists, and reads them again", async () => {
    const { calls } = backend();
    const app = await renderApp();
    // On the page of each of them (KAN-178), which Réglages leads to.
    const section = await openSettings(app);
    expect(section.queryByRole("combobox")).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "sur la page de chacune" }));
    const size = app.screen.getByRole("combobox", { name: /^Les listes automatiques/ });
    await app.waitFor(() => {
      expect(size).toHaveProperty("disabled", false);
    });
    expect(size).toHaveProperty("value", "50");
    const reads = calls.filter((c) => c.cmd === "playlists_get").length;
    await app.user.selectOptions(size, "100 morceaux");
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "playlists_get").length).toBe(reads + 1);
    });
    const saved = calls.filter((c) => c.cmd === "settings_set").slice(-1)[0];
    expect(saved.args).toMatchObject({ settings: { autoListSize: 100 } });
    expect(size).toHaveProperty("value", "100");
  });

  it("keeps a folder of playlists, says how it stands, and stops", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const section = await openSettings(app);
    const choose = section.getByRole("button", { name: "Choisir un dossier…" });
    await app.waitFor(() => {
      expect(choose).toHaveProperty("disabled", false);
    });
    await app.user.click(choose);
    expect(plain((await section.findByText(/^Dossier :/)).textContent)).toBe(
      `Dossier : ${MOCK_LIST_FOLDER}`,
    );
    expect(plain(section.getByRole("status").textContent)).toMatch(/^5 listes à jour, le .+\.$/);
    expect(section.getByRole("listitem").textContent).toBe("Voiture");
    // The dialog closed: the folder stays.
    await app.user.click(section.getByRole("button", { name: "Changer de dossier…" }));
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "playlist_folder_pick")).toHaveLength(2);
    });
    expect(section.getByText(/^Dossier :/)).toBeTruthy();

    // Told by the Rust side as it writes there.
    const told = {
      folder: MOCK_LIST_FOLDER,
      files: 0,
      conflicts: [],
      error: null,
      updatedMs: null,
    };
    await emit(PLAYLIST_FOLDER_EVENT, told);
    expect((await section.findByRole("status")).textContent).toBe("Mise à jour en cours…");
    await emit(PLAYLIST_FOLDER_EVENT, { ...told, error: "accès refusé" });
    await app.waitFor(() => {
      expect(section.getByRole("status").textContent).toBe(
        "Impossible d'écrire dans ce dossier (accès refusé) : Kanade réessaie toutes les minutes.",
      );
    });
    expect(section.queryByRole("listitem")).toBeNull();

    await app.user.click(section.getByRole("button", { name: "Ne plus copier les listes" }));
    expect(await section.findByRole("button", { name: "Choisir un dossier…" })).toBeTruthy();
    expect(section.queryByText(/^Dossier :/)).toBeNull();
  });

  it("says why the folder could not be read or chosen", async () => {
    backend({
      overrides: {
        playlist_folder_get: refuse({ code: "database", message: "locked" }),
        playlist_folder_pick: refuse({ code: "database", message: "busy" }),
      },
    });
    const app = await renderApp();
    const section = await openSettings(app);
    expect((await section.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : locked",
    );
    // Nothing read: nothing to choose yet.
    expect(section.getByRole("button", { name: "Choisir un dossier…" })).toHaveProperty(
      "disabled",
      true,
    );
    app.cleanup();

    backend({ overrides: { playlist_folder_pick: refuse({ code: "database", message: "busy" }) } });
    const again = await renderApp();
    const other = await openSettings(again);
    const choose = other.getByRole("button", { name: "Choisir un dossier…" });
    await again.waitFor(() => {
      expect(choose).toHaveProperty("disabled", false);
    });
    await again.user.click(choose);
    expect((await other.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : busy",
    );
  });
});
