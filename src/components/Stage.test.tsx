// @vitest-environment jsdom
// The Scène (KAN-158) as a user meets it: F11, its button and Escape, the
// page found again behind it, the keys on it, what fades once nothing moves,
// the next track announced, and what it shows of any track.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { createMockAppearance } from "../dev/mockAppearance";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { Appearance } from "../lib/appearance";
import { PLAYER_EVENTS, type Playable, type PlayerState } from "../lib/audio";
import { FLAT_EQUALIZER } from "../lib/equalizer";
import { HOTKEY_SEARCH } from "../lib/keys";
import { playerLoaded } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(
  overrides: Partial<Record<string, Override>> = {},
  look: Partial<Appearance> = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  const appearance = createMockAppearance();
  appearance.handle("appearance_set", {
    appearance: { ...(appearance.handle("appearance_get") as Appearance), ...look },
  });
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock, appearance });
    },
    { shouldMockEvents: true },
  );
  const told = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return {
    told,
    /** The full screen, asked for (true) and left (false). */
    fullScreen: () => told("window_full_screen").map((args) => (args as { on: boolean }).on),
  };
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

/** A track of the list played, the row it was played from. */
async function playing(app: App): Promise<HTMLElement> {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  const row = app.within(grid).getAllByRole("row")[2];
  await app.user.dblClick(row);
  await playerLoaded(app);
  return row;
}

const stageOf = (app: App) => app.screen.findByRole("dialog", { name: "Scène" });
const noStage = (app: App) =>
  app.waitFor(() => {
    expect(app.screen.queryByRole("dialog", { name: "Scène" })).toBeNull();
  });
/** The page behind it: what the Scène hides. */
const page = () => document.querySelector(".app") as HTMLElement;

const TRACK: Playable = {
  id: 1,
  title: "Un",
  artist: "Les Pluies",
  album: "Orages",
  durationMs: 180_000,
  hasCover: false,
  skip: null,
};

const STATE: PlayerState = {
  current: TRACK,
  playing: true,
  positionMs: 60_000,
  volume: 0.5,
  muted: false,
  repeat: "off",
  shuffle: false,
  queueLength: 3,
  queueVersion: 1,
  at: 0,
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
};

/** Kanade opened on the Scène, with this in the player. */
async function onStage(
  state: Partial<PlayerState> = {},
  overrides: Partial<Record<string, Override>> = {},
  look: Partial<Appearance> = {},
) {
  let now = { ...STATE, ...state };
  const player = { audio_state: () => now, audio_control: () => now, audio_coming: () => [] };
  const mock = backend({ ...player, ...overrides }, look);
  const app = await renderApp();
  await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.user.keyboard("{F11}");
  const stage = await stageOf(app);
  await app.waitFor(() => {
    expect(app.within(stage).getByRole("heading", { level: 1 })).toBeTruthy();
  });
  return {
    app,
    ...mock,
    stage: app.within(stage),
    element: stage,
    /** The player says it changed. */
    now: async (change: Partial<PlayerState>) => {
      now = { ...now, ...change };
      await app.act(() => emit(PLAYER_EVENTS.state, now));
    },
    at: (ms: number) => app.act(() => emit(PLAYER_EVENTS.position, ms)),
  };
}

it("opens from the cover of the track playing, in the bar and beside the page (KAN-183)", async () => {
  const { fullScreen } = backend();
  const app = await renderApp();
  await playing(app);
  for (const name of ["Lecteur", "En cours"]) {
    const role = name === "Lecteur" ? "region" : "complementary";
    const cover = await app
      .within(await app.screen.findByRole(role, { name }))
      .findByRole("button", { name: "Ouvrir la Scène" });
    expect(cover.getAttribute("title")).toBe("Ouvrir la Scène (F11)");
    await app.user.click(cover);
    // Its own cover opens nothing.
    const stage = app.within(await stageOf(app));
    expect(stage.queryByRole("button", { name: "Ouvrir la Scène" })).toBeNull();
    await app.user.keyboard("{Escape}");
    await noStage(app);
    expect(document.activeElement).toBe(cover);
  }
  expect(fullScreen()).toEqual([true, false, true, false]);
});

const WIDTH = window.innerWidth;

