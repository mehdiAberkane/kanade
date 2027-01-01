// @vitest-environment jsdom
// The lines of the left column (KAN-185): a playlist, a group of them, an
// automatic one or a library is played and changed from there, by a right
// click, a double click or the keyboard, the page open left as it is.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { entriesOf, openSubMenu, whyOf } from "../dev/testMenus";
import { openPage } from "../dev/testPages";
import { cacheAppearance, DEFAULT_APPEARANCE, type Layout } from "../lib/appearance";
import type { AudioOutcome } from "../lib/audio";
import type { PlaylistEdit, Playlists } from "../lib/playlists";
import type { Players } from "../lib/player";
import type { TrackRow, TrackView } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}, layout: Layout = "library") {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.002 });
  const mock = libraries;
  cacheAppearance({ ...DEFAULT_APPEARANCE, layout });
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      const override = overrides[cmd];
      if (override) return override(args);
      if (cmd === "appearance_get") return { ...DEFAULT_APPEARANCE, layout };
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  /** What these commands were given, in order. */
  const given = (...cmds: string[]) => calls.filter((c) => cmds.includes(c.cmd)).map((c) => c.args);
  const edits = () => given("playlists_edit").map((args) => args.edit as PlaylistEdit);
  const playlists = () => mock.handle("playlists_get", undefined) as Playlists;
  return { given, edits, playlists, mock };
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
  const user = userEvent.setup();
  const { screen, within, fireEvent, waitFor } = rtl;
  /** A line of the column, by the start of its name. */
  const line = (name: RegExp) =>
    within(screen.getByRole("region", { name: "Médiathèque" })).getByRole("button", { name });
  await waitFor(() => {
    line(/^Apéro jazz/);
    line(/^OneDrive/);
  });
  /** Its menu, by a right click. */
  const menuOf = (name: RegExp) => {
    fireEvent.contextMenu(line(name), { clientX: 90, clientY: 300 });
    return screen.getByRole("menu", { name: /^Actions sur / });
  };
  const choose = async (name: RegExp, entry: string) => {
    menuOf(name);
    await user.click(screen.getByRole("menuitem", { name: entry }));
  };
  const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
  return { ...rtl, user, line, menuOf, choose, heading };
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  document.documentElement.removeAttribute("data-layout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

const LISTENS = ["Lire", "Lire ensuite", "Ajouter à la file d'attente"];

describe("a playlist of the column", () => {
  it("plays from its menu, then goes after or into the queue, the page left open", async () => {
    const { given, playlists } = backend();
    const app = await renderApp();
    await openPage(app, "Santé");
    const { tracks } = playlists().playlists.find((p) => p.name === "Apéro jazz") ?? { tracks: [] };
    const menu = app.menuOf(/^Apéro jazz/);
    expect(entriesOf(menu)).toEqual([
      ...LISTENS,
      "Renommer…",
      "Dupliquer",
      "Ranger dans un groupe",
      "Exporter en liste M3U8…",
      "Supprimer la liste",
    ]);
    await app.user.click(app.within(menu).getByRole("menuitem", { name: "Lire" }));
    await app.waitFor(() => {
      expect(given("audio_add")).toHaveLength(1);
    });
    await app.choose(/^Apéro jazz/, "Lire ensuite");
    await app.choose(/^Apéro jazz/, "Ajouter à la file d'attente");
    await app.waitFor(() => {
      expect(given("audio_add")).toEqual(
        [
          { mode: "play", origin: { kind: "playlist", id: 1 } },
          { mode: "next", origin: null },
          { mode: "last", origin: { kind: "playlist", id: 1 } },
        ].map((how) => ({ ids: tracks, start: null, allowOnline: false, ...how })),
      );
    });
    expect(app.heading()).toBe("Santé");
  });

  it("plays by a double click, which never stops it; Ctrl+Enter pauses and resumes it", async () => {
    const { given } = backend();
    const app = await renderApp();
    await app.user.dblClick(app.line(/^Apéro jazz/));
    // Its page opens too, as by a click.
    expect(app.heading()).toBe("Apéro jazz");
    const player = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    await app.waitFor(() => {
      expect(app.line(/^Apéro jazz/).textContent).toContain("En lecture");
    });
    await app.user.dblClick(app.line(/^Apéro jazz/));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(given("audio_add")).toHaveLength(1);
    expect(given("audio_control")).toEqual([]);

    app.line(/^Apéro jazz/).focus();
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(await player.findByRole("button", { name: "Lecture" })).toBeTruthy();
    // Paused, the double click goes on with it.
    await app.user.dblClick(app.line(/^Apéro jazz/));
    expect(await player.findByRole("button", { name: "Pause" })).toBeTruthy();
    expect(given("audio_control")).toEqual(Array(2).fill({ control: { action: "toggle" } }));
  });

  it("is renamed under its line, by its menu or F2", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await app.choose(/^Voiture/, "Renommer…");
    const field = app.screen.getByRole("textbox", { name: "Nouveau nom de la liste" });
    expect(document.activeElement).toBe(field);
    expect(field).toHaveProperty("value", "Voiture");
    // Another's name is refused, one of its own in other letters is not.
    await app.user.keyboard("apéro jazz{Enter}");
    expect(app.screen.getByRole("alert").textContent).toContain("déjà pris");
    await app.user.clear(field);
    await app.user.keyboard("Route{Enter}");
    await app.waitFor(() => {
      expect(document.activeElement).toBe(app.line(/^Route/));
    });
    expect(edits()).toEqual([{ kind: "rename", id: 3, name: "Route" }]);
    expect(app.heading()).toBe("Toute la musique");

    await app.user.keyboard("{F2}");
    expect(document.activeElement?.tagName).toBe("INPUT");
    await app.user.keyboard("{Escape}");
    expect(document.activeElement).toBe(app.line(/^Route/));
    // Another page opened: given up.
    await app.user.keyboard("{F2}");
    await openPage(app, "Santé");
    expect(app.screen.queryByRole("textbox", { name: "Nouveau nom de la liste" })).toBeNull();
  });

  it("is copied, filed and exported", async () => {
    const { edits, given } = backend();
    const app = await renderApp();
    await app.choose(/^Voiture/, "Dupliquer");
    const notice = await app.screen.findByText(/^Liste « Voiture.+ » créée\.$/);
    expect(app.heading()).toBe("Toute la musique");
    app.menuOf(/^VoitureListe/);
    await openSubMenu(app, "Ranger dans un groupe");
    await app.user.click(app.screen.getByRole("menuitemradio", { name: "Soirées" }));
    await app.waitFor(() => {
      expect(edits()).toEqual([
        { kind: "duplicate", id: 3 },
        { kind: "moveTo", id: 3, folder: 1 },
      ]);
    });
    // What was copied opens from its notice.
    await app.user.click(
      app
        .within(notice.closest(".toast") as HTMLElement)
        .getByRole("button", { name: "Ouvrir la liste" }),
    );
    expect(app.heading()).toMatch(/^Voiture ./);

    await app.choose(/^Apéro jazz/, "Exporter en liste M3U8…");
    const asked = app.within(app.screen.getByRole("dialog"));
    await app.user.click(asked.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.choose(/^Apéro jazz/, "Exporter en liste M3U8…");
    await app.user.click(app.screen.getByRole("button", { name: "Choisir le fichier…" }));
    await app.waitFor(() => {
      expect(app.screen.queryByRole("dialog")).toBeNull();
    });
    expect(given("playlist_export")).toEqual([
      { id: 1, options: { relative: true, slash: false } },
    ]);
  });

  it("is deleted, and its page shows another only if it was open", async () => {
    const { edits } = backend();
    const app = await renderApp();
    await app.choose(/^Voiture/, "Supprimer la liste");
    await app.screen.findByText(/« Voiture » supprimée/);
    expect(app.heading()).toBe("Toute la musique");
    await app.user.click(app.line(/^Longues écoutes/));
    expect(app.heading()).toBe("Longues écoutes");
    await app.choose(/^Longues écoutes/, "Supprimer la liste");
    await app.waitFor(() => {
      expect(app.heading()).toBe("Apéro jazz");
    });
    expect(edits().map((e) => e.kind)).toEqual(["delete", "delete"]);
  });

  it("stays as it was, and says why, when its change is refused", async () => {
    backend({ playlists_edit: refuse({ code: "playlist_not_found" }) });
    const app = await renderApp();
    await app.choose(/^Voiture/, "Dupliquer");
    const why = await app.screen.findByRole("alert");
    expect(why.textContent).not.toBe("");
    await app.choose(/^Voiture/, "Supprimer la liste");
    expect(app.line(/^Voiture/)).toBeTruthy();
  });

  it("offers nothing to play while it is empty, and says so", async () => {
    const { given } = backend();
    const app = await renderApp();
    const menu = app.within(app.menuOf(/^Découvertes/));
    for (const name of LISTENS) {
      expect(whyOf(menu.getByRole("menuitem", { name }))).toBe("Aucun morceau.");
    }
    await app.user.keyboard("{Escape}");
    await app.user.dblClick(app.line(/^Découvertes/));
    expect(await app.screen.findByText("« Découvertes » n'a aucun morceau à lire.")).toBeTruthy();
    expect(given("audio_add")).toEqual([]);
  });

  it("says that the tracks are not read", async () => {
    backend({ tracks_list: refuse("locked") });
    const app = await renderApp();
    await app.choose(/^Apéro jazz/, "Lire");
    expect(
      await app.screen.findByText(/Les morceaux des bibliothèques ne se lisent pas/),
    ).toBeTruthy();
  });
});

describe("the other lines", () => {
  it("play a group's playlists one after the other, rename it and delete it", async () => {
    const { given, edits, playlists } = backend();
    const app = await renderApp();
    const all = playlists().playlists.filter((p) => p.folder === 1);
    expect(entriesOf(app.menuOf(/^Soirées/))).toEqual([
      ...LISTENS,
      "Renommer…",
      "Supprimer le groupe",
    ]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Lire" }));
    await app.waitFor(() => {
      expect(given("audio_add")).toEqual([
        {
          ids: [...new Set(all.flatMap((p) => p.tracks))],
          start: null,
          mode: "play",
          allowOnline: false,
          origin: { kind: "folder", id: 1 },
        },
      ]);
    });
    await app.choose(/^Soirées/, "Renommer…");
    await app.user.clear(app.screen.getByRole("textbox", { name: "Nouveau nom du groupe" }));
    await app.user.keyboard("Fêtes{Enter}");
    await app.waitFor(() => {
      expect(app.line(/^Fêtes/)).toBeTruthy();
    });
    await app.choose(/^Fêtes/, "Supprimer le groupe");
    await app.waitFor(() => {
      expect(edits()).toEqual([
        { kind: "renameFolder", id: 1, name: "Fêtes" },
        { kind: "deleteFolder", id: 1 },
      ]);
    });
  });

  it("copy an automatic playlist, which keeps its name", async () => {
    const { edits, playlists } = backend();
    const app = await renderApp();
    const top = playlists().auto.find((a) => a.name === "Top 50");
    expect(entriesOf(app.menuOf(/^Top 50/))).toEqual([...LISTENS, "Copier en liste"]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Copier en liste" }));
    expect(await app.screen.findByText("Liste « Top 50 » créée.")).toBeTruthy();
    expect(edits()).toEqual([{ kind: "import", name: "Top 50", tracks: top?.tracks }]);
    app.line(/^Top 50.*Automatique/).focus();
    await app.user.keyboard("{F2}");
    expect(app.screen.queryByRole("textbox", { name: /^Nouveau nom/ })).toBeNull();
  });

  it("play a library, or all the music, in the list's order and without what cannot play", async () => {
    const view: TrackView = {
      columns: [],
      sort: { column: "title", descending: true },
      covers: false,
      others: [],
    };
    const { given, mock } = backend({ track_view_get: () => view });
    const rows = mock.handle("tracks_list", undefined) as TrackRow[];
    const app = await renderApp();
    // Kept from before the page shows it: « Santé » has no list.
    await openPage(app, "Santé");
    expect(entriesOf(app.menuOf(/^Toute la musique/))).toEqual(["Lire"]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Lire" }));
    await app.waitFor(() => {
      expect(given("audio_add")).toHaveLength(1);
    });
    app.line(/^OneDrive/).focus();
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    await app.waitFor(() => {
      expect(given("audio_add")).toHaveLength(2);
    });
    const [all, oneDrive] = given("audio_add") as { ids: number[]; origin: unknown }[];
    expect(all.origin).toEqual({ kind: "library", id: null });
    expect(oneDrive.origin).toEqual({ kind: "library", id: 2 });
    expect(all.ids.length).toBeGreaterThan(oneDrive.ids.length);
    expect(all.ids).toEqual(expect.arrayContaining(oneDrive.ids));
    // « Disque externe » is offline: none of its tracks.
    expect(all.ids.length).toBeLessThan(rows.length);
    expect(app.heading()).toBe("Santé");
  });

  it("play a library in the order kept, before any list was shown", async () => {
    const view: TrackView = {
      columns: [],
      sort: { column: "title", descending: true },
      covers: false,
      others: [],
    };
    const { mock } = backend({ track_view_get: () => view });
    vi.resetModules();
    const { fromRow } = await import("../lib/tracks");
    const { libraryOrder } = await import("../lib/useTracks");
    const tracks = (mock.handle("tracks_list", undefined) as TrackRow[]).map(fromRow);
    const ids = await libraryOrder({ id: 1 }, tracks);
    const titles = ids.map((id) => tracks.find((t) => t.id === id)?.title ?? "");
    expect(titles.length).toBeGreaterThan(5);
    const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
    expect(titles).toEqual([...titles].sort((a, b) => collator.compare(b, a)));
  });

  it("scan a library again, show its folder and rename it", async () => {
    const { given } = backend();
    const app = await renderApp();
    expect(entriesOf(app.menuOf(/^OneDrive/))).toEqual([
      "Lire",
      "Rescanner",
      "Afficher dans l'Explorateur",
      "Renommer…",
    ]);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Rescanner" }));
    await app.waitFor(() => {
      expect(app.line(/^OneDrive/).textContent).toContain("scan");
    });
    await app.choose(/^OneDrive/, "Arrêter le scan");
    await app.choose(/^OneDrive/, "Afficher dans l'Explorateur");
    expect(given("library_scan", "library_cancel_scan", "library_reveal")).toEqual([
      { id: 2, readOnlineOnly: false },
      { id: 2 },
      { id: 2 },
    ]);
    await app.choose(/^Disque externe/, "Afficher dans l'Explorateur");
    expect(await app.screen.findByText(/^Dossier introuvable ou injoignable/)).toBeTruthy();

    // The keyboard's menu, then F2, on the library shown as on another.
    await app.user.click(app.line(/^OneDrive/));
    app.line(/^OneDrive/).focus();
    await app.user.keyboard("{Shift>}{F10}{/Shift}");
    expect(app.screen.getByRole("menu", { name: "Actions sur « OneDrive »" })).toBeTruthy();
    await app.user.keyboard("{Escape}{F2}");
    await app.user.clear(
      app.screen.getByRole("textbox", { name: "Nouveau nom de la bibliothèque" }),
    );
    await app.user.keyboard("Nuage{Enter}");
    await app.waitFor(() => {
      expect(app.line(/^Nuage/)).toBeTruthy();
    });
    expect(given("library_rename")).toEqual([{ id: 2, name: "Nuage" }]);
  });

  it("name the player chosen, and ask before files are downloaded", async () => {
    const vlc = { id: "vlc", name: "VLC", path: "C:\\VLC\\vlc.exe", enqueue: true };
    const players: Players = {
      chosen: { kind: "program", player: vlc, available: true },
      detected: [vlc],
    };
    const other = backend({
      players_list: () => players,
      tracks_play: () => ({ launched: true, player: "VLC", online: 0 }),
    });
    const app = await renderApp();
    expect(entriesOf(app.menuOf(/^Apéro jazz/)).slice(0, 2)).toEqual([
      "Lire avec VLC",
      "Ajouter à la file de VLC",
    ]);
    await app.user.keyboard("{Escape}");
    await app.user.dblClick(app.line(/^Apéro jazz/));
    await app.waitFor(() => {
      expect(other.given("tracks_play")).toHaveLength(1);
    });
  });

  it("ask from Platine's popover, which the question outlives", async () => {
    const waiting: AudioOutcome = { leftOut: [], online: 24, windows: null, added: [] };
    const { given } = backend({ audio_add: () => waiting }, "deck");
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { default: App } = await import("../App");
    rtl.render(<App />);
    const user = userEvent.setup();
    const { screen } = rtl;
    await user.click(await screen.findByRole("button", { name: /^Toute la musique/ }));
    // The name given up, its popover stays.
    (await screen.findByRole("button", { name: /^Voiture/ })).focus();
    await user.keyboard("{F2}{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Voiture/ }));
    rtl.fireEvent.contextMenu(await screen.findByRole("button", { name: /^Apéro jazz/ }));
    await user.click(screen.getByRole("menuitem", { name: "Lire" }));
    await user.click(await screen.findByRole("button", { name: "Les lire" }));
    await rtl.waitFor(() => {
      expect(given("audio_add").map((args) => args.allowOnline)).toEqual([false, true]);
    });
  });
});
