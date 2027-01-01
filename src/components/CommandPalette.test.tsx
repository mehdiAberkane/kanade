// @vitest-environment jsdom
// The palette of commands (KAN-214) as a user types in it: every page and
// every section of the settings opens from it, the music too; what can be
// done now, with its key; all of it by the keyboard alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { PlayerState } from "../lib/audio";
import type { LibraryView } from "../lib/libraries";
import { PAGES } from "../lib/pages";
import { SETTINGS_GROUPS } from "../lib/settingsSections";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(
  overrides: Partial<Record<string, Override>> = {},
  scenario: "sample" | "empty" = "sample",
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario, stepMs: 5, trackScale: 0.0005 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  /** What was asked of `cmd`, in order. */
  const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { mock, asked };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

async function renderApp() {
  vi.resetModules();
  // jsdom lays nothing out.
  Element.prototype.scrollIntoView = () => undefined;
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const app = { ...rtl, user: userEvent.setup() };
  await app.screen.findByRole("grid", { name: "Toute la musique" }).catch(() => null);
  return app;
}

type App = Awaited<ReturnType<typeof renderApp>>;

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

const shownPalette = (app: App) =>
  app.screen.queryByRole("dialog", { name: "Palette de commandes" });

/** Ctrl+K, then these letters; gives its field. */
async function ask(app: App, typed = "") {
  await app.user.keyboard("{Control>}k{/Control}");
  const field = await app.screen.findByRole("combobox", { name: /^Aller à une page/ });
  expect(document.activeElement).toBe(field);
  if (typed) app.fireEvent.change(field, { target: { value: typed } });
  return field as HTMLInputElement;
}

/** Its entries, as « Name » or « Name | key ». */
const entries = (app: App) =>
  app.screen.queryAllByRole("option").map((option) => {
    const [name, key] = [option.querySelector(".palette-name"), option.querySelector("kbd")];
    return [name?.textContent, key?.textContent].filter(Boolean).join(" | ");
  });

/** The one the keyboard is on. */
function chosen(app: App) {
  const on = app.screen.getByRole("option", { selected: true });
  expect(
    app.screen.getByRole("combobox", { name: /^Aller/ }).getAttribute("aria-activedescendant"),
  ).toBe(on.id);
  return on.querySelector(".palette-name")?.textContent;
}

/** Ctrl+K, the letters, Enter: the first thing found. */
async function run(app: App, typed: string) {
  await ask(app, typed);
  await app.user.keyboard("{Enter}");
}

it("finds the pages before the music is read", async () => {
  backend({ tracks_list: () => new Promise(() => undefined) });
  const app = await renderApp();
  await ask(app, "sante");
  expect(chosen(app)).toBe("Santé");
});

it("says how many tracks an artist without an album of their own plays", async () => {
  const { mock } = backend();
  const [row] = mock.handle("tracks_list", undefined) as TrackRow[];
  row[6] = "Zoé feat. Invitée Mystère";
  row[7] = "Zoé";
  const app = await renderApp();
  await ask(app, "invitee");
  const found = app.screen.getByRole("option", { name: /^Invitée Mystère/ });
  expect(found.textContent).toContain("1 morceau");
});

/** Ctrl+K, the letters, a click on the first thing found of this kind. */
async function pick(app: App, typed: string, kind: string) {
  await ask(app, typed);
  const group = app.screen.getByRole("group", { name: kind });
  await app.user.click(app.within(group).getAllByRole("option")[0]);
}

const title = (app: App) => app.screen.getByRole("heading", { level: 1 }).textContent;

const STATE: PlayerState = {
  current: {
    id: 12,
    title: "Blue in Green",
    artist: "Miles Davis",
    album: "Kind of Blue",
    durationMs: 200_000,
    hasCover: false,
    skip: null,
  },
  playing: true,
  positionMs: 0,
  volume: 1,
  shuffle: false,
  repeat: "off",
  muted: false,
  queueVersion: 1,
  queueLength: 2,
  at: 0,
  notice: null,
  leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
  gain: null,
  stopAfter: false,
  origin: null,
  crossfade: { seconds: 2, albumsGapless: true },
  equalizer: { on: false, preset: "flat", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  sleep: null,
  endless: false,
  alwaysPrevious: false,
  canRefill: false,
  ended: false,
};

describe("the palette of commands", () => {
  it("opens every page", async () => {
    backend();
    const app = await renderApp();
    const titles: Partial<Record<string, string>> = { tracks: "Toute la musique" };
    for (const { page, label } of [...PAGES].reverse()) {
      await run(app, label);
      expect(shownPalette(app)).toBeNull();
      if (page === "playlists") {
        // It opens on a playlist.
        expect(app.screen.getByRole("button", { name: "Listes", current: "page" })).toBeTruthy();
      } else {
        await app.waitFor(() => {
          expect(title(app)).toMatch(new RegExp(`^${titles[page] ?? label}`));
        });
      }
    }
  });

  it("opens every section of the settings", async () => {
    backend();
    const app = await renderApp();
    for (const { sections } of SETTINGS_GROUPS) {
      for (const section of sections) {
        await ask(app, section.title);
        // A page, or a list, may have the same name.
        const [option] = app.screen
          .getAllByRole("option")
          .filter((o) => o.closest("[aria-label=Réglages]"));
        await app.user.click(option);
        expect(shownPalette(app)).toBeNull();
        await app.waitFor(() => {
          expect(document.getElementById(`settings-${section.id}`), section.title).toBeTruthy();
        });
      }
    }
    expect(title(app)).toBe("Réglages");
  }, 30_000);

  it("goes all by the keyboard: ↑ and ↓, round, Enter, Escape and Ctrl+K", async () => {
    backend();
    const app = await renderApp();
    const button = app.screen.getByRole("button", { name: "Musique", current: "page" });
    button.focus();
    await ask(app);
    // Nothing typed: the commands, the pages first.
    expect(entries(app).slice(0, 2)).toEqual(["Accueil", "Musique"]);
    expect(app.screen.queryByText(/^Chercher «/)).toBeNull();
    expect(chosen(app)).toBe("Accueil");
    await app.user.keyboard("{ArrowDown}");
    expect(chosen(app)).toBe("Musique");
    await app.user.keyboard("{ArrowUp}{ArrowUp}");
    expect(chosen(app)).toBe(entries(app).pop()?.split(" | ")[0]);
    await app.user.keyboard("{ArrowDown}");
    expect(chosen(app)).toBe("Accueil");

    // Typed in, it starts again from the first; the other keys are the field's.
    await app.user.keyboard("{ArrowDown}{ArrowDown}do");
    expect(chosen(app)).toBe("Doublons");
    await app.user.keyboard("{Escape}");
    expect(shownPalette(app)).toBeNull();
    expect(document.activeElement).toBe(button);
    await ask(app);
    await app.user.keyboard("{Control>}k{/Control}");
    expect(shownPalette(app)).toBeNull();
    expect(document.activeElement).toBe(button);
    // From a field too.
    await app.user.keyboard("{Control>}f{/Control}");
    expect(document.activeElement?.getAttribute("type")).toBe("search");
    await run(app, "santé");
    expect(title(app)).toBe("Santé");
  });

  it("follows the mouse, which leaves the keyboard in the field", async () => {
    backend();
    const app = await renderApp();
    const field = await ask(app);
    await app.user.hover(app.screen.getByRole("option", { name: "Santé" }));
    expect(chosen(app)).toBe("Santé");
    await app.user.click(app.screen.getByRole("option", { name: "Santé" }));
    expect(field.isConnected).toBe(false);
    expect(title(app)).toBe("Santé");
  });

  it("opens an artist, an album, a list, a library, and looks in the tracks", async () => {
    backend();
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: /^Albums/ });
    const [tile] = app.within(albums).getAllByRole("option");
    const [album, artist] = [".album-title", ".album-artist"].map(
      (part) => tile.querySelector(part)?.textContent ?? "",
    );
    expect(album && artist).toBeTruthy();
    await pick(app, album, "Albums");
    expect(title(app)).toBe(album);
    await pick(app, artist, "Artistes");
    expect(title(app)).toBe(artist);

    await run(app, "voiture");
    await app.waitFor(() => {
      expect(title(app)).toBe("Voiture");
    });
    await run(app, "soirées");
    await app.waitFor(() => {
      expect(title(app)).toBe("Soirées");
    });
    await run(app, "onedrive");
    expect(title(app)).toBe("OneDrive");

    // Nothing of that name: looked for in the tracks.
    await ask(app, " zzz ");
    expect(entries(app)).toEqual(["Chercher « zzz » dans les morceaux"]);
    await app.user.keyboard("{Enter}");
    expect(title(app)).toBe("Toute la musique");
    expect(app.screen.getByRole("searchbox")).toHaveProperty("value", "zzz");
  });

  it("does what can be done now, its key beside it", async () => {
    let now = STATE;
    const { asked } = backend({
      audio_state: () => now,
      audio_control: () => now,
      track_favorite: () => false,
    });
    const app = await renderApp();
    await app.screen.findByRole("region", { name: "Lecteur" });
    await app.waitFor(() => {
      const bar = app.within(app.screen.getByRole("region", { name: "Lecteur" }));
      expect(bar.getByRole("button", { name: "Favori" })).toHaveProperty("disabled", false);
    });
    await ask(app);
    const first = entries(app);
    for (const entry of [
      "Pause | Espace · C",
      "Arrêter après ce morceau | Ctrl+V",
      "Montrer le morceau en cours | Maj+J",
      "Lecture aléatoire | S",
      "Répéter la file | R",
      "Scène | F11",
      "Mettre ou retirer le morceau en cours des favoris | F",
      "Couper le son | M",
      "Nouvelle liste… | Ctrl+N",
      "Réglages | Ctrl+,",
    ]) {
      expect(first).toContain(entry);
    }
    await app.user.keyboard("{Escape}");
    for (const typed of ["pause", "morceau suivant", "arrêter après", "lecture aléa", "répéter"]) {
      await run(app, typed);
    }
    expect(asked("audio_control")).toEqual(
      [
        { action: "toggle" },
        { action: "next" },
        { action: "stopAfter", on: true },
        { action: "shuffle", shuffle: true },
        { action: "repeat", repeat: "all" },
      ].map((control) => ({ control })),
    );
    await run(app, "cœur");
    expect(asked("tracks_mark")).toEqual([{ ids: [12], favorite: true, rating: null }]);

    now = { ...STATE, playing: false, stopAfter: true, shuffle: true, repeat: "one", muted: true };
    await app.act(() => emit("player-state", now));
    await ask(app);
    for (const entry of [
      "Lecture | Espace · C",
      "Ne plus s'arrêter après ce morceau | Ctrl+V",
      "Couper la lecture aléatoire | S",
      "Ne plus répéter | R",
      "Remettre le son | M",
    ]) {
      expect(entries(app)).toContain(entry);
    }
    await app.user.keyboard("{Escape}");

    // What asks something more takes its place.
    await run(app, "temps du morceau");
    expect(app.screen.getByRole("dialog", { name: "Aller à un temps" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    await run(app, "raccourcis clavier liste");
    expect(app.screen.getByRole("dialog", { name: "Raccourcis clavier" })).toBeTruthy();
    await app.user.keyboard("{Escape}");

    // Nothing playing, then another player.
    await app.act(() => emit("player-state", { ...STATE, current: null }));
    await ask(app);
    expect(entries(app)).toContain("Lecture aléatoire | S");
    expect(entries(app)).not.toContain("Morceau suivant | B · pavé 6");
    await app.user.keyboard("{Escape}");
  });

  it("offers nothing of Kanade's player with another one", async () => {
    backend({ audio_state: () => STATE });
    const app = await renderApp();
    await pick(app, "lecture", "Réglages");
    await app.user.click(await app.screen.findByRole("radio", { name: /^VLC/ }));
    await app.waitFor(() => {
      expect(app.screen.getByRole("radio", { name: /^VLC/ })).toHaveProperty("checked", true);
    });
    await ask(app);
    expect(entries(app)).toContain("Rechercher dans la musique | J · Ctrl+F");
    expect(entries(app)).not.toContain("Lecture aléatoire | S");
  });

  it("opens the mini player, which may be refused", async () => {
    const { asked } = backend({
      audio_state: () => STATE,
      mini_open: refuse({ code: "internal", message: "no window" }),
    });
    const app = await renderApp();
    await app.screen.findByRole("region", { name: "Lecteur" });
    await run(app, "mini-lecteur");
    expect(asked("mini_open")).toHaveLength(1);
    expect(shownPalette(app)).toBeNull();
  });

  it("leaves the Scène for a page, not for an action", async () => {
    backend({ audio_state: () => STATE, audio_control: () => STATE, audio_coming: () => [] });
    const app = await renderApp();
    await app.screen.findByRole("region", { name: "Lecteur" });
    await app.user.keyboard("{F11}");
    const stage = await app.screen.findByRole("dialog", { name: "Scène" });
    await ask(app);
    expect(entries(app)).toContain("Quitter la Scène | F11");
    await app.user.keyboard("{Escape}");
    await run(app, "morceau suivant");
    expect(stage.isConnected).toBe(true);
    await run(app, "doublons");
    await app.waitFor(() => {
      expect(stage.isConnected).toBe(false);
      expect(title(app)).toBe("Doublons");
    });
  });

  it("scans the libraries, and says so", async () => {
    const { mock, asked } = backend();
    const app = await renderApp();
    await run(app, "rescanner");
    expect(await app.screen.findByText("Scan de 3 bibliothèques lancé.")).toBeTruthy();
    expect(asked("library_scan")).toHaveLength(3);
    expect(asked("library_scan")).toContainEqual({ id: 1, readOnlineOnly: false });
    await app.user.click(app.screen.getByRole("button", { name: "Voir" }));
    expect(title(app)).toBe("Bibliothèques");

    // One of them only.
    const list = mock.handle("libraries_list", {}) as LibraryView[];
    app.cleanup();
    backend({
      libraries_list: () => list.slice(0, 1),
      library_scan: () => null,
    });
    const other = await renderApp();
    await run(other, "rescanner");
    expect(await other.screen.findByText(`Scan de « ${list[0].name} » lancé.`)).toBeTruthy();
  });

  it("says why a scan or a library is refused", async () => {
    backend({
      library_scan: refuse({ code: "not_found" }),
      library_add: refuse({ code: "already_added", name: "Musique" }),
    });
    const app = await renderApp();
    await run(app, "rescanner");
    await run(app, "ajouter une bibliothèque");
    await app.waitFor(() => {
      expect(app.screen.getAllByRole("alert")).toHaveLength(2);
    });
  });

  it("has no library to scan, and one to add", async () => {
    const { asked } = backend({ library_add: () => null }, "empty");
    const app = await renderApp();
    await ask(app, "bibliothèque");
    expect(entries(app)).not.toContain("Rescanner les bibliothèques");
    await app.user.keyboard("{Escape}");
    await run(app, "ajouter une bibliothèque");
    expect(asked("library_add")).toHaveLength(1);
  });

  it("opens the pages all the same when the lists cannot be read", async () => {
    const closed = refuse({ code: "database", message: "fermée" });
    backend({ libraries_list: closed, playlists_get: closed });
    const app = await renderApp();
    await ask(app, "liste");
    expect(entries(app)).toContain("Listes");
    expect(entries(app)).not.toContain("Nouvelle liste…");
    expect(app.screen.queryByRole("group", { name: "Listes et bibliothèques" })).toBeNull();
  });

  it("makes a playlist, its name asked in the palette", async () => {
    backend();
    const app = await renderApp();
    await run(app, "nouvelle liste");
    const palette = shownPalette(app) as HTMLElement;
    const name = app.within(palette).getByRole("textbox", { name: "Nom de la nouvelle liste" });
    expect(document.activeElement).toBe(name);
    // « Annuler »: back to what was typed.
    await app.user.click(app.within(palette).getByRole("button", { name: "Annuler" }));
    const field = app.screen.getByRole("combobox", { name: /^Aller/ });
    expect(field).toHaveProperty("value", "nouvelle liste");
    expect(document.activeElement).toBe(field);
    await app.user.keyboard("{Enter}Trajets{Enter}");
    await app.waitFor(() => {
      expect(shownPalette(app)).toBeNull();
      expect(title(app)).toBe("Trajets");
    });
    await run(app, "nouvelle liste par règle");
    expect(shownPalette(app)).toBeNull();
    expect(
      await app.screen.findByRole("heading", { name: "Nouvelle liste par règle" }),
    ).toBeTruthy();
  });
});