/** The window takes this width, as Windows tells it. */
function resizeTo(width: number, told = true) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  if (told) window.dispatchEvent(new Event("resize"));
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resizeTo(WIDTH, false);
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("The Scène", () => {
  it("opens over the whole screen with F11, and gives the page back as it was", async () => {
    const { fullScreen } = backend();
    const app = await renderApp();
    const row = await playing(app);
    const before = document.activeElement;
    expect(before).not.toBe(document.body);

    await app.user.keyboard("{F11}");
    const stage = await stageOf(app);
    const title = row.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
    expect(app.within(stage).getByRole("heading", { name: title })).toBeTruthy();
    expect(document.activeElement).toBe(stage);
    // Still there, its size kept, out of the keyboard's and the readers' reach.
    expect(row.isConnected).toBe(true);
    expect(page().style.visibility).toBe("hidden");
    expect(fullScreen()).toEqual([true]);

    await app.user.keyboard("{F11}");
    await noStage(app);
    expect(page().getAttribute("style") ?? "").toBe("");
    expect(document.activeElement).toBe(before);
    expect(fullScreen()).toEqual([true, false]);
  });

  it("opens from the player's button, and closes from its own", async () => {
    const { fullScreen } = backend();
    const app = await renderApp();
    await playing(app);
    const open = app.screen.getByRole("button", { name: "Scène" });
    await app.user.click(open);
    const stage = await stageOf(app);
    await app.user.click(app.within(stage).getByRole("button", { name: "Quitter la Scène" }));
    await noStage(app);
    expect(document.activeElement).toBe(open);
    expect(fullScreen()).toEqual([true, false]);
  });

  it("closes with Escape, and the album open behind stays open", async () => {
    backend();
    const app = await renderApp();
    await playing(app);
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox");
    await app.user.dblClick(app.within(albums).getAllByRole("option")[0]);
    const back = await app.screen.findByRole("button", { name: /Albums/ });
    await app.user.keyboard("{F11}");
    const stage = await stageOf(app);

    // F1's list opens over it, and takes the first Escape.
    await app.user.keyboard("{F1}");
    const help = await app.screen.findByRole("dialog", { name: /clavier/i });
    expect(stage.compareDocumentPosition(help)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog", { name: /clavier/i })).toBeNull();
    expect(stage.isConnected).toBe(true);

    await app.user.keyboard("{Escape}");
    await noStage(app);
    expect(back.isConnected).toBe(true);
  });

  it("waits for the window to be back at its size before it shows the page", async () => {
    const { fullScreen } = backend();
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("{F11}");
    await stageOf(app);
    resizeTo(WIDTH + 900);
    await app.user.keyboard("{F11}");
    // Asked twice: left once.
    await app.user.keyboard("{F11}");
    expect(fullScreen()).toEqual([true, false]);
    // Windows goes through other sizes on the way.
    resizeTo(WIDTH + 300);
    await app.act(() => Promise.resolve());
    expect(page().style.visibility).toBe("hidden");
    resizeTo(WIDTH);
    await noStage(app);
  });

  it("does not wait for ever for a window that keeps another size", async () => {
    backend();
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("{F11}");
    await stageOf(app);
    resizeTo(WIDTH + 900);
    await app.user.keyboard("{F11}");
    await noStage(app);
  });

  it("shows in the window when Windows refuses the full screen", async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
    const { fullScreen } = backend({ window_full_screen: () => Promise.reject({ code: "no" }) });
    const app = await renderApp();
    await playing(app);
    await app.user.keyboard("{F11}");
    await stageOf(app);
    await app.user.keyboard("{F11}");
    await noStage(app);
    expect(fullScreen()).toEqual([true, false]);
  });

  it("keeps the player's keys, not those of the page behind", async () => {
    const { told, stage, app, element } = await onStage();
    await app.user.keyboard("c");
    expect(told("audio_control")).toEqual([{ control: { action: "toggle" } }]);
    await app.user.click(stage.getByRole("button", { name: "Suivant" }));
    expect(told("audio_control")).toHaveLength(2);
    // « / » moves in a list, F2 names one, Alt+← changes the page: none is in sight.
    element.focus();
    await app.user.keyboard("/{F2}{Alt>}{ArrowLeft}{/Alt}");
    app.fireEvent.mouseUp(document, { button: 3 });
    expect(app.screen.queryByRole("textbox", { hidden: true, name: /lettres/i })).toBeNull();
    expect(element.isConnected).toBe(true);
    // A window over it is its own: Ctrl+J, a time to go to.
    await app.user.keyboard("{Control>}j{/Control}");
    expect(document.querySelector("[aria-modal=true]")).not.toBeNull();
    await app.user.keyboard("{Escape}");
    expect(element.isConnected).toBe(true);
  });

  it("goes back to the page for what looks for a track", async () => {
    backend();
    const app = await renderApp();
    await playing(app);
    const search = () => app.screen.getByRole("searchbox", { hidden: true });
    await app.user.keyboard("{F11}");
    await stageOf(app);
    await app.user.keyboard("{Control>}f{/Control}");
    await noStage(app);
    expect(document.activeElement).toBe(search());

    // Ctrl+Alt+J, from another program.
    search().blur();
    await app.user.keyboard("{F11}");
    await stageOf(app);
    await app.act(() => emit(HOTKEY_SEARCH));
    await noStage(app);
    expect(document.activeElement).toBe(search());

    // Maj+J: the track playing, in its list.
    search().blur();
    await app.user.keyboard("{F11}");
    await stageOf(app);
    await app.user.keyboard("{Shift>}J{/Shift}");
    await noStage(app);
    await app.waitFor(() => {
      expect(document.activeElement?.getAttribute("role")).toBe("grid");
    });
  });
});

