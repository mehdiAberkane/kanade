// @vitest-environment jsdom
// The Modules layout (KAN-157) as a user meets it: the player, the
// equalizer, the queue and the library as blocks moved with the mouse or the
// arrows, folded, hidden, and put back from « Modules ».
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE, type Appearance } from "../lib/appearance";
import type { PlayerState } from "../lib/audio";
import { FLAT_EQUALIZER } from "../lib/equalizer";
import { FIRST_MODULES, type ModuleId, type Modules } from "../lib/modules";

let libraries: MockLibraries | undefined;
/** Changes the window's width, 1,400 pixels at first. */
let resize: ReturnType<typeof windowOf>;

beforeEach(() => {
  resize = windowOf(1400);
});

type Override = (args: InvokeArgs | undefined) => unknown;

/** The fake Rust side, the window in blocks. */
function backend(
  modules: Partial<Modules> = {},
  overrides: Partial<Record<string, Override>> = {},
  textSize = 100,
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  let appearance: Appearance = {
    ...DEFAULT_APPEARANCE,
    layout: "modules",
    modules: { ...FIRST_MODULES, ...modules },
    textSize,
  };
  cacheAppearance(appearance);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      if (cmd === "appearance_get") return appearance;
      if (cmd === "appearance_set") {
        ({ appearance } = args as { appearance: Appearance });
        return appearance;
      }
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls, kept: () => appearance.modules };
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  const view = rtl.render(<App />);
  return { ...rtl, view, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

const button = (app: App, name: string | RegExp) => app.screen.getByRole("button", { name });
const heading = (app: App) => app.screen.getByRole("heading", { level: 1 }).textContent;
const block = (name: string) => {
  const found = document.querySelector<HTMLElement>(`.module[data-module="${name}"]`);
  if (!found) throw new Error(`No block ${name}`);
  return found;
};

/** The columns shown, as a screen reader meets them: « player,queue | library ». */
const shown = () =>
  [...document.querySelectorAll<HTMLElement>(".modules-column:not([hidden])")]
    .map((column) =>
      [...column.querySelectorAll<HTMLElement>(".module:not([hidden])")]
        .map((module) => module.dataset.module)
        .join(","),
    )
    .join(" | ");

/** Once the player's block shows a track playing. */
const playing = async (app: App) => {
  const player = app.within(app.screen.getByRole("region", { name: "Lecteur" }));
  await player.findByRole("button", { name: "Pause" });
};

/** The rows of the music's list, once drawn. */
async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

/** A window this wide for the media queries, jsdom's own being 1,024 pixels; then another. */
function windowOf(first: number) {
  let width = first;
  const real = window.matchMedia.bind(window);
  const told = new Set<() => void>();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = real(query);
    const limit = /^\(width < (\d+)px\)$/.exec(query)?.[1];
    if (limit === undefined) return list;
    const matches = () => width < Number(limit);
    Object.defineProperty(list, "matches", { get: matches });
    list.addEventListener = ((_: string, listener: (event: MediaQueryListEvent) => void) => {
      told.add(() => {
        listener({ matches: matches() } as MediaQueryListEvent);
      });
    }) as typeof list.addEventListener;
    return list;
  });
  return (app: App, next: number) => {
    width = next;
    app.act(() => {
      for (const tell of told) tell();
    });
  };
}

/**
 * jsdom lays nothing out: columns 300 pixels wide and 8 apart, from the
 * corner of the frame at 100, 50; blocks 200 high.
 */
