// @vitest-environment jsdom
// Winamp's keys (KAN-75) as a user presses them: the player's bar follows,
// a field, a window or another player keeps them; F1, Ctrl+J and Ctrl+T;
// the search; the files to open; the global hotkeys in the settings.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import type { PlayerState } from "../lib/audio";
import { FLAT_EQUALIZER } from "../lib/equalizer";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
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
  /** What was sent to the player, in order. */
  const sent = () =>
    calls
      .filter((c) => c.cmd === "audio_control")
      .map((c) => (c.args as { control: { action: string } }).control);
  return { calls, sent };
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

/** A track of the list played, the bar there, the focus out of the list. */
async function playing(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  const rows = app.within(grid).getAllByRole("row").slice(1);
  await app.user.dblClick(rows[1]);
  await app.screen.findByRole("region", { name: "Lecteur" });
  (document.activeElement as HTMLElement).blur();
  return rows;
}

const titleOf = (row: HTMLElement) =>
  row.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";

const bar = (app: App) => app.within(app.screen.getByRole("region", { name: "Lecteur" }));

/** A key of the keypad, by its place. */
function keypad(app: App, digit: number) {
  app.fireEvent.keyDown(document.activeElement ?? document.body, {
    key: String(digit),
    code: `Numpad${String(digit)}`,
  });
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Winamp's keys", () => {
  it("drive the player's bar from anywhere in the window", async () => {
    const { sent } = backend();
    const app = await renderApp();
    const rows = await playing(app);
    const on = bar(app);
    expect(on.getByText(titleOf(rows[1]))).toBeTruthy();

    await app.user.keyboard("b");
    expect(await on.findByText(titleOf(rows[2]))).toBeTruthy();
    await app.user.keyboard("z");
    expect(await on.findByText(titleOf(rows[1]))).toBeTruthy();
    keypad(app, 6);
    expect(await on.findByText(titleOf(rows[2]))).toBeTruthy();
    keypad(app, 4);
    expect(await on.findByText(titleOf(rows[1]))).toBeTruthy();

    // ↓ lowers the volume, ← and → move in the track.
    await app.user.keyboard("{ArrowDown}{ArrowDown}");
    await app.waitFor(() => {
      expect(on.getByRole("slider", { name: "Volume" })).toHaveProperty("value", "90");
    });
    keypad(app, 8);
    await app.waitFor(() => {
      expect(on.getByRole("slider", { name: "Volume" })).toHaveProperty("value", "95");
    });
    await app.user.keyboard("{ArrowRight}{ArrowRight}{ArrowLeft}");
    expect(sent().filter((c) => c.action === "seekBy")).toEqual([
      { action: "seekBy", ms: 5000 },
      { action: "seekBy", ms: 5000 },
      { action: "seekBy", ms: -5000 },
    ]);

    await app.user.keyboard("s");
    await app.waitFor(() => {
      expect(on.getByRole("button", { name: "Lecture aléatoire" })).toHaveProperty(
        "ariaPressed",
        "true",
      );
    });
    await app.user.keyboard("r");
    expect(await on.findByRole("button", { name: "Répéter : toute la file" })).toBeTruthy();

    // C pauses and resumes; X plays; V stops; Maj+V stops in a fade.
    await app.user.keyboard("c");
    expect(await on.findByRole("button", { name: "Lecture" })).toBeTruthy();
    await app.user.keyboard("c");
    expect(await on.findByRole("button", { name: "Pause" })).toBeTruthy();
    await app.user.keyboard("v");
    expect(await on.findByRole("button", { name: "Lecture" })).toBeTruthy();
    await app.user.keyboard("x");
    expect(await on.findByRole("button", { name: "Pause" })).toBeTruthy();
    await app.user.keyboard("{Shift>}v{/Shift}");
    expect(await on.findByRole("button", { name: "Lecture" })).toBeTruthy();
    keypad(app, 5);
    expect(await on.findByRole("button", { name: "Pause" })).toBeTruthy();

    // Ten tracks on, then back: within the queue.
    keypad(app, 3);
    keypad(app, 1);
    await app.waitFor(() => {
      expect(sent().filter((c) => c.action === "jump")).toHaveLength(2);
    });
    expect(sent().filter((c) => c.action === "jump")).toEqual([
      { action: "jump", position: 9 },
      { action: "jump", position: 0 },
    ]);
  });

  it("pause and resume with Space, from a list, the albums and the Scène (KAN-180)", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await playing(app);
    const on = bar(app);
    const toggles = () => sent().filter((c) => c.action === "toggle").length;

    app.screen.getByRole("grid").focus();
    await app.user.keyboard(" ");
    expect(await on.findByRole("button", { name: "Lecture" })).toBeTruthy();
    // Held, it does not go on and off.
    await app.user.keyboard("{ >3/}");
    expect(await on.findByRole("button", { name: "Pause" })).toBeTruthy();
    expect(toggles()).toBe(2);

    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    (await app.screen.findByRole("listbox")).focus();
    await app.user.keyboard(" ");
    expect(await on.findByRole("button", { name: "Lecture" })).toBeTruthy();

    await app.user.keyboard("{F11} ");
    const stage = app.within(await app.screen.findByRole("dialog", { name: "Scène" }));
    expect(await stage.findByRole("button", { name: "Pause" })).toBeTruthy();
    expect(toggles()).toBe(4);
    await app.user.keyboard("{F11}");

    // On a button, it presses it; in a field, it is a space.
    const search = app.screen.getByRole("searchbox");
    search.focus();
    await app.user.keyboard(" ");
    expect(search).toHaveProperty("value", " ");
    app.screen.getByRole("button", { name: "Filtres" }).focus();
    await app.user.keyboard(" ");
    expect(app.screen.getByRole("button", { name: "Filtres" }).ariaExpanded).toBe("true");
    expect(toggles()).toBe(4);
  });

  it("stop after the track with Ctrl+V, said on the bar and undone there", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await playing(app);
    const on = bar(app);
    await app.user.keyboard("{Control>}v{/Control}");
    const stopAfter = await on.findByRole("button", { name: /Arrêt après ce morceau/ });
    await app.user.click(stopAfter);
    await app.waitFor(() => {
      expect(on.queryByRole("button", { name: /Arrêt après ce morceau/ })).toBeNull();
    });
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("{Control>}v{/Control}");
    expect(await on.findByRole("button", { name: /Arrêt après ce morceau/ })).toBeTruthy();
    await app.user.keyboard("{Control>}v{/Control}");
    await app.waitFor(() => {
      expect(on.queryByRole("button", { name: /Arrêt après ce morceau/ })).toBeNull();
    });
    expect(sent().filter((c) => c.action === "stopAfter")).toEqual([
      { action: "stopAfter", on: true },
      { action: "stopAfter", on: false },
      { action: "stopAfter", on: true },
      { action: "stopAfter", on: false },
    ]);
  });

  it("leave the keys of a field, a list's arrows, and a window open", async () => {
    const { sent } = backend();
    const app = await renderApp();
    const rows = await playing(app);
    const before = sent().length;
    // Typed in the search: text.
    const search = app.screen.getByRole("searchbox", { name: "Rechercher dans la musique" });
    await app.user.click(search);
    await app.user.keyboard("bz");
    expect(search).toHaveProperty("value", "bz");
    await app.user.clear(search);
    // The list moves with ↑ and ↓; its letters are the player's.
    const grid = app.screen.getByRole("grid", { name: "Toute la musique" });
    grid.focus();
    await app.user.keyboard("{ArrowDown}");
    expect(sent()).toHaveLength(before);
    await app.user.keyboard("b");
    expect(await bar(app).findByText(titleOf(rows[2]))).toBeTruthy();
    // The volume's slider keeps its arrows.
    bar(app).getByRole("slider", { name: "Volume" }).focus();
    await app.user.keyboard("{ArrowLeft}");
    expect(sent().filter((c) => c.action === "seekBy")).toEqual([]);
    // Alt+← goes back in the pages.
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(sent().filter((c) => c.action === "seekBy")).toEqual([]);

    // A window open keeps its keys: F1's list here.
    await app.user.keyboard("{F1}");
    const help = await app.screen.findByRole("dialog", { name: "Raccourcis clavier" });
    expect(document.activeElement).toBe(app.within(help).getByRole("button", { name: "Fermer" }));
    const count = sent().length;
    await app.user.keyboard("bx{F1}");
    expect(sent()).toHaveLength(count);
    expect(app.screen.getAllByRole("dialog", { name: "Raccourcis clavier" })).toHaveLength(1);
    // Tab stays inside, and comes back in from outside; Escape closes it.
    const [link, close] = app.within(help).getAllByRole("button");
    expect(close.textContent).toBe("Fermer");
    close.blur();
    await app.user.tab();
    expect(document.activeElement).toBe(link);
    await app.user.tab({ shift: true });
    expect(document.activeElement).toBe(close);
    await app.user.tab();
    expect(document.activeElement).toBe(link);
    expect(app.within(help).getByRole("table", { name: "Raccourcis de la fenêtre" })).toBeTruthy();
    expect(app.within(help).getByText("Arrêt après ce morceau")).toBeTruthy();
    expect(
      app.within(help).getByRole("heading", { name: "Listes et navigation" }).nextElementSibling,
    ).toBe(app.within(help).getByRole("table", { name: "Raccourcis des listes" }));
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog", { name: "Raccourcis clavier" })).toBeNull();
    await app.user.keyboard("{F1}");
    await app.user.click(await app.screen.findByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog", { name: "Raccourcis clavier" })).toBeNull();
  });

  it("go to a time of the track with Ctrl+J", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("{Control>}j{/Control}");
    let window = app.within(await app.screen.findByRole("dialog", { name: "Aller à un temps" }));
    const field = window.getByRole("textbox", { name: "Temps" });
    expect(document.activeElement).toBe(field);
    const go = window.getByRole("button", { name: "Aller" });
    expect(go).toHaveProperty("disabled", true);
    expect(window.getByText(/^Le morceau dure \d+:\d\d\.$/)).toBeTruthy();
    // Not a time, or past the end: said, and not sent.
    const form = field.closest("form") as HTMLFormElement;
    await app.user.type(field, "1:75");
    expect(window.getByText("Un temps comme 1:23, ou un nombre de secondes.")).toBeTruthy();
    app.fireEvent.submit(form);
    await app.user.clear(field);
    await app.user.type(field, "59:00{Enter}");
    app.fireEvent.submit(form);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(go).toHaveProperty("disabled", true);
    expect(sent().filter((c) => c.action === "seek")).toEqual([]);
    await app.user.clear(field);
    await app.user.type(field, "0:30");
    await app.user.click(go);
    expect(app.screen.queryByRole("dialog", { name: "Aller à un temps" })).toBeNull();
    expect(sent().filter((c) => c.action === "seek")).toEqual([{ action: "seek", ms: 30_000 }]);

    // « Annuler », and Escape, close it without going anywhere.
    await app.user.keyboard("{Control>}j{/Control}");
    window = app.within(await app.screen.findByRole("dialog", { name: "Aller à un temps" }));
    await app.user.click(window.getByRole("button", { name: "Annuler" }));
    await app.user.keyboard("{Control>}j{/Control}");
    await app.screen.findByRole("dialog", { name: "Aller à un temps" });
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog", { name: "Aller à un temps" })).toBeNull();
    expect(sent().filter((c) => c.action === "seek")).toHaveLength(1);
  });

  it("go anywhere in a track of unknown length, and nowhere without a track", async () => {
    const state = (current: PlayerState["current"]): PlayerState => ({
      current,
      playing: false,
      positionMs: 0,
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
      queueLength: current ? 1 : 0,
      queueVersion: 1,
      at: current ? 0 : null,
      notice: null,
      leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
      gain: null,
      stopAfter: false,
      origin: null,
      crossfade: { seconds: 2, albumsGapless: true },
      equalizer: FLAT_EQUALIZER,
      sleep: null,
      endless: false,
      alwaysPrevious: false,
      canRefill: false,
      ended: false,
    });
    const track = {
      id: 1,
      title: "Sans durée",
      artist: null,
      album: null,
      durationMs: null,
      hasCover: false,
      skip: null,
    };
    let current: PlayerState["current"] = track;
    const { calls } = backend({
      audio_state: () => state(current),
      audio_control: () => state(current),
    });
    const app = await renderApp();
    await app.screen.findByRole("region", { name: "Lecteur" });
    expect(bar(app).getByText("Sans durée")).toBeTruthy();
    await app.user.keyboard("{Control>}j{/Control}");
    const window = app.within(await app.screen.findByRole("dialog", { name: "Aller à un temps" }));
    expect(window.getByText("Durée inconnue.")).toBeTruthy();
    await app.user.type(window.getByRole("textbox", { name: "Temps" }), "99:00{Enter}");
    expect(app.screen.queryByRole("dialog", { name: "Aller à un temps" })).toBeNull();
    expect(calls.filter((c) => c.cmd === "audio_control").map((c) => c.args)).toEqual([
      { control: { action: "seek", ms: 5_940_000 } },
    ]);

    // The track gone: Ctrl+J asks nothing.
    current = null;
    await app.act(() => emit("player-state", state(null)));
    await app.user.keyboard("{Control>}j{/Control}");
    expect(app.screen.queryByRole("dialog", { name: "Aller à un temps" })).toBeNull();
  });

  it("switch the time left and the length with Ctrl+T or a click, kept", async () => {
    backend();
    const app = await renderApp();
    await playing(app);
    const on = bar(app);
    const time = () => on.getByRole("button", { name: /^(Temps restant|Durée)/ });
    expect(time().textContent).toMatch(/^-\d+:\d\d$/);
    await app.user.keyboard("{Control>}t{/Control}");
    expect(time().textContent).toMatch(/^\d+:\d\d$/);
    expect(time().getAttribute("aria-label")).toMatch(/^Durée .*, afficher le temps restant$/);
    expect(localStorage.getItem("kanade.timeShown")).toBe("length");
    await app.user.click(time());
    expect(time().textContent).toMatch(/^-\d+:\d\d$/);
    expect(localStorage.getItem("kanade.timeShown")).toBe("left");
  });

  it("keep the time shown when the browser's storage is refused", async () => {
    localStorage.setItem("kanade.timeShown", "length");
    backend();
    const app = await renderApp();
    await playing(app);
    const time = () => bar(app).getByRole("button", { name: /^(Temps restant|Durée)/ });
    expect(time().textContent).toMatch(/^\d+:\d\d$/);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refusé");
    });
    await app.user.click(time());
    expect(time().textContent).toMatch(/^-\d+:\d\d$/);
    vi.restoreAllMocks();
  });

  it("come to the search with J and Ctrl+F, from another page too, and with Ctrl+Alt+J", async () => {
    backend();
    const app = await renderApp();
    await playing(app);
    const search = () => app.screen.getByRole("searchbox", { name: "Rechercher dans la musique" });
    await app.user.keyboard("j");
    expect(document.activeElement).toBe(search());
    await app.user.keyboard("{Control>}f{/Control}");
    expect(document.activeElement).toBe(search());
    // Another page: the music, its search taken.
    await openPage(app, "Santé");
    await app.screen.findByRole("heading", { name: "Santé", level: 1 });
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("j");
    await app.waitFor(() => {
      expect(document.activeElement).toBe(search());
    });
    await openPage(app, "Statistiques");
    await app.screen.findByRole("heading", { name: "Statistiques", level: 1 });
    // From any program (hotkeys.rs), Kanade brought to the front.
    await app.act(() => emit("hotkey-search"));
    await app.waitFor(() => {
      expect(document.activeElement).toBe(search());
    });
  });

  it("cut the sound with M, and give it back (KAN-182)", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await playing(app);
    expect(bar(app).getByRole("button", { name: "Couper le son" }).title).toBe("Couper le son (M)");
    await app.user.keyboard("m");
    expect(await bar(app).findByRole("button", { name: "Remettre le son" })).toBeTruthy();
    await app.user.keyboard("m");
    expect(await bar(app).findByRole("button", { name: "Couper le son" })).toBeTruthy();
    expect(sent()).toEqual([
      { action: "mute", muted: true },
      { action: "mute", muted: false },
    ]);
  });

  it("put the track playing in the favourites with F, from the Scène too (KAN-182)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await playing(app);
    const marks = () =>
      calls
        .filter((c) => c.cmd === "tracks_mark")
        .map((c) => (c.args as { favorite: boolean }).favorite);
    const heart = () => bar(app).getByRole("button", { name: "Favori" });
    await app.waitFor(() => {
      expect(heart()).toHaveProperty("disabled", false);
    });
    const was = heart().getAttribute("aria-pressed") === "true";
    expect(heart().title).toMatch(/ \(F\)$/);
    await app.user.keyboard("f");
    await app.waitFor(() => {
      expect(heart().getAttribute("aria-pressed")).toBe(String(!was));
    });
    // Two hearts there, the bar's being under it: one of them takes the key.
    await app.user.keyboard("{F11}");
    await app.screen.findByRole("button", { name: "Quitter la Scène" });
    await app.user.keyboard("f");
    await app.waitFor(() => {
      expect(marks()).toEqual([!was, was]);
    });
  });

  it("go to Réglages with Ctrl+, and ask a new playlist's name with Ctrl+N (KAN-182)", async () => {
    backend();
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("{Control>},{/Control}");
    expect(app.screen.getByRole("heading", { level: 1 }).textContent).toBe("Réglages");
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("{Control>}n{/Control}");
    expect(app.screen.getByRole("dialog", { name: "Nouvelle liste" })).toBeTruthy();
    const name = app.screen.getByRole("textbox", { name: "Nom de la nouvelle liste" });
    expect(document.activeElement).toBe(name);
    // Given up, by Escape as by its button.
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.user.keyboard("{Control>}n{/Control}{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    // From the Scène, which it leaves: made, it opens.
    await app.user.keyboard("{F11}");
    await app.screen.findByRole("button", { name: "Quitter la Scène" });
    await app.user.keyboard("{Control>}n{/Control}");
    await app.screen.findByRole("dialog", { name: "Nouvelle liste" });
    await app.user.keyboard("Du soir{Enter}");
    await app.waitFor(() => {
      expect(app.screen.getByRole("heading", { level: 1 }).textContent).toBe("Du soir");
    });
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(app.screen.queryByRole("button", { name: "Quitter la Scène" })).toBeNull();
  });

  it("make no playlist while they are not read (KAN-182)", async () => {
    backend({ playlists_get: refuse({ code: "database", message: "fermée" }) });
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("{Control>}n{/Control}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("open files to play with L, as files opened from the Explorer", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("l");
    expect(await bar(app).findByText("Démo du salon")).toBeTruthy();
    // Only the one that does not play is said (KAN-142).
    expect(await app.screen.findByText(/ne lit pas\.$/)).toBeTruthy();
    expect(app.screen.queryByText(/en lecture\.$/)).toBeNull();
    keypad(app, 0);
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "files_open")).toHaveLength(2);
    });
  });

  it("do nothing with another player chosen, and follow the choice", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await playing(app);
    await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
    await app.user.click(app.screen.getByRole("button", { name: "Lecture et son" }));
    await app.user.click(await app.screen.findByRole("radio", { name: /^VLC/ }));
    await app.waitFor(() => {
      expect(app.screen.getByRole("radio", { name: /^VLC/ })).toHaveProperty("checked", true);
    });
    (document.activeElement as HTMLElement).blur();
    const before = sent().length;
    await app.user.keyboard("bxv{Shift>}v{/Shift}{Control>}v{/Control}{ArrowLeft}");
    keypad(app, 5);
    expect(sent()).toHaveLength(before);
    // F1 still lists them.
    await app.user.keyboard("{F1}");
    await app.user.keyboard("{Escape}");
    // Kanade's own again: they answer.
    await app.user.click(app.screen.getByRole("radio", { name: /^Lecteur intégré/ }));
    (document.activeElement as HTMLElement).blur();
    await app.waitFor(async () => {
      await app.user.keyboard("v");
      expect(sent().length).toBeGreaterThan(before);
    });
  });

  it("answer as Kanade's own player when the players cannot be read, or the files", async () => {
    const { sent } = backend({
      players_list: refuse({ code: "database", message: "fermée" }),
      files_open: refuse({ code: "database", message: "fermée" }),
    });
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("vl");
    await app.waitFor(() => {
      expect(sent()).toContainEqual({ action: "stop" });
    });
  });
});

