// @vitest-environment jsdom
// The lyrics (KAN-37) as a user meets them: the panel opened from the
// player's bar, which follows the track playing, or from a track's menu;
// the `.lrc` or the tags; what keeps lyrics from being read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { PLAYER_EVENTS } from "../lib/audio";
import { LIBRARY_EVENTS } from "../lib/libraries";
import type { TrackLyrics } from "../lib/lyrics";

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
  return { calls };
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
/** The player's bar, once something plays. */
const barShown = async (app: App) =>
  app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
const panel = async (app: App) =>
  app.within(await app.screen.findByRole("dialog", { name: "Paroles" }));

const SYNCED =
  "[ti:So What]\n[00:10.00]First line\n[00:20.00]Second line\n[00:30.00]\n[00:40.00]Third line";
const synced: TrackLyrics = {
  lrc: { state: "text", text: SYNCED, encoding: null },
  tags: { state: "none" },
  lrcVersion: "1",
};

/** jsdom draws nothing: nothing to scroll, the calls are counted. */
const scrolled = vi.fn();

beforeEach(() => {
  scrolled.mockClear();
  Element.prototype.scrollIntoView = scrolled;
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Lyrics", () => {
  it("follow the track playing, the line sung marked, and go to a line clicked", async () => {
    const { calls } = backend({ track_lyrics: () => synced });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[1]);
    const button = await (await barShown(app)).findByRole("button", { name: "Paroles" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await app.user.click(button);
    const on = await panel(app);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(on.getByText(titleOf(list[1]))).toBeTruthy();
    const line = await on.findByRole("button", { name: "Second line" });
    // A pause in the song is a note; the tags about the file are not shown.
    expect(on.getByRole("button", { name: "♪" })).toBeTruthy();
    expect(on.queryByText(/So What/)).toBeNull();
    // Asked by the track's id, never its path.
    const asked = calls.filter((c) => c.cmd === "track_lyrics").map((c) => c.args);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((args) => typeof (args as { id?: unknown }).id === "number")).toBe(true);
    expect(asked.every((args) => Object.keys(args as object).join() === "id")).toBe(true);

    // Paused: the fake player's clock would say its own position after this one.
    await app.user.click(bar(app).getByRole("button", { name: "Pause" }));
    await bar(app).findByRole("button", { name: "Lecture" });
    await app.act(() => emit(PLAYER_EVENTS.position, 21_000));
    await app.waitFor(() => {
      expect(line.closest("li")?.getAttribute("aria-current")).toBe("true");
    });
    expect(scrolled).toHaveBeenCalledWith({ block: "center" });

    await app.user.click(on.getByRole("button", { name: "Third line" }));
    expect(
      calls.some(
        (c) =>
          c.cmd === "audio_control" &&
          JSON.stringify(c.args) === JSON.stringify({ control: { action: "seek", ms: 40_000 } }),
      ),
    ).toBe(true);

    // Scrolled by the user: left where they put it for a while.
    scrolled.mockClear();
    app.fireEvent.wheel(on.getByRole("list"));
    await app.act(() => emit(PLAYER_EVENTS.position, 11_000));
    await app.waitFor(() => {
      expect(
        on.getByRole("button", { name: "First line" }).closest("li")?.getAttribute("aria-current"),
      ).toBe("true");
    });
    expect(scrolled).not.toHaveBeenCalled();

    // The bar's button closes it.
    await app.user.click(button);
    expect(app.screen.queryByRole("dialog", { name: "Paroles" })).toBeNull();
  });

  it("open on a track of the list from its menu, then on the one playing", async () => {
    backend({ track_lyrics: () => synced });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await (await barShown(app)).findByRole("button", { name: "Paroles" });
    await app.user.pointer({ keys: "[MouseRight]", target: list[2] });
    await app.user.click(
      app.within(app.screen.getByRole("menu")).getByRole("menuitem", { name: "Paroles" }),
    );
    let on = await panel(app);
    expect(on.getByText(titleOf(list[2]))).toBeTruthy();
    // Not playing: read as text, nothing to click.
    expect(await on.findByText("Second line")).toBeTruthy();
    expect(on.queryByRole("button", { name: "Second line" })).toBeNull();
    expect(on.getByText(/elles suivent ce morceau quand il joue/)).toBeTruthy();

    await app.user.click(on.getByRole("button", { name: "Morceau en cours" }));
    on = await panel(app);
    expect(on.getByText(titleOf(list[0]))).toBeTruthy();
    expect(await on.findByRole("button", { name: "Second line" })).toBeTruthy();
    expect(on.queryByRole("button", { name: "Morceau en cours" })).toBeNull();

    // Open on a track, the bar's button goes back to the one playing.
    await app.user.pointer({ keys: "[MouseRight]", target: list[2] });
    await app.user.click(
      app.within(app.screen.getByRole("menu")).getByRole("menuitem", { name: "Paroles" }),
    );
    expect((await panel(app)).getByText(titleOf(list[2]))).toBeTruthy();
    await app.user.click(bar(app).getByRole("button", { name: "Paroles" }));
    expect((await panel(app)).getByText(titleOf(list[0]))).toBeTruthy();

    // Escape closes it, its focus in it; not another key, nor Escape elsewhere.
    const dialog = app.screen.getByRole("dialog", { name: "Paroles" });
    dialog.focus();
    await app.user.keyboard("{Shift}");
    expect(app.screen.getByRole("dialog", { name: "Paroles" })).toBe(dialog);
    app.screen.getByRole("searchbox").focus();
    app.fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(app.screen.getByRole("dialog", { name: "Paroles" })).toBe(dialog);
    dialog.focus();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog", { name: "Paroles" })).toBeNull();
  });

  it("drop an answer that comes once the panel is closed", async () => {
    const waiting: { resolve: (l: TrackLyrics) => void; reject: (e: unknown) => void }[] = [];
    backend({
      track_lyrics: () =>
        new Promise((resolve, reject) => {
          waiting.push({ resolve, reject });
        }),
    });
    const app = await renderApp();
    const list = await rows(app);
    const open = async (row: HTMLElement) => {
      await app.user.pointer({ keys: "[MouseRight]", target: row });
      await app.user.click(
        app.within(app.screen.getByRole("menu")).getByRole("menuitem", { name: "Paroles" }),
      );
      return panel(app);
    };
    const close = async () => {
      await app.user.click(app.screen.getByRole("button", { name: "Fermer" }));
    };
    await open(list[1]);
    await close();
    await app.act(async () => {
      waiting[0].resolve(synced);
      await Promise.resolve();
    });
    await open(list[2]);
    await close();
    await app.act(async () => {
      waiting[1].reject({ code: "track_not_found" });
      await Promise.resolve();
    });
    // Open again: its own answer is shown, and no error from before.
    const on = await open(list[1]);
    await app.act(async () => {
      waiting[2].resolve(synced);
      await Promise.resolve();
    });
    expect(await on.findByText("Second line")).toBeTruthy();
    expect(on.queryByRole("alert")).toBeNull();
  });

  it("read the .lrc or the tags, and say what keeps them from being read", async () => {
    let answer: TrackLyrics = {
      lrc: { state: "text", text: "[00:01.00]夜の街", encoding: "Shift_JIS" },
      tags: { state: "text", text: "Tag verse\n\nTag chorus", encoding: null },
      lrcVersion: "1",
    };
    const { calls } = backend({ track_lyrics: () => answer });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: list[1] });
    await app.user.click(
      app.within(app.screen.getByRole("menu")).getByRole("menuitem", { name: "Paroles" }),
    );
    const on = await panel(app);
    expect(await on.findByText("夜の街")).toBeTruthy();
    expect(on.getByText("Lu en Shift-JIS (japonais).")).toBeTruthy();
    await app.user.click(on.getByRole("radio", { name: "Tags du fichier" }));
    expect(on.getByText("Tag chorus")).toBeTruthy();
    expect(on.queryByText("夜の街")).toBeNull();
    expect(on.queryByText(/Lu en/)).toBeNull();

    // A library changed: read again.
    answer = {
      lrc: { state: "tooLarge", bytes: 5 * 1024 * 1024 },
      tags: { state: "onlineOnly" },
      lrcVersion: null,
    };
    const asked = calls.filter((c) => c.cmd === "track_lyrics").length;
    await app.act(() =>
      emit(LIBRARY_EVENTS.updated, { library: 1, update: { added: 0, updated: 1, removed: 0 } }),
    );
    expect(
      await on.findByText("Le fichier .lrc est trop gros (5 Mo) : il n'est pas lu."),
    ).toBeTruthy();
    expect(calls.filter((c) => c.cmd === "track_lyrics").length).toBeGreaterThan(asked);
    expect(on.getByText(/ses tags ne sont pas lus/)).toBeTruthy();
    expect(on.getByText(/Pas de paroles pour ce morceau/)).toBeTruthy();
    expect(on.queryByRole("radio")).toBeNull();
  });

  it("say when they cannot be asked for, and when nothing plays", async () => {
    backend({ track_lyrics: refuse({ code: "track_not_found" }) });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await app.user.click(await (await barShown(app)).findByRole("button", { name: "Paroles" }));
    const on = await panel(app);
    expect(await on.findByRole("alert")).toBeTruthy();
    // The queue emptied: the panel stays, with nothing to show.
    await app.user.click(bar(app).getByRole("button", { name: "File d'attente" }));
    await app.user.click(app.screen.getByRole("button", { name: "Vider" }));
    expect(await on.findByText("Rien en cours de lecture.")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog", { name: "Paroles" })).toBeNull();
  });
});