describe("What the Scène shows", () => {
  it("has the track's heart with the player's buttons (KAN-162)", async () => {
    const { stage, now, told } = await onStage({}, { track_favorite: () => false });
    const heart = stage.getByRole("button", { name: "Favori" });
    await vi.waitFor(() => {
      expect(heart.hasAttribute("disabled")).toBe(false);
    });
    // Among them: it fades as they do.
    const buttons = stage.getByRole("button", { name: "Suivant" }).parentElement;
    expect(heart.parentElement).toBe(buttons);
    expect(heart.closest(".stage-fades")).not.toBeNull();
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.click(heart);
    expect(heart.getAttribute("aria-pressed")).toBe("true");
    expect(told("tracks_mark")).toEqual([{ ids: [TRACK.id], favorite: true, rating: null }]);

    // Read in passing, then nothing at all: off.
    await now({ current: { ...TRACK, id: -1 } });
    expect(heart.hasAttribute("disabled")).toBe(true);
    await now({ current: null });
    expect(heart.hasAttribute("disabled")).toBe(true);
    expect(heart.getAttribute("title")).toBe("Ajouter aux favoris (F)");
  });

  it("is the track, its title smaller the longer it is", async () => {
    const { stage, now } = await onStage();
    const heading = () => stage.getByRole("heading");
    expect(heading().textContent).toBe("Un");
    expect(heading().dataset.size).toBeUndefined();
    expect(stage.getByText("Les Pluies")).toBeTruthy();
    expect(stage.getByText("Orages")).toBeTruthy();
    await now({ current: { ...TRACK, title: "La pluie qui tombe sur la ville" } });
    expect(heading().dataset.size).toBe("long");
    await now({ current: { ...TRACK, title: "Allegro ma non troppo, ".repeat(4) } });
    expect(heading().dataset.size).toBe("longer");
    // A file of the queue gone since: nothing but its place.
    await now({ current: { ...TRACK, title: "", artist: null, album: null } });
    expect(heading().textContent).toBe("Morceau introuvable");
    expect(stage.queryByText("Orages")).toBeNull();
  });

  it("says that nothing plays, without buttons nor position", async () => {
    const { stage, element } = await onStage({ current: null, playing: false, queueLength: 0 });
    expect(stage.getByRole("heading", { name: "Rien en cours" })).toBeTruthy();
    expect(stage.getByText(/Dépose des fichiers ici/)).toBeTruthy();
    expect(stage.getAllByRole("button")).toHaveLength(1);
    expect(stage.queryByRole("slider")).toBeNull();
    // Files dropped on it play (DropZone).
    expect(element.dataset.drop).toBe("play");
  });

  it("goes on from the end of the queue, and says what the player says", async () => {
    let added: () => unknown = () => 0;
    const { stage, now, app } = await onStage(
      { ended: true, playing: false },
      { audio_continue: () => added() },
    );
    const goOn = stage.getByRole("button", { name: "Continuer dans le même esprit" });
    await app.user.click(goOn);
    // Said over the Scène too, as everywhere (KAN-176).
    expect(
      (await app.screen.findByText("Aucun autre morceau à ajouter.")).closest(".toast"),
    ).toBeTruthy();
    added = () => 3;
    await app.user.click(goOn);
    await now({ ended: false, notice: { kind: "output_gone" } });
    expect(stage.getByRole("status").textContent).not.toBe("");
  });

  it("puts the cover behind, the last one until the next is there", async () => {
    let made = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:cover-${String(++made)}`);
    let ready = Promise.resolve();
    const { element, now, app } = await onStage(
      { current: { ...TRACK, hasCover: true } },
      { track_cover: () => ready.then(() => new Uint8Array([255, 216]).buffer) },
    );
    const behind = () =>
      [...element.querySelectorAll<HTMLElement>(".stage-behind .backdrop-image")].map(
        (layer) => layer.style.backgroundImage,
      );
    await app.waitFor(() => {
      expect(behind()).toHaveLength(1);
    });
    const [first] = behind();
    // The buttons' colour goes with it.
    expect(element.style.getPropertyValue("--accent")).toMatch(/^#/);

    let done: () => void = () => undefined;
    ready = new Promise((resolve) => {
      done = resolve;
    });
    await now({ current: { ...TRACK, id: 2, hasCover: true } });
    expect(behind()).toEqual([first]);
    done();
    await app.waitFor(() => {
      expect(behind()).toHaveLength(2);
    });
    // The new one fades in over the last.
    expect(behind()[0]).toBe(first);
    expect(behind()[1]).not.toBe(first);
    // A track without one: the palette's page.
    await now({ current: { ...TRACK, id: 3 } });
    expect(element.querySelector(".stage-behind")).toBeNull();
    expect(element.style.getPropertyValue("--accent")).toBe("");
  });

  it("has a plain background in high contrast, and still sound", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cover");
    const { element, told, app } = await onStage(
      { current: { ...TRACK, hasCover: true } },
      { track_cover: () => new Uint8Array([255, 216]).buffer },
      { highContrast: true },
    );
    await app.waitFor(() => {
      expect(element.querySelector("img")).not.toBeNull();
    });
    expect(element.querySelector(".stage-behind")).toBeNull();
    expect(element.querySelector("canvas")).toBeNull();
    // Measured for the bar only, until the Scène took its place.
    expect(told("audio_scope").pop()).toEqual({ on: false });
  });

  it("has the waves of the sound, the bar's own off meanwhile", async () => {
    const { element, told, app } = await onStage();
    expect(element.querySelector(".stage-waves canvas")).not.toBeNull();
    expect(document.querySelectorAll("canvas")).toHaveLength(1);
    const last = () => (told("audio_scope").pop() as { on: boolean }).on;
    await app.waitFor(() => {
      expect(last()).toBe(true);
    });
    await app.user.keyboard("{F11}");
    await noStage(app);
    expect(document.querySelectorAll(".now-playing canvas")).toHaveLength(1);
    await app.waitFor(() => {
      expect(last()).toBe(true);
    });
  });
});

describe("The volume and the next tracks (KAN-218)", () => {
  const next = (id: number, more: object = {}) => ({
    ...TRACK,
    id,
    position: id,
    title: `Titre ${String(id)}`,
    ...more,
  });
  const coming = () => [next(5), next(6, { artist: null, skip: "missing" }), next(7), next(8)];

  it("are there to be used without leaving it", async () => {
    const { app, stage, told } = await onStage({}, { audio_coming: coming });
    app.fireEvent.change(stage.getByRole("slider", { name: "Volume" }), {
      target: { value: "20" },
    });
    await app.user.click(stage.getByRole("button", { name: "Couper le son" }));
    expect(told("audio_control")).toEqual([
      { control: { action: "volume", volume: 0.2 } },
      { control: { action: "mute", muted: true } },
    ]);

    // The next three, whichever the player reads: a click plays one.
    const list = app.within(stage.getByRole("region", { name: "Ensuite" }));
    const rows = list.getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Titre 5Les Pluies",
      "Titre 6",
      "Titre 7Les Pluies",
    ]);
    await app.user.click(rows[2]);
    expect(told("audio_control").pop()).toEqual({
      control: { action: "jump", position: 7, id: 7 },
    });
    expect(stage.getByRole("heading", { level: 1 })).toBeTruthy();
  });

  it("say nothing of what comes next when nothing does", async () => {
    const { stage } = await onStage();
    expect(stage.getByRole("slider", { name: "Volume" })).toBeTruthy();
    expect(stage.queryByRole("region", { name: "Ensuite" })).toBeNull();
  });

  it("the artist and the album are ways to their pages, which leave it", async () => {
    backend();
    const app = await renderApp();
    const row = await playing(app);
    const [artist, album] = ["artist", "album"].map(
      (kind) => row.querySelector(`[data-go="${kind}"]`)?.textContent ?? "",
    );
    for (const [name, title] of [
      [`Aller à l'artiste « ${artist} »`, artist],
      [`Aller à l'album « ${album} »`, album],
    ]) {
      await app.user.keyboard("{F11}");
      await app.user.click(app.within(await stageOf(app)).getByRole("button", { name }));
      await noStage(app);
      expect(app.screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
      expect(page().style.visibility).toBe("");
    }
  });
});