function laidOut() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const placeIn = (parent: Element | null | undefined, element: Element) =>
      [...(parent?.children ?? [])].filter((e) => !(e as HTMLElement).hidden).indexOf(element);
    if (this.matches(".modules")) return new DOMRect(100, 50, 924, 650);
    const column = this.closest(".modules-column");
    if (!column || !this.matches(".modules-column, .module")) return new DOMRect(0, 0, 0, 0);
    const left = 100 + placeIn(column.parentElement, column) * 308;
    if (this === column) return new DOMRect(left, 50, 300, 650);
    return new DOMRect(left, 50 + placeIn(column, this) * 208, 300, 200);
  });
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute("data-layout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the blocks", () => {
  it("are the player, the equalizer and the queue, beside the library", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    expect(document.documentElement.dataset.layout).toBe("modules");
    expect(shown()).toBe("player,equalizer,queue | library");
    const region = (name: string) => app.within(app.screen.getByRole("region", { name }));
    // Nothing plays yet: each says so, or what to do.
    expect(region("Lecteur").getByText("Rien en cours")).toBeTruthy();
    expect(region("Lecteur").getByText(/^Double-clique sur un morceau/)).toBeTruthy();
    expect(region("File d'attente").getByText("La file d'attente est vide.")).toBeTruthy();
    // The pages as tabs, over the page, in the library's block.
    const library = region("Bibliothèque");
    expect(library.getByRole("navigation", { name: "Pages" })).toBeTruthy();
    expect(library.getByRole("main")).toBeTruthy();
    // The lists behind their button, no brand, no « Accueil », no other column.
    expect(button(app, /^Toute la musique : choisir/)).toBeTruthy();
    expect(app.screen.queryByRole("button", { name: /^Accueil/ })).toBeNull();
    expect(app.screen.queryByRole("complementary")).toBeNull();

    await app.user.dblClick(list[1]);
    const player = region("Lecteur");
    for (const name of [
      "Lecture aléatoire",
      "Précédent",
      "Suivant",
      /^Répéter/,
      "Couper le son",
      "Mini-lecteur",
    ])
      expect(await player.findByRole("button", { name })).toBeTruthy();
    // Files dropped on it play at once, as on the bar.
    expect(block("player").dataset.drop).toBe("play");
    // Small: the bar's cover. The queue has its own block, no button for it.
    expect(block("player").querySelector(".now-column-cover")).toBeNull();
    expect(app.screen.queryByRole("button", { name: "File d'attente" })).toBeNull();
    const queue = region("File d'attente");
    const items = await queue.findAllByRole("listitem");
    expect(block("queue").querySelector(".nav-count")?.textContent).toBe(String(items.length));
    expect(queue.queryByRole("button", { name: "Fermer" })).toBeNull();
    // It takes nothing from the page: neither the focus nor Escape.
    expect(block("queue").contains(document.activeElement)).toBe(false);
    await app.user.click(queue.getByRole("button", { name: "Vider la file d'attente" }));
    expect(await queue.findByText("La file d'attente est vide.")).toBeTruthy();
    expect(block("queue").querySelector(".nav-count")).toBeNull();
  });

  it("give the player a large cover with no list under it", async () => {
    backend({ folded: ["equalizer"], hidden: ["queue"] });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await app.waitFor(() => {
      expect(block("player").querySelector(".now-column-cover")).toBeTruthy();
    });
    expect(block("player").querySelector(".now-block.now-deck")).toBeTruthy();
  });

  it("shape the sound from the window", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await rows(app);
    const equalizer = app.within(app.screen.getByRole("region", { name: "Égaliseur" }));
    await app.user.click(await equalizer.findByRole("checkbox", { name: "Activer l'égaliseur" }));
    await app.user.selectOptions(equalizer.getByRole("combobox", { name: "Préréglage" }), "rock");
    await app.waitFor(() => {
      const sent = calls.filter((c) => c.cmd === "audio_control").map((c) => c.args);
      expect(sent).toContainEqual({
        control: {
          action: "equalizer",
          equalizer: expect.objectContaining({ preset: "rock" }) as unknown,
        },
      });
    });
    // Short figures to be seen, whole ones to be heard.
    const seen = [...block("equalizer").querySelectorAll(".eq-hz")].map((e) => e.textContent);
    expect(seen).toEqual(["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"]);
    const gains = [...block("equalizer").querySelectorAll(".eq-gain")].map((e) => e.textContent);
    expect(gains.every((gain) => /^(0|[+−][\d,]+)$/.test(gain))).toBe(true);
    expect(equalizer.getByRole("slider", { name: "31 Hz" }).getAttribute("aria-valuetext")).toMatch(
      / dB$/,
    );
  });

  it("follow the track playing in the queue", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => i + 1);
    const track = (id: number) => ({
      id,
      title: `Piste ${String(id)}`,
      artist: null,
      album: null,
      durationMs: 1000,
      hasCover: false,
      skip: null,
    });
    const state = (at: number): PlayerState => ({
      current: track(ids[at]),
      playing: true,
      positionMs: 0,
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
      queueLength: ids.length,
      queueVersion: 1,
      at,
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
    backend(
      {},
      {
        audio_state: () => state(30),
        audio_queue: (args) => {
          const { from, count } = args as { from: number; count: number };
          return ids.slice(from, from + count).map(track);
        },
      },
    );
    // Each row 50 high; where the list has scrolled counts too.
    const at = (row: Element) =>
      [...(row.parentElement?.children ?? [])].indexOf(row) * 50 -
      (row.parentElement?.scrollTop ?? 0);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, this.matches(".queue-list > li") ? at(this) : 0, 300, 50);
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(50);
    const app = await renderApp();
    await rows(app);
    const list = () => document.querySelector(".queue-block .queue-list") as HTMLElement;
    const { emit } = await import("@tauri-apps/api/event");
    const { PLAYER_EVENTS } = await import("../lib/audio");
    // The one playing comes under the one before it.
    await app.waitFor(() => {
      const row = list().querySelector('[aria-current="true"]') as HTMLElement;
      expect(row.textContent).toContain("Piste 31");
      expect(at(row)).toBe(50);
    });
    // Looked through, it stays where it was left…
    list().scrollTop = 0;
    await app.act(() => emit(PLAYER_EVENTS.state, { ...state(30), playing: false }));
    expect(list().scrollTop).toBe(0);
    // …until another track plays.
    await app.act(() => emit(PLAYER_EVENTS.state, state(31)));
    await app.waitFor(() => {
      const row = list().querySelector('[aria-current="true"]') as HTMLElement;
      expect(row.textContent).toContain("Piste 32");
      expect(at(row)).toBe(50);
    });
  });

  it("say where the player's settings are with another one chosen", async () => {
    backend(
      {},
      {
        players_list: () => ({ detected: [], chosen: { kind: "default", opensWith: null } }),
      },
    );
    const app = await renderApp();
    await rows(app);
    expect(await app.screen.findByText(/^Un autre lecteur est choisi/)).toBeTruthy();
    expect(shown()).toBe("player,equalizer,queue | library");
  });

  it("say nothing while the player does not answer", async () => {
    backend({}, { audio_state: () => new Promise(() => undefined) });
    const app = await renderApp();
    await rows(app);
    expect(block("player").querySelector(".module-body")?.textContent).toBe("");
    expect(block("queue").querySelector(".module-body")?.textContent).toBe("");
  });

  it("open the sleep timer's choices over them, where there is room", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const timer = await app.screen.findByRole("button", { name: "Minuterie de mise en veille" });
    vi.spyOn(timer, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 180, 28, 28));
    timer.focus();
    await app.user.keyboard("{Enter}");
    const menu = app.screen.getByRole("menu", { name: "Arrêter la lecture" });
    // Out of the block, which would cut it.
    expect(menu.parentElement).toBe(document.body);
    expect([menu.style.left, menu.style.top]).toEqual(["200px", "208px"]);
    expect(menu.contains(document.activeElement)).toBe(true);
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(timer);
    await app.user.click(timer);
    await app.user.click(app.screen.getByRole("menuitemradio", { name: "À la fin de l'album" }));
    expect(calls.filter((c) => c.cmd === "audio_control").map((c) => c.args)).toContainEqual({
      control: { action: "sleep", sleep: { kind: "album" } },
    });
  });
});