describe("Réglages › Raccourcis clavier", () => {
  async function settings(app: App) {
    await app.user.click(await app.screen.findByRole("button", { name: "Réglages" }));
    await app.user.click(app.screen.getByRole("button", { name: "Clavier" }));
    const heading = await app.screen.findByRole("heading", { name: "Raccourcis clavier" });
    return app.within(heading.parentElement as HTMLElement);
  }

  it("lists the keys, and turns the global ones on, saying those held elsewhere", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const section = await settings(app);
    expect(section.getByRole("table", { name: "Raccourcis de la fenêtre" })).toBeTruthy();
    expect(section.getByRole("table", { name: "Raccourcis globaux" })).toBeTruthy();
    const box = section.getByRole("checkbox", { name: /^Raccourcis globaux/ });
    await app.waitFor(() => {
      expect(box).toHaveProperty("disabled", false);
    });
    expect(box).toHaveProperty("checked", false);
    await app.user.click(box);
    expect(
      await section.findByText(
        "Ctrl+Alt+Origine est déjà pris par un autre programme : Kanade le lui laisse.",
      ),
    ).toBeTruthy();
    expect(box).toHaveProperty("checked", true);
    await app.user.click(box);
    await app.waitFor(() => {
      expect(box).toHaveProperty("checked", false);
    });
    expect(section.queryByText(/déjà pris/)).toBeNull();
    expect(calls.filter((c) => c.cmd === "hotkeys_set").map((c) => c.args)).toEqual([
      { on: true },
      { on: false },
    ]);
  });

  it("says why they cannot be read or changed", async () => {
    backend({ hotkeys_get: refuse({ code: "database", message: "fermée" }) });
    const app = await renderApp();
    const section = await settings(app);
    expect(await section.findByRole("alert")).toBeTruthy();
    expect(section.getByRole("checkbox", { name: /^Raccourcis globaux/ })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("says why they cannot be turned on", async () => {
    backend({ hotkeys_set: refuse({ code: "database", message: "fermée" }) });
    const app = await renderApp();
    const section = await settings(app);
    const box = section.getByRole("checkbox", { name: /^Raccourcis globaux/ });
    await app.waitFor(() => {
      expect(box).toHaveProperty("disabled", false);
    });
    await app.user.click(box);
    expect(await section.findByRole("alert")).toBeTruthy();
  });
});