describe("The next track", () => {
  const next = (more: Partial<Playable> = {}): Playable => ({
    ...TRACK,
    id: 2,
    title: "Deux",
    ...more,
  });

  it("is announced in the last seconds, the first the player reads", async () => {
    const { stage, at } = await onStage(
      {},
      {
        audio_coming: () => [next({ id: 9, title: "Un WMA", skip: "format" }), next()],
      },
    );
    expect(stage.queryByText(/^Ensuite :/)).toBeNull();
    await at(164_000);
    expect(stage.queryByText(/^Ensuite :/)).toBeNull();
    await at(165_500);
    expect(stage.getByText(/^Ensuite :/).textContent).toBe("Ensuite : Deux · Les Pluies");
    // Back in the track: no more.
    await at(20_000);
    expect(stage.queryByText(/^Ensuite :/)).toBeNull();
  });

  it("is said without what its tags do not say", async () => {
    const { stage } = await onStage(
      { positionMs: 175_000 },
      { audio_coming: () => [next({ title: "", artist: null })] },
    );
    expect((await stage.findByText(/^Ensuite :/)).textContent).toBe(
      "Ensuite : Morceau introuvable",
    );
  });

  it("is not announced when the player will not go on to it", async () => {
    const { stage, now, app } = await onStage(
      { positionMs: 175_000 },
      { audio_coming: () => [next({ album: "Éclaircies" })] },
    );
    const said = () => stage.queryByText(/^Ensuite :/) !== null;
    await app.waitFor(() => {
      expect(said()).toBe(true);
    });
    await now({ stopAfter: true });
    expect(said()).toBe(false);
    await now({ stopAfter: false, sleep: { kind: "track", endsAtMs: null } });
    expect(said()).toBe(false);
    await now({ sleep: { kind: "album", endsAtMs: null } });
    expect(said()).toBe(false);
    await now({ sleep: null, repeat: "one" });
    expect(said()).toBe(false);
    // A track whose length is not known has no last seconds.
    await now({ repeat: "off", current: { ...TRACK, durationMs: null } });
    expect(said()).toBe(false);
  });
});