describe("moved with the keyboard", () => {
  it("go where the arrows send them, the focus kept, and stay there", async () => {
    const { calls, kept } = backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await playing(app);
    const page = app.screen.getByRole("main");
    const said = () => document.querySelector(".modules > [role=status]")?.textContent;
    button(app, "Déplacer la file d'attente").focus();
    const steps = async (keys: string) => {
      await app.user.keyboard(keys);
      expect(document.activeElement).toBe(button(app, "Déplacer la file d'attente"));
      return shown();
    };
    expect(await steps("{ArrowUp}")).toBe("player,queue,equalizer | library");
    expect(said()).toBe("File d'attente : colonne 1 sur 2, bloc 2 sur 3.");
    expect(await steps("{ArrowRight}")).toBe("player,equalizer | queue | library");
    expect(await steps("{ArrowRight}")).toBe("player,equalizer | queue,library");
    expect(await steps("{ArrowDown}")).toBe("player,equalizer | library,queue");
    expect(said()).toBe("File d'attente : colonne 2 sur 2, bloc 2 sur 2.");
    expect(await steps("{ArrowRight}{ArrowRight}{ArrowRight}")).toBe(
      "player,equalizer | library | queue",
    );
    // With another key, they are not the block's.
    expect(await steps("{Shift>}{ArrowLeft}{/Shift}{Control>}{ArrowLeft}{/Control}a")).toBe(
      "player,equalizer | library | queue",
    );
    // The page is the same one all along: its scroll and what is chosen in it.
    expect(app.screen.getByRole("main")).toBe(page);
    // The arrows moved the block only, not the track nor the volume (KAN-75).
    const controls = calls
      .filter((c) => c.cmd === "audio_control")
      .map((c) => (c.args as { control: { action: string } }).control.action);
    expect(controls.filter((a) => ["seek", "seekBy", "volume"].includes(a))).toEqual([]);
    await app.waitFor(() => {
      expect(kept().columns).toEqual([["player", "equalizer"], ["library"], ["queue"]]);
    });

    // The library moves too, the same page in it.
    button(app, "Déplacer la bibliothèque").focus();
    await app.user.keyboard("{ArrowLeft}");
    expect(shown()).toBe("library,player,equalizer | queue");
    expect(app.screen.getByRole("main")).toBe(page);
    await app.user.keyboard("{ArrowDown}");
    expect(shown()).toBe("player,library,equalizer | queue");
    expect(app.screen.getByRole("main")).toBe(page);
    await app.waitFor(() => {
      expect(kept().columns).toEqual([["player", "library", "equalizer"], ["queue"]]);
    });

    // A restart: as they were left.
    app.view.unmount();
    const again = await renderApp();
    await rows(again);
    expect(shown()).toBe("player,library,equalizer | queue");
  });
});

