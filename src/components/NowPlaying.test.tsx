// @vitest-environment jsdom
// The built-in player (KAN-8) as a user meets it: a row played, the bar at
// the bottom and its buttons, the queue, and the track menu's entries. The
// fake backend plays the fake tracks; some tests answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { createMockAppearance, type MockAppearance } from "../dev/mockAppearance";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE, type Appearance } from "../lib/appearance";
import { PLAYER_EVENTS, type PlayerState } from "../lib/audio";
import { BANDS, SCOPE_EVENT } from "../lib/scope";
import { FLAT_EQUALIZER } from "../lib/equalizer";
import { chooseIn } from "../dev/testMenus";
import { playerLoaded } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}, appearance?: MockAppearance) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock, appearance });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

/** The player on a track of its own, paused. */
const stateOf = (id: number): PlayerState => ({
  current: {
    id,
    title: "Un",
    artist: "Les Pluies",
    album: "Orages",
    durationMs: 180_000,
    hasCover: false,
    skip: null,
  },
  playing: false,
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
});

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The rows of the list, once drawn. */
async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

const titleOf = (row: HTMLElement) =>
  row.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";

const bar = (app: App) => app.within(app.screen.getByRole("region", { name: "Lecteur" }));

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Built-in player", () => {
  it("is there with nothing playing, what needs a track greyed (KAN-183)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    const on = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    expect(on.getByText("Rien en cours")).toBeTruthy();
    expect(on.getByText(/^Double-clique sur un morceau/)).toBeTruthy();
    // The room of a cover, which opens nothing.
    expect(document.querySelector(".now-playing .now-cover-none")).toBeTruthy();
    expect(on.queryByRole("button", { name: "Ouvrir la Scène" })).toBeNull();
    const greyed = (all: HTMLElement[]) =>
      all
        .filter((e) => (e as HTMLButtonElement | HTMLInputElement).disabled)
        .map((e) => e.getAttribute("aria-label"));
    const NEEDS_A_TRACK = [
      "Précédent",
      "Lecture",
      "Suivant",
      "Favori",
      "Montrer le morceau en cours",
      "Colonne En cours",
    ];
    expect(greyed(on.getAllByRole("button"))).toEqual(NEEDS_A_TRACK);
    expect(greyed(on.getAllByRole("slider"))).toEqual(["Position dans le morceau"]);

    // The volume is set before anything plays, by its wheel too.
    const slider = on.getByRole<HTMLInputElement>("slider", { name: "Volume" });
    app.fireEvent.change(slider, { target: { value: "60" } });
    await app.waitFor(() => {
      expect(slider.value).toBe("60");
    });
    const scrolls = (element: HTMLElement, turned: WheelEventInit) =>
      app.fireEvent.wheel(element, turned);
    expect(scrolls(slider, { deltaY: 100 })).toBe(false);
    await app.waitFor(() => {
      expect(slider.value).toBe("55");
    });
    expect(scrolls(on.getByRole("button", { name: "Couper le son" }), { deltaY: -200 })).toBe(
      false,
    );
    await app.waitFor(() => {
      expect(slider.value).toBe("65");
    });
    // With Ctrl, it is the window's zoom.
    scrolls(slider, { deltaY: 100, ctrlKey: true });
    const sent = calls
      .filter((c) => c.cmd === "audio_control")
      .map((c) => (c.args as { control: { volume?: number } }).control.volume);
    expect(sent).toEqual([0.6, 0.55, 0.65]);

    // The queue, empty: nothing to save nor to empty.
    await app.user.click(on.getByRole("button", { name: "File d'attente" }));
    const queue = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    expect(queue.getByText("La file d'attente est vide.")).toBeTruthy();
    expect(queue.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Fermer",
    ]);
    await app.user.keyboard("{Escape}");

    await app.user.dblClick(list[1]);
    await on.findByRole("button", { name: "Pause" });
    await app.waitFor(() => {
      expect(greyed(on.getAllByRole("button"))).toEqual([]);
    });
    expect(on.queryByText(/^Double-clique sur un morceau/)).toBeNull();
  });

  it("plays a queue filled while nothing played, from its first track (KAN-183)", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    const on = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    app.fireEvent.contextMenu(list[1]);
    await app.user.click(app.screen.getByRole("menuitem", { name: /^Ajouter à la file/ }));
    await on.findByText("La file d'attente est prête : appuie sur Lecture.");
    expect(on.getByText("Rien en cours")).toBeTruthy();
    const play = on.getByRole<HTMLButtonElement>("button", { name: "Lecture" });
    expect(play.disabled).toBe(false);
    for (const name of ["Précédent", "Suivant"])
      expect(on.getByRole<HTMLButtonElement>("button", { name }).disabled).toBe(true);
    await app.user.click(play);
    await on.findByRole("button", { name: "Pause" });
    expect(on.getByText(titleOf(list[1]))).toBeTruthy();
    expect(on.queryByText(/^La file d'attente est prête/)).toBeNull();
  });

  it("has only what changes with the track on its left (KAN-227)", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[1]);
    await playerLoaded(app);
    const track = document.querySelector<HTMLElement>(".now-playing .now-track");
    const named = (within: HTMLElement | null) =>
      [...(within?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"));
    // Its cover, its title, its artist and its album; none of the fixed ones.
    for (const fixed of ["Favori", "Montrer le morceau en cours"])
      expect(named(track)).not.toContain(fixed);
    const heart = bar(app).getByRole("button", { name: "Favori" });
    expect(named(heart.closest<HTMLElement>(".now-side")).slice(0, 3)).toEqual([
      "Favori",
      "Montrer le morceau en cours",
      "Couper le son",
    ]);
  });

  it("leaves its room to the page with another player chosen (KAN-183)", async () => {
    backend({
      players_list: () => ({ detected: [], chosen: { kind: "default", opensWith: null } }),
    });
    const app = await renderApp();
    await rows(app);
    await app.waitFor(() => {
      expect(app.screen.queryByRole("region", { name: "Lecteur" })).toBeNull();
    });
  });

  it("plays the list from a row double-clicked, with the bar's buttons", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[1]);
    const player = await playerLoaded(app);
    const on = app.within(player);
    expect(on.getByText(titleOf(list[1]))).toBeTruthy();
    // The gain it plays with (KAN-63), said over the volume.
    expect(on.getByRole("slider", { name: "Volume" }).getAttribute("title")).toMatch(
      /^Volume égalisé : [−+]?\d+,\d\d dB \((gain du morceau|gain de l'album|morceau sans ReplayGain)\)$/,
    );
    // The médiathèque's icons (KAN-66): the queue's, and its length.
    const queue = on.getByRole("button", { name: "File d'attente" });
    expect(queue.querySelector(".icon-queue")).toBeTruthy();
    expect(queue.textContent).toBe(String(list.length));

    await app.user.click(on.getByRole("button", { name: "Pause" }));
    expect(on.getByRole("button", { name: "Lecture" })).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Suivant" }));
    expect(on.getByText(titleOf(list[2]))).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Précédent" }));
    expect(on.getByText(titleOf(list[1]))).toBeTruthy();

    const shuffle = on.getByRole("button", { name: "Lecture aléatoire" });
    await app.user.click(shuffle);
    expect(shuffle.getAttribute("aria-pressed")).toBe("true");
    await app.user.click(on.getByRole("button", { name: "Répéter : non" }));
    await app.user.click(on.getByRole("button", { name: "Répéter : toute la file" }));
    const once = on.getByRole("button", { name: "Répéter : ce morceau" });
    expect(once.querySelector(".icon-repeatOne")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Couper le son" }));
    const muted = on.getByRole("button", { name: "Remettre le son" });
    expect(muted.querySelector(".icon-mute")).toBeTruthy();

    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(on.getByRole("slider", { name: "Volume" }), { target: { value: "40" } });
    await app.waitFor(() => {
      expect(on.getByRole<HTMLInputElement>("slider", { name: "Volume" }).value).toBe("40");
    });
    // Dragged, the bar shows where it goes; let go, the player seeks there.
    const seek = on.getByRole<HTMLInputElement>("slider", { name: "Position dans le morceau" });
    fireEvent.change(seek, { target: { value: "60000" } });
    expect(seek.getAttribute("aria-valuetext")).toMatch(/^1:00 sur /);
    fireEvent.pointerUp(seek);
    fireEvent.blur(seek);
    await app.waitFor(() => {
      expect(Number(seek.value)).toBeGreaterThanOrEqual(60_000);
    });
  });

  it("shows the queue around the track playing, to play, move or remove", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const on = bar(app);
    await app.user.click(await on.findByRole("button", { name: "File d'attente" }));
    const panel = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    const entries = async () => {
      await panel.findAllByRole("listitem");
      return panel.getAllByRole("listitem");
    };
    expect((await entries())[0].getAttribute("aria-current")).toBe("true");
    expect(panel.getByRole("button", { name: `Monter « ${titleOf(list[0])} »` })).toHaveProperty(
      "disabled",
      true,
    );
    await app.user.click(panel.getByRole("button", { name: `Descendre « ${titleOf(list[0])} »` }));
    await app.waitFor(() => {
      expect(panel.getAllByRole("listitem")[1].getAttribute("aria-current")).toBe("true");
    });
    await app.user.click(panel.getByRole("button", { name: `Monter « ${titleOf(list[0])} »` }));
    await app.user.click(panel.getByRole("button", { name: new RegExp(`^${titleOf(list[2])}`) }));
    await app.waitFor(() => {
      expect(panel.getAllByRole("listitem")[2].getAttribute("aria-current")).toBe("true");
    });
    await app.user.click(
      panel.getByRole("button", { name: `Retirer « ${titleOf(list[0])} » de la file` }),
    );
    await app.waitFor(() => {
      expect(panel.getAllByRole("listitem")).toHaveLength(list.length - 1);
    });
    // Escape closes it, the page stays.
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.user.click(on.getByRole("button", { name: "File d'attente" }));
    await app.user.click(app.screen.getByRole("button", { name: "Vider la file d'attente" }));
    expect(await on.findByText("Rien en cours")).toBeTruthy();
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("puts back a queue emptied, until another one plays (KAN-176)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    const empty = async () => {
      await app.user.click(await bar(app).findByRole("button", { name: "File d'attente" }));
      await app.user.click(app.screen.getByRole("button", { name: "Vider la file d'attente" }));
    };
    const undo = () => app.screen.queryByRole("button", { name: "Annuler" });
    await app.user.dblClick(list[1]);
    await empty();
    expect(
      await app.screen.findByText(`File d'attente vidée : ${String(list.length)} morceaux.`),
    ).toBeTruthy();
    expect(await bar(app).findByText("Rien en cours")).toBeTruthy();
    await app.user.click(undo() as HTMLElement);
    // The same tracks, the one that played at its place.
    expect(await bar(app).findByText(titleOf(list[1]))).toBeTruthy();
    expect(bar(app).getByRole("button", { name: "File d'attente" }).textContent).toBe(
      String(list.length),
    );
    expect(undo()).toBeNull();
    // Its panel does not open by itself.
    expect(app.screen.queryByRole("dialog")).toBeNull();

    await empty();
    expect(await app.screen.findByText(/^File d'attente vidée/)).toBeTruthy();
    await app.user.dblClick((await rows(app))[0]);
    await app.waitFor(() => {
      expect(undo()).toBeNull();
    });
    // Nothing to put back over another queue, nor twice.
    const { invoke } = await import("@tauri-apps/api/core");
    await app.act(() => invoke("audio_control", { control: { action: "refill" } }));
    expect(bar(app).getByText(titleOf(list[0]))).toBeTruthy();
    expect(
      calls.filter(
        (c) => (c.args as { control?: { action: string } }).control?.action === "refill",
      ),
    ).toHaveLength(2);
  });

  it("acts on the track a row shows, even clicked again before the queue comes back (KAN-89)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const on = bar(app);
    await app.user.click(await on.findByRole("button", { name: "File d'attente" }));
    const panel = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    await panel.findAllByRole("listitem");
    const remove = panel.getByRole("button", {
      name: `Retirer « ${titleOf(list[1])} » de la file`,
    });
    // Twice, before the new window of the queue comes: the second names a
    // track no longer there, and nothing else is taken out.
    app.fireEvent.click(remove);
    app.fireEvent.click(remove);
    await app.waitFor(() => {
      expect(panel.getAllByRole("listitem")).toHaveLength(list.length - 1);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(panel.getAllByRole("listitem")).toHaveLength(list.length - 1);
    expect(panel.queryByRole("button", { name: new RegExp(`^${titleOf(list[2])}`) })).toBeTruthy();
    const removes = calls.filter(
      (c) =>
        c.cmd === "audio_control" &&
        (c.args as { control: { action: string } }).control.action === "remove",
    );
    expect(removes).toHaveLength(2);
    // What left can come back, the last one only.
    expect(app.screen.getAllByText(/retiré de la file d'attente\.$/)).toHaveLength(1);
  });

  it("moves a track dragged between two rows of the queue (KAN-114)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const on = bar(app);
    await app.user.click(await on.findByRole("button", { name: "File d'attente" }));
    const panel = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    await panel.findAllByRole("listitem");
    const queue = panel.getByRole("list");
    const items = () => panel.getAllByRole("listitem");
    const names = () => items().map((li) => li.querySelector(".queue-title")?.textContent);
    const before = names();
    const n = before.length;
    const moves = () =>
      calls
        .filter((c) => c.cmd === "audio_control")
        .map((c) => (c.args as { control: { action: string } }).control)
        .filter((c) => c.action === "move");
    // jsdom lays nothing out: each row ROW high, one under the other.
    const ROW = 40;
    let listBox = new DOMRect(0, 0, 0, 0);
    const boxes = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this === queue) return listBox;
        if (this.parentElement !== queue) return new DOMRect(0, 0, 0, 0);
        return new DOMRect(0, [...queue.children].indexOf(this) * ROW, 300, ROW);
      });
    const { fireEvent } = app;
    const play = (i: number) => items()[i].querySelector(".queue-play") as HTMLElement;
    const press = (i: number, init: object = {}) => {
      fireEvent.pointerDown(play(i), { button: 0, clientY: i * ROW + 10, ...init });
    };

    // The track playing, dropped between the third and the fourth.
    press(0);
    fireEvent.pointerMove(window, { clientY: 12 });
    expect(queue.querySelector("[data-drop]")).toBeNull();
    fireEvent.pointerMove(window, { clientY: 3 * ROW - 5 });
    expect(items()[3].dataset.drop).toBe("before");
    expect(items()[0].classList.contains("dragged")).toBe(true);
    expect(queue.classList.contains("dragging")).toBe(true);
    fireEvent.pointerUp(window, { clientY: 3 * ROW - 5 });
    // The click the drop makes plays nothing.
    fireEvent.click(play(0));
    expect(queue.querySelector("[data-drop]")).toBeNull();
    await app.waitFor(() => {
      expect(names()).toEqual([before[1], before[2], before[0], ...before.slice(3)]);
    });
    expect(items()[2].getAttribute("aria-current")).toBe("true");
    const id = expect.any(Number) as number;
    expect(moves()).toEqual([{ action: "move", rows: [{ position: 0, id }], before: 3 }]);
    expect(
      calls.some(
        (c) => (c.args as { control?: { action: string } } | undefined)?.control?.action === "jump",
      ),
    ).toBe(false);

    // The second, dropped under the last.
    press(1);
    fireEvent.pointerMove(window, { clientY: n * ROW + 30 });
    expect(items()[n - 1].dataset.drop).toBe("after");
    fireEvent.pointerUp(window, { clientY: n * ROW + 30 });
    await app.waitFor(() => {
      expect(names()[n - 1]).toBe(before[2]);
    });
    // The fourth, dropped up, between the first and the second.
    const fourth = names()[3];
    press(3);
    fireEvent.pointerMove(window, { clientY: ROW - 5 });
    expect(items()[1].dataset.drop).toBe("before");
    fireEvent.pointerUp(window, { clientY: ROW - 5 });
    await app.waitFor(() => {
      expect(names()[1]).toBe(fourth);
    });

    // Dropped where it already is: nothing moves.
    const moved = moves().length;
    press(1);
    fireEvent.pointerMove(window, { clientY: ROW + 16 });
    fireEvent.pointerMove(window, { clientY: ROW + 35 });
    fireEvent.pointerUp(window, { clientY: ROW + 35 });
    // Pressed without moving, on ↑ ↓ ✕, with a key or another button, or
    // under the rows: not dragged.
    press(3);
    fireEvent.pointerMove(window, { clientY: 3 * ROW + 12 });
    fireEvent.pointerUp(window, { clientY: 3 * ROW + 12 });
    for (const init of [
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { metaKey: true },
      { button: 2 },
    ]) {
      press(3, init);
    }
    fireEvent.pointerDown(items()[3].querySelector(".now-btn") as HTMLElement, { button: 0 });
    fireEvent.pointerDown(queue, { button: 0 });
    fireEvent.pointerMove(window, { clientY: 0 });
    fireEvent.pointerUp(window, { clientY: 0 });
    // Cancelled by Windows: nothing moves.
    press(3);
    fireEvent.pointerMove(window, { clientY: 0 });
    fireEvent.pointerCancel(window);
    expect(queue.querySelector("[data-drop]")).toBeNull();
    fireEvent.pointerUp(window, { clientY: 0 });

    // Dragged near the top or the bottom of the queue, it scrolls.
    listBox = new DOMRect(0, 0, 300, 200);
    Object.defineProperty(queue, "scrollTop", { value: 100, writable: true });
    press(2);
    fireEvent.pointerMove(window, { clientY: 10 });
    expect(queue.scrollTop).toBe(76);
    fireEvent.pointerMove(window, { clientY: 195 });
    expect(queue.scrollTop).toBe(100);
    fireEvent.pointerMove(window, { clientY: 100 });
    expect(queue.scrollTop).toBe(100);
    // The panel closed under it: dropped, nothing moves.
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    fireEvent.pointerUp(window, { clientY: 100 });
    boxes.mockRestore();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(moves()).toHaveLength(moved);
  });

  it("shows only a window of a long queue", async () => {
    const ids = Array.from({ length: 400 }, (_, i) => i + 1);
    const state: PlayerState = {
      current: null,
      playing: false,
      positionMs: 0,
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
      queueLength: ids.length,
      queueVersion: 1,
      at: 100,
      notice: { kind: "stopped" },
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
    const { calls } = backend({
      audio_state: () => state,
      audio_queue: (args) => {
        const { from, count } = args as { from: number; count: number };
        return ids.slice(from, from + count).map((id) => ({
          id,
          title: id === 101 ? "" : `Track ${String(id)}`,
          artist: null,
          album: null,
          durationMs: id === 102 ? null : 1000,
          hasCover: false,
          skip: id === 101 ? "gone" : null,
        }));
      },
      audio_control: refuse({ code: "database", message: "locked" }),
    });
    const app = await renderApp();
    const on = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    await on.findByText("Lecture arrêtée : plusieurs morceaux de suite ne se lisent pas.");
    expect(on.getByText("Rien en cours")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "File d'attente" }));
    const panel = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    await panel.findByText("80 morceaux joués avant");
    expect(panel.getByText("Morceau introuvable")).toBeTruthy();
    expect(panel.getByText("Track 100")).toBeTruthy();
    expect(panel.getByText("100 autres morceaux ensuite")).toBeTruthy();
    // The queue's panel alone: with no track to show, the « En cours » column
    // is not there to ask what comes next.
    const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
    expect(asked("audio_queue")).toEqual([{ from: 80, count: 220 }]);
    expect(asked("audio_coming")).toEqual([]);
    // A button refused: said over the bar.
    await app.user.click(panel.getByRole("button", { name: "Fermer" }));
    await app.user.click(on.getByRole("button", { name: "Suivant" }));
    expect(await app.screen.findByText("Erreur de la base de Kanade : locked")).toBeTruthy();
  });

  it("sets the track playing's favourite, one with its row's and the page's count (KAN-162)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await playerLoaded(app);
    const heart = bar(app).getByRole("button", { name: "Favori" });
    const pressed = (button: HTMLElement) => button.getAttribute("aria-pressed") === "true";
    const inRow = (row: HTMLElement) => app.within(row).getByRole("button", { name: "Favori" });
    // Said once there are some.
    const favorites = () => {
      const entry = app.screen.getByRole("button", { name: /^Favoris/ });
      return Number(/\d+/.exec(entry.textContent)?.[0] ?? 0);
    };
    await app.waitFor(() => {
      expect(heart.hasAttribute("disabled")).toBe(false);
    });
    const [was, count] = [pressed(heart), favorites()];
    expect(pressed(inRow(list[0]))).toBe(was);
    expect(heart.querySelector(".icon-heart")).toBeTruthy();

    // Its heart, with the keyboard: the row's and the count follow.
    heart.focus();
    await app.user.keyboard("{Enter}");
    expect(pressed(heart)).toBe(!was);
    await app.waitFor(() => {
      expect(pressed(inRow(list[0]))).toBe(!was);
      expect(favorites()).toBe(was ? count - 1 : count + 1);
    });
    // The row's: its own follows.
    await app.user.click(inRow(list[0]));
    await app.waitFor(() => {
      expect(pressed(heart)).toBe(was);
    });
    expect(calls.filter((c) => c.cmd === "tracks_mark")).toHaveLength(2);

    // The next track has its own, and the button keeps the keyboard.
    heart.focus();
    app.fireEvent.click(bar(app).getByRole("button", { name: "Suivant" }));
    await app.waitFor(() => {
      expect(bar(app).getByText(titleOf(list[1]))).toBeTruthy();
      expect(pressed(heart)).toBe(pressed(inRow(list[1])));
    });
    expect(document.activeElement).toBe(heart);
  });

  it("is the same heart in the classic layout, off for a file out of the libraries (KAN-162)", async () => {
    const appearance = createMockAppearance();
    appearance.handle("appearance_set", {
      appearance: { ...DEFAULT_APPEARANCE, layout: "classic" },
    });
    let on = true;
    let id = 5;
    const { calls } = backend(
      {
        audio_state: () => stateOf(id),
        track_favorite: () => on,
      },
      appearance,
    );
    const app = await renderApp();
    await playerLoaded(app);
    const heart = bar(app).getByRole("button", { name: "Favori" });
    const full = () => heart.querySelector(".icon-heart")?.getAttribute("fill") === "currentColor";
    await app.waitFor(() => {
      expect(full()).toBe(true);
    });
    expect(heart.getAttribute("title")).toBe("Retirer des favoris (F)");
    on = false;
    await app.user.click(heart);
    expect(full()).toBe(false);
    expect(heart.getAttribute("title")).toBe("Ajouter aux favoris (F)");

    id = -1;
    await app.act(() => emit(PLAYER_EVENTS.state, stateOf(id)));
    expect(heart.hasAttribute("disabled")).toBe(true);
    expect(heart.getAttribute("title")).toBe(
      "Pas de favori pour un fichier hors des bibliothèques",
    );
    const reveal = app.screen.getByRole("button", { name: "Montrer le morceau en cours" });
    expect(reveal.hasAttribute("disabled")).toBe(true);
    expect(calls.filter((c) => c.cmd === "track_favorite")).toHaveLength(1);
  });

  it("hears the player's position and state as it plays", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const on = bar(app);
    const seek = await on.findByRole<HTMLInputElement>("slider", {
      name: "Position dans le morceau",
    });
    // Paused: the fake player's clock would say its own position after this one.
    await app.user.click(on.getByRole("button", { name: "Pause" }));
    await on.findByRole("button", { name: "Lecture" });
    await app.act(() => emit(PLAYER_EVENTS.position, 42_000));
    expect(seek.value).toBe("42000");
    expect(on.getAllByText("0:42").length).toBeGreaterThan(0);
  });

  it("hears a track played as the window opens, and leaves the older read", async () => {
    const state = (title: string, playing: boolean): PlayerState => ({
      current: {
        id: title.length,
        title,
        artist: null,
        album: null,
        durationMs: 60_000,
        hasCover: false,
        skip: null,
      },
      playing,
      positionMs: 0,
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
      queueLength: 1,
      queueVersion: 1,
      at: 0,
      notice: null,
      leveling: { mode: "off", preampDb: 0, fallbackDb: -6 },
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
    });
    backend({
      // A file opened from the Explorer (KAN-74) plays as the window reads
      // the player: it is told, and the read, older, answers after.
      audio_state: async () => {
        await emit(PLAYER_EVENTS.state, state("De passage", true));
        return state("Avant", false);
      },
    });
    const app = await renderApp();
    const on = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    expect(await on.findByText("De passage")).toBeTruthy();
    await app.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(on.queryByText("Avant")).toBeNull();
    expect(on.getByRole("button", { name: "Pause" })).toBeTruthy();
  });

  it("has no bar without a player, nor a queue when it fails", async () => {
    backend({
      audio_state: refuse({ code: "database", message: "fermée" }),
    });
    const app = await renderApp();
    await rows(app);
    expect(app.screen.queryByRole("region", { name: "Lecteur" })).toBeNull();
  });

  it("says when the queue cannot be read", async () => {
    backend({
      audio_state: () => ({
        current: null,
        playing: false,
        positionMs: 0,
        volume: 0,
        muted: false,
        repeat: "off",
        shuffle: false,
        queueLength: 2,
        queueVersion: 1,
        at: null,
        notice: null,
        leveling: { mode: "off", preampDb: 0, fallbackDb: -6 },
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
      }),
      audio_queue: refuse({ code: "database", message: "fermée" }),
    });
    const app = await renderApp();
    const on = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    // Tracks wait: play starts them. The volume down: the sound shown cut.
    expect(on.getByRole("button", { name: "Lecture" })).toHaveProperty("disabled", false);
    const sound = on.getByRole("button", { name: "Couper le son" });
    expect(sound.querySelector(".icon-mute")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "File d'attente" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
    // Another key than Escape leaves it open.
    await app.user.keyboard("a");
    expect(app.screen.getByRole("dialog", { name: "File d'attente" })).toBeTruthy();
  });

  it("opens the mini player in Kanade's place, pinned as it was left (KAN-78)", async () => {
    let refused = false;
    const { calls } = backend({
      mini_open: () => {
        if (refused) return refuse("not allowed")();
        return null;
      },
    });
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    const mini = bar(app).getByRole("button", { name: "Mini-lecteur" });
    expect(mini.getAttribute("title")).toBe(
      "Mini-lecteur : une petite fenêtre à la place de Kanade",
    );
    expect(mini.querySelector(".icon-mini")).toBeTruthy();
    await app.user.click(mini);
    localStorage.setItem("kanade.miniOnTop", "false");
    // Refused (no window made): the bar stays as it is.
    refused = true;
    await app.user.click(mini);
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "mini_open").map((c) => c.args)).toEqual([
        { onTop: true, next: false },
        { onTop: false, next: false },
      ]);
    });
    expect(bar(app).getByRole("button", { name: "Mini-lecteur" })).toBeTruthy();
    localStorage.clear();
  });

  it("stops on the sleep timer chosen, and says what is left (KAN-92)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    const on = bar(app);
    const timer = on.getByRole("button", { name: "Minuterie de mise en veille" });
    expect(timer.getAttribute("aria-haspopup")).toBe("menu");
    expect(timer.querySelector(".icon-sleep")).toBeTruthy();

    // Opened on its first choice; the arrows go round, Échap closes it.
    await app.user.click(timer);
    const menu = app.screen.getByRole("menu", { name: "Arrêter la lecture" });
    const items = app.within(menu).getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "Dans 15 minutes",
      "Dans 30 minutes",
      "Dans 45 minutes",
      "Dans 1 heure",
      "Dans 1 h 30",
      "À la fin du morceau",
      "À la fin de l'album",
      "À la fin de la file d'attente",
    ]);
    expect(document.activeElement).toBe(items[0]);
    await app.user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(items[7]);
    await app.user.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(items[1]);
    // A letter is neither the menu's nor the player's while it is open.
    await app.user.keyboard("x");
    expect(document.activeElement).toBe(items[1]);
    expect(on.getByRole("button", { name: "Pause" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(timer);
    // The player still plays: Échap was the menu's. Tab closes it too.
    expect(on.getByRole("button", { name: "Pause" })).toBeTruthy();
    await app.user.click(timer);
    await app.user.keyboard("{Tab}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(timer);

    await app.user.click(timer);
    await app.user.click(app.screen.getByRole("menuitemradio", { name: "Dans 15 minutes" }));
    expect(app.screen.queryByRole("menu")).toBeNull();
    const left = await on.findByRole("button", { name: /^Arrêt dans 1[45]:\d\d/ });
    expect(left.getAttribute("title")).toBe("Désactiver la minuterie");
    expect(timer.className).toContain("now-on");
    // Opened again: on the timer set, which can be turned off.
    await app.user.click(timer);
    const set = app.screen.getByRole("menuitemradio", { name: "Dans 15 minutes" });
    expect(set.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(set);
    await app.user.click(app.screen.getByRole("menuitemradio", { name: "À la fin du morceau" }));
    expect((await on.findByRole("button", { name: /^Arrêt à la fin du morceau/ })).title).toBe(
      "Désactiver la minuterie",
    );
    await app.user.click(timer);
    await app.user.click(app.screen.getByRole("menuitem", { name: "Désactiver la minuterie" }));
    await app.waitFor(() => {
      expect(on.queryByRole("button", { name: /^Arrêt/ })).toBeNull();
    });
    // The chip turns it off too; a click elsewhere closes the menu.
    await app.user.click(timer);
    await app.user.click(app.screen.getByRole("menuitemradio", { name: /^À la fin de l'album/ }));
    await app.user.click(await on.findByRole("button", { name: /^Arrêt à la fin de l'album/ }));
    await app.waitFor(() => {
      expect(on.queryByRole("button", { name: /^Arrêt/ })).toBeNull();
    });
    await app.user.click(timer);
    await app.user.click(document.body);
    expect(app.screen.queryByRole("menu")).toBeNull();
    const sleeps = calls
      .filter((c) => c.cmd === "audio_control")
      .map((c) => (c.args as { control: { action: string } }).control)
      .filter((c) => c.action === "sleep");
    expect(sleeps).toEqual([
      { action: "sleep", sleep: { kind: "minutes", minutes: 15 } },
      { action: "sleep", sleep: { kind: "track" } },
      { action: "sleep", sleep: null },
      { action: "sleep", sleep: { kind: "album" } },
      { action: "sleep", sleep: null },
    ]);
  });
});

describe("The sound's waves behind the bar (KAN-79)", () => {
  /** A canvas that counts what it is asked to draw, and frames run by hand. */
  function canvas() {
    const context = {
      clearRect: vi.fn(),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      strokeStyle: null as unknown,
      lineJoin: "",
      lineCap: "",
      globalAlpha: 1,
      lineWidth: 1,
    };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(context as never);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    /** Runs `count` frames at 60 Hz, each with those the last one asked for. */
    let time = 0;
    const run = (count: number) => {
      for (let i = 0; i < count; i++) {
        time += 1000 / 60;
        for (const frame of frames.splice(0)) frame(time);
      }
    };
    return { context, getContext, frames, run };
  }

  const scope = (calls: { cmd: string; args: InvokeArgs | undefined }[]) =>
    calls.filter((c) => c.cmd === "audio_scope").map((c) => (c.args as { on: boolean }).on);

  const bands = (level: number) => new Array<number>(BANDS).fill(level);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("asks for them while the bar shows them, and draws them until they are still", async () => {
    const { calls } = backend();
    const drawn = canvas();
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    await playerLoaded(app);
    await app.waitFor(() => {
      expect(scope(calls)).toEqual([true]);
    });
    expect(document.querySelector(".now-waves")?.getAttribute("aria-hidden")).toBe("true");

    await app.act(() => emit(SCOPE_EVENT, bands(200)));
    expect(drawn.frames).toHaveLength(1);
    // Told again before it is drawn: still one frame asked.
    await app.act(() => emit(SCOPE_EVENT, bands(220)));
    expect(drawn.frames).toHaveLength(1);
    drawn.run(3);
    expect(drawn.context.stroke).toHaveBeenCalled();
    // The sound stops: the waves settle, then nothing more is drawn.
    await app.act(() => emit(SCOPE_EVENT, bands(0)));
    drawn.run(200);
    expect(drawn.frames).toHaveLength(0);
    expect(drawn.context.clearRect).toHaveBeenCalled();

    // The window hidden (minimised): nothing measured; seen again: measured.
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await app.waitFor(() => {
      expect(scope(calls)).toEqual([true, false, true]);
    });

    // A canvas that cannot draw draws nothing, and asks no more.
    drawn.getContext.mockReturnValue(null);
    await app.act(() => emit(SCOPE_EVENT, bands(200)));
    drawn.run(1);
    expect(drawn.frames).toHaveLength(0);

    // A frame waiting as the queue is cleared: the bar goes, and the waves.
    drawn.getContext.mockReturnValue(drawn.context as never);
    await app.act(() => emit(SCOPE_EVENT, bands(200)));
    const { invoke } = await import("@tauri-apps/api/core");
    await app.act(() => invoke("audio_control", { control: { action: "clear" } }));
    await app.waitFor(() => {
      expect(scope(calls)).toEqual([true, false, true, false]);
    });
    expect(cancelAnimationFrame).toHaveBeenCalled();
    // Had it come all the same, the frame finds no canvas: nothing drawn.
    const strokes = drawn.context.stroke.mock.calls.length;
    drawn.run(1);
    expect(drawn.context.stroke).toHaveBeenCalledTimes(strokes);
  });

  it.each(["library", "deck", "modules", "classic"] as const)(
    "has them between the two times, clear of any word and button (KAN-211): %s",
    async (layout) => {
      const appearance = createMockAppearance();
      const kept = { ...DEFAULT_APPEARANCE, layout };
      appearance.handle("appearance_set", { appearance: kept });
      cacheAppearance(kept);
      backend({}, appearance);
      canvas();
      const app = await renderApp();
      await app.user.dblClick((await rows(app))[0]);
      const place = await app.waitFor(() => {
        const waves = document.querySelector(".now-waves");
        expect(waves).not.toBeNull();
        return waves?.parentElement as HTMLElement;
      });
      expect(place.className).toBe("now-reach");
      expect(place.textContent).toBe("");
      const position = app.within(place).getByRole("slider", { name: "Position dans le morceau" });
      expect(place.children).toHaveLength(2);
      // Bright up to where the track is, pale after.
      expect(place.style.getPropertyValue("--played")).toMatch(/^[\d.]+%$/);
      app.fireEvent.change(position, { target: { value: position.getAttribute("max") } });
      expect(parseFloat(place.style.getPropertyValue("--played"))).toBeGreaterThan(99);
    },
  );

  it("plays on when the player cannot measure the sound", async () => {
    backend({ audio_scope: refuse({ code: "database", message: "fermée" }) });
    canvas();
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    const on = bar(app);
    expect(on.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(document.querySelector(".now-waves")).not.toBeNull();
  });

  it.each<[string, Partial<Appearance>, boolean]>([
    ["turned off", { waves: false }, false],
    ["with fewer animations", { reduceMotion: true }, false],
    ["when Windows asks for fewer animations", {}, true],
  ])("shows none %s", async (_, change, fewer) => {
    const appearance = createMockAppearance();
    const kept = { ...DEFAULT_APPEARANCE, ...change };
    appearance.handle("appearance_set", { appearance: kept });
    cacheAppearance(kept);
    if (fewer) {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("reduced-motion"),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
    }
    const { calls } = backend({}, appearance);
    canvas();
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    await playerLoaded(app);
    expect(document.querySelector(".now-waves")).toBeNull();
    expect(scope(calls)).toEqual([]);
  });
});

describe("Playing with Kanade's own player", () => {
  it("plays, plays next, adds to the queue, or plays with Windows' player", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    const menuOn = async (row: HTMLElement) => {
      await app.user.pointer({ keys: "[MouseRight]", target: row });
      return app.within(app.screen.getByRole("menu"));
    };
    const added = () => calls.filter((c) => c.cmd === "audio_add").map((c) => c.args);
    await app.user.click((await menuOn(list[0])).getByRole("menuitem", { name: "Lire" }));
    await app.user.click((await menuOn(list[1])).getByRole("menuitem", { name: "Lire ensuite" }));
    await app.user.click(
      (await menuOn(list[2])).getByRole("menuitem", { name: "Ajouter à la file d'attente" }),
    );
    expect(added().map((a) => (a as { mode: string }).mode)).toEqual(["play", "next", "last"]);
    await menuOn(list[0]);
    await chooseIn(app, "Fichier", "Lire avec VLC");
    expect(calls.some((c) => c.cmd === "tracks_play")).toBe(true);

    // Enter: one row plays the list from it; several, only them.
    const grid = app.screen.getByRole("grid", { name: "Toute la musique" });
    await app.user.click(list[3]);
    grid.focus();
    await app.user.keyboard("{Enter}");
    expect(added()[3]).toMatchObject({ start: 3, mode: "play" });
    await app.user.keyboard("{Shift>}{ArrowDown}{/Shift}{Enter}");
    expect((added()[4] as { ids: number[] }).ids).toHaveLength(2);
    // Several have no track to start with, where a row double clicked is it
    // (KAN-123).
    expect(added()[4]).toMatchObject({ start: null, mode: "play" });
    await app.user.dblClick(list[1]);
    expect(added()[5]).toMatchObject({ start: 1, mode: "play" });
  });

  it("asks before a track only on OneDrive, and says what was left out", async () => {
    let allowed = false;
    backend({
      audio_add: (args) => {
        const { allowOnline } = args as { allowOnline: boolean };
        allowed = allowOnline;
        return allowOnline
          ? { online: 0, leftOut: [4, 5], windows: null, added: [] }
          : { online: 1, leftOut: [], windows: null, added: [] };
      },
    });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const ask = await app.screen.findByRole("alertdialog", { name: "Fichiers sur OneDrive" });
    expect(ask.textContent).toContain("1 morceau n'est que sur OneDrive");
    await app.user.click(app.within(ask).getByRole("button", { name: "Les lire" }));
    expect(allowed).toBe(true);
    expect(
      await app.screen.findByText(
        "2 morceaux laissés de côté : le lecteur intégré ne lit pas leur format (WMA, APE, WavPack…).",
        { exact: false },
      ),
    ).toBeTruthy();
  });

  it("offers the tracks left out to the program Windows opens them with (KAN-101)", async () => {
    let online = 1;
    const { calls } = backend({
      audio_add: () => ({ online: 0, leftOut: [4, 5], windows: null, added: [] }),
      tracks_play: () => ({
        launched: online === 0,
        player: "",
        online,
        playlist: false,
        onlyFirst: online === 0,
        fellBack: false,
      }),
    });
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    expect(await app.screen.findByText(/^2 morceaux laissés de côté/)).toBeTruthy();
    await app.user.click(await app.screen.findByRole("button", { name: "Lire avec VLC" }));
    // Only on OneDrive: asked first.
    expect(await app.screen.findByText(/^1 morceau n'est que sur OneDrive/)).toBeTruthy();
    expect(app.screen.queryByText(/laissés de côté/)).toBeNull();
    online = 0;
    await app.user.click(app.screen.getByRole("button", { name: "Les lire" }));
    const said = await app.screen.findByText(/seul le premier est parti/);
    // What is left leads to where another player is chosen (KAN-178).
    expect(app.within(said).getByRole("button").textContent).toBe("Réglages › Lecture");
    expect(calls.filter((c) => c.cmd === "tracks_play").map((c) => c.args)).toEqual([
      { ids: [4, 5], enqueue: false, allowOnline: false },
      { ids: [4, 5], enqueue: false, allowOnline: true },
    ]);
  });

  it("offers a track the queue passed for its format, and says what went wrong", async () => {
    let gone = true;
    const { calls } = backend({
      players_list: refuse({ code: "database", message: "fermée" }),
      tracks_play: () =>
        gone
          ? refuse({ code: "file_gone", name: "Andy.wma" })()
          : {
              launched: true,
              player: "",
              online: 0,
              playlist: false,
              onlyFirst: false,
              fellBack: false,
            },
    });
    const app = await renderApp();
    await app.user.dblClick((await rows(app))[0]);
    await app.waitFor(() => {
      expect(bar(app).getByRole("button", { name: "Pause" })).toBeTruthy();
    });
    const mock = libraries as unknown as MockLibraries;
    const passed = async (id: number, reason: "format" | "gone") => {
      const state = mock.handle("audio_state") as PlayerState;
      await app.act(() =>
        emit<PlayerState>(PLAYER_EVENTS.state, {
          ...state,
          playing: false,
          notice: { kind: "skipped", id, title: "Andy", reason },
        }),
      );
    };
    // A file gone is nothing another program plays.
    await passed(7, "gone");
    expect(await app.screen.findByText(/« Andy » passé : fichier introuvable/)).toBeTruthy();
    expect(app.screen.queryByRole("button", { name: /^Lire avec/ })).toBeNull();

    await passed(8, "format");
    const name = "Lire avec le lecteur de Windows";
    // Told in every state until the next one: said once.
    await app.user.click(await app.screen.findByRole("button", { name: "Fermer l'avis" }));
    await passed(8, "format");
    expect(app.screen.queryByRole("button", { name })).toBeNull();
    await passed(7, "gone");
    await passed(8, "format");
    await app.user.click(await app.screen.findByRole("button", { name }));
    expect(await app.screen.findByText(/Andy\.wma/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "tracks_play")?.args).toEqual({
      ids: [8],
      enqueue: false,
      allowOnline: false,
    });
    // Another track passed: offered in turn.
    gone = false;
    await passed(9, "format");
    await app.user.click(await app.screen.findByRole("button", { name }));
    expect(await app.screen.findByText(/C'est parti avec le lecteur de Windows\./)).toBeTruthy();
  });

  it("names the player chosen since in the settings, where the track would go", async () => {
    const path = String.raw`C:\Program Files\foobar2000\foobar2000.exe`;
    const foobar = { id: "foobar2000", name: "foobar2000", path, enqueue: true };
    backend({
      audio_add: () => ({ online: 0, leftOut: [4], windows: null, added: [] }),
      players_list: () => ({
        chosen: { kind: chosen, player: foobar, available: true, opensWith: null },
        detected: [foobar],
      }),
    });
    let chosen = "builtin";
    const app = await renderApp();
    const list = await rows(app);
    chosen = "program";
    await app.user.dblClick(list[0]);
    expect(await app.screen.findByText(/^1 morceau laissé de côté/)).toBeTruthy();
    expect(app.screen.getByRole("button", { name: "Lire avec foobar2000" })).toBeTruthy();
  });

  it("gives Windows' player the formats Kanade's own does not read", async () => {
    backend({
      audio_add: () => ({ online: 0, leftOut: [], windows: { launched: true }, added: [] }),
    });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    expect(
      await app.screen.findByText(
        "Le lecteur intégré ne lit pas ce format : le lecteur de Windows s'en charge.",
      ),
    ).toBeTruthy();
  });
});