describe("Once nothing moves", () => {
  /** The Scène, its three seconds run by hand. */
  async function resting() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const opened = await onStage();
    const pass = (ms: number) => {
      opened.app.act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    const move = (screenX: number) => {
      const event = new MouseEvent("pointermove", { bubbles: true, screenX, screenY: 5 });
      opened.app.act(() => {
        opened.element.dispatchEvent(event);
      });
    };
    const still = () => opened.element.dataset.still === "true";
    return { ...opened, pass, move, still };
  }

  it("what is there to be used fades, until something moves again", async () => {
    const { app, element, pass, move, still } = await resting();
    move(10);
    pass(2_500);
    expect(still()).toBe(false);
    pass(600);
    expect(still()).toBe(true);
    // Told again at the same place: something changed under the pointer.
    move(10);
    expect(still()).toBe(true);
    move(11);
    expect(still()).toBe(false);
    pass(3_100);
    expect(still()).toBe(true);
    app.fireEvent.keyDown(element, { key: "Shift" });
    expect(still()).toBe(false);
    pass(3_100);
    app.fireEvent.pointerDown(element);
    expect(still()).toBe(false);
  });

  it("a button reached with the keyboard stays in sight", async () => {
    const { app, stage, pass, still } = await resting();
    const button = stage.getByRole("button", { name: "Suivant" });
    app.act(() => {
      button.focus();
    });
    app.fireEvent.keyDown(button, { key: "Tab" });
    pass(6_500);
    expect(still()).toBe(false);
    app.act(() => {
      button.blur();
    });
    pass(3_100);
    expect(still()).toBe(true);
  });
});