describe("dragged by their title", () => {
  const title = (name: ModuleId) => block(name).querySelector(".module-title") as HTMLElement;
  const line = () => {
    const style = document.querySelector<HTMLElement>(".modules-line")?.style;
    return style && [style.left, style.top, style.width, style.height].map(parseFloat);
  };

  it("go where the line shows, the rest still until the drop", async () => {
    const { kept } = backend();
    const app = await renderApp();
    await rows(app);
    laidOut();
    const { fireEvent } = app;
    const page = app.screen.getByRole("main");
    const frame = document.querySelector(".modules") as HTMLElement;

    // Under 4 pixels, a click that shakes.
    fireEvent.pointerDown(title("queue"), { button: 0, clientX: 250, clientY: 475 });
    fireEvent.pointerMove(window, { clientX: 251, clientY: 473 });
    expect(frame.className).toBe("modules");
    // Over the player's lower half: between it and the equalizer.
    fireEvent.pointerMove(window, { clientX: 250, clientY: 200 });
    expect(frame.className).toBe("modules dragging");
    expect(block("queue").dataset.dragged).toBe("");
    expect(shown()).toBe("player,equalizer,queue | library");
    expect(line()).toEqual([0, 202, 300, 4]);
    // The same place: the line stays.
    fireEvent.pointerMove(window, { clientX: 255, clientY: 210 });
    expect(line()).toEqual([0, 202, 300, 4]);
    // Between the two columns.
    fireEvent.pointerMove(window, { clientX: 404, clientY: 300 });
    expect(line()).toEqual([302, 0, 4, 650]);
    // At the right edge of the last one.
    fireEvent.pointerMove(window, { clientX: 700, clientY: 300 });
    expect(line()).toEqual([610, 0, 4, 650]);
    // Under the library.
    fireEvent.pointerMove(window, { clientX: 560, clientY: 640 });
    expect(line()).toEqual([308, 202, 300, 4]);
    // Back where it was: no line, a drop there moves nothing.
    fireEvent.pointerMove(window, { clientX: 250, clientY: 480 });
    expect(line()).toBeUndefined();
    fireEvent.pointerMove(window, { clientX: 404, clientY: 300 });
    fireEvent.pointerUp(window);
    expect(frame.className).toBe("modules");
    expect(line()).toBeUndefined();
    expect(shown()).toBe("player,equalizer | queue | library");
    expect(app.screen.getByRole("main")).toBe(page);
    await app.waitFor(() => {
      expect(kept().columns).toEqual([["player", "equalizer"], ["queue"], ["library"]]);
    });

    // Dropped where it is, or let go without moving: nothing.
    fireEvent.pointerDown(title("queue"), { button: 0, clientX: 500, clientY: 60 });
    fireEvent.pointerUp(window);
    fireEvent.pointerDown(title("player"), { button: 0, clientX: 250, clientY: 60 });
    fireEvent.pointerMove(window, { clientX: 250, clientY: 75 });
    fireEvent.pointerUp(window);
    expect(shown()).toBe("player,equalizer | queue | library");
  });

  it("stay where they were on Escape, on a drag cut short, and on their buttons", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    laidOut();
    const { fireEvent } = app;
    const drag = (from: Element, init: object = {}) => {
      fireEvent.pointerDown(from, { button: 0, clientX: 250, clientY: 60, ...init });
      fireEvent.pointerMove(window, { clientX: 404, clientY: 300 });
    };
    // By its handle too, near the edge of the window.
    drag(button(app, "Déplacer le lecteur"));
    expect(line()).toBeDefined();
    await app.user.keyboard("a");
    expect(line()).toBeDefined();
    // Escape does not go back a page too.
    const back = vi.fn();
    document.addEventListener("keydown", back);
    await app.user.keyboard("{Escape}");
    document.removeEventListener("keydown", back);
    expect(back).not.toHaveBeenCalled();
    expect(line()).toBeUndefined();
    fireEvent.pointerUp(window);
    // Windows takes the pointer away.
    drag(title("player"));
    fireEvent.pointerCancel(window);
    fireEvent.pointerUp(window);
    // Another button of the mouse, and the buttons of the title.
    drag(title("player"), { button: 2 });
    expect(line()).toBeUndefined();
    drag(button(app, "Replier le lecteur"));
    expect(line()).toBeUndefined();
    fireEvent.pointerUp(window);
    expect(shown()).toBe("player,equalizer,queue | library");

    // The window drawn otherwise under it: nothing moves after.
    drag(title("player"));
    app.view.unmount();
    fireEvent.pointerMove(window, { clientX: 700, clientY: 300 });
    fireEvent.pointerUp(window);
  });
});

describe("folded, hidden and put back", () => {
  const menu = async (app: App) => {
    await app.user.click(button(app, "Modules"));
    return app.within(app.screen.getByRole("dialog", { name: "Blocs affichés" }));
  };

  it("leave their title, or their room, to the others", async () => {
    const { kept } = backend();
    const app = await renderApp();
    await rows(app);
    await app.user.click(button(app, "Replier l'égaliseur"));
    expect(block("equalizer").querySelector(".module-body")).toBeNull();
    expect(button(app, "Déplacer l'égaliseur")).toBeTruthy();
    // The library keeps its page, only out of sight.
    const page = app.screen.getByRole("main");
    await app.user.click(button(app, "Replier la bibliothèque"));
    expect(app.screen.queryByRole("main")).toBeNull();
    expect(page.isConnected).toBe(true);
    expect(block("library").parentElement?.dataset.width).toBe("folded");
    await app.user.click(button(app, "Déplier la bibliothèque"));
    expect(app.screen.getByRole("main")).toBe(page);
    await app.user.click(button(app, "Déplier l'égaliseur"));
    expect(app.screen.getByRole("checkbox", { name: "Activer l'égaliseur" })).toBeTruthy();

    // Hidden: the focus goes to where it is put back.
    await app.user.click(button(app, "Cacher la file d'attente"));
    expect(shown()).toBe("player,equalizer | library");
    expect(document.activeElement).toBe(button(app, "Modules"));
    await app.user.click(button(app, "Cacher la bibliothèque"));
    expect(shown()).toBe("player,equalizer");
    await app.waitFor(() => {
      expect(kept()).toEqual({ ...FIRST_MODULES, hidden: ["queue", "library"] });
    });

    const all = await menu(app);
    const shownThere = () =>
      all.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked);
    expect(shownThere()).toEqual([true, true, false, false]);
    await app.user.click(all.getByRole("checkbox", { name: "Bibliothèque" }));
    expect(shown()).toBe("player,equalizer | library");
    expect(app.screen.getByRole("main")).toBe(page);
    await app.user.click(all.getByRole("checkbox", { name: "Lecteur" }));
    expect(shown()).toBe("equalizer | library");
  });

  it("say what to do once all are hidden, and go back to the first day's places", async () => {
    const { kept } = backend({
      columns: [["library"], ["queue", "player", "equalizer"]],
      hidden: ["player", "equalizer", "queue", "library"],
    });
    const app = await renderApp();
    expect(
      await app.screen.findByText(
        "Tous les blocs sont cachés. Le menu « Modules », en haut, les remet.",
      ),
    ).toBeTruthy();
    const all = await menu(app);
    const first = all.getByRole("button", { name: "Remettre la disposition d'origine" });
    await app.user.click(first);
    expect(app.screen.queryByRole("dialog", { name: "Blocs affichés" })).toBeNull();
    expect(shown()).toBe("player,equalizer,queue | library");
    await app.waitFor(() => {
      expect(kept()).toEqual(FIRST_MODULES);
    });
    // Nothing left to give back.
    const again = await menu(app);
    expect(again.getByRole("button", { name: "Remettre la disposition d'origine" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("open the library again for what leads to it", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await playing(app);
    await app.user.click(button(app, "Santé"));
    const away = async (how: "Replier" | "Cacher") => {
      await app.user.click(button(app, `${how} la bibliothèque`));
      expect(app.screen.queryByRole("main")).toBeNull();
    };
    // The history.
    await away("Cacher");
    await app.user.click(button(app, "Page précédente"));
    expect(heading(app)).toBe("Toute la musique");
    await away("Replier");
    await app.user.click(button(app, "Page suivante"));
    expect(heading(app)).toBe("Santé");
    // The album of the track playing.
    await away("Replier");
    const title = block("player").querySelector(".now-title") as HTMLElement;
    await app.user.click(title);
    expect(app.screen.getByRole("main")).toBeTruthy();
    // The search: its keys, and its field.
    await away("Cacher");
    await app.user.keyboard("{Control>}f{/Control}");
    const field = await app.screen.findByRole("searchbox");
    await app.waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
    expect(app.screen.getByRole("main")).toBeTruthy();
    field.blur();
    await away("Replier");
    await app.user.click(field);
    expect(app.screen.getByRole("main")).toBeTruthy();
    field.blur();
    // « / », then the first letters (KAN-115): the field has them at once.
    await app.user.click(app.screen.getByRole("tab", { name: "Morceaux" }));
    await rows(app);
    await away("Replier");
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("/");
    expect(document.activeElement?.closest(".jump-to")).toBeTruthy();
    expect(app.screen.getByRole("main")).toBeTruthy();
  });
});

describe("in a narrow window", () => {
  it.each([
    [100, 1100, 700],
    [130, 1430, 910],
  ])("stack in fewer columns, without losing theirs, the text at %i %", async (size, two, one) => {
    const { kept } = backend(
      { columns: [["player"], ["library"], ["equalizer", "queue"]] },
      {},
      size,
    );
    const app = await renderApp();
    await rows(app);
    resize(app, two);
    const page = app.screen.getByRole("main");
    expect(shown()).toBe("player | library | equalizer,queue");
    resize(app, two - 1);
    expect(shown()).toBe("player,equalizer,queue | library");
    resize(app, one);
    expect(shown()).toBe("player,equalizer,queue | library");
    resize(app, one - 1);
    expect(shown()).toBe("player,equalizer,queue,library");
    // The queue and the library share the height.
    expect([block("queue").dataset.grows, block("library").dataset.grows]).toEqual(["", ""]);
    // Folded there, it is folded in its own place.
    await app.user.click(button(app, "Replier l'égaliseur"));
    resize(app, two);
    expect(shown()).toBe("player | library | equalizer,queue");
    expect(app.screen.getByRole("main")).toBe(page);
    await app.waitFor(() => {
      expect(kept()).toEqual({
        columns: [["player"], ["library"], ["equalizer", "queue"]],
        folded: ["equalizer"],
        hidden: [],
      });
    });
  });
});
