// @vitest-environment jsdom
// A mix (KAN-95) as a user meets it: « Lancer un mix » of a track, an album
// or an artist, « Continuer dans le même esprit » once the queue ended, and
// the endless queue of Réglages › Lecture.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { PlayerState } from "../lib/audio";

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
  const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { sent, state: () => mock.handle("audio_state") as PlayerState };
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

/** The rows of the music's list, once drawn. */
async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(4);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

const titleOf = (row: HTMLElement) =>
  row.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";

const bar = (app: App) => app.within(app.screen.getByRole("region", { name: "Lecteur" }));

/** « Lancer un mix » of the menu of these rows. */
async function mixOf(app: App, chosen: HTMLElement[]) {
  await app.user.click(chosen[0]);
  if (chosen.length > 1) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(chosen[chosen.length - 1]);
    await app.user.keyboard("{/Shift}");
  }
  await app.user.pointer({ keys: "[MouseRight]", target: chosen[0] });
  const menu = app.within(app.screen.getByRole("menu"));
  await app.user.click(menu.getByRole("menuitem", { name: "Lancer un mix" }));
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
});

describe("« Lancer un mix » (KAN-95)", () => {
  it("plays what is close to a track, from its menu, and says so", async () => {
    const { sent, state } = backend();
    const app = await renderApp();
    const list = await rows(app);
    const title = titleOf(list[1]);
    await mixOf(app, [list[1]]);
    await app.screen.findByRole("region", { name: "Lecteur" });
    expect(bar(app).getByText(title)).toBeTruthy();
    const [added] = sent("audio_add") as { ids: number[]; mode: string; origin: unknown }[];
    expect(added.mode).toBe("mix");
    expect(added.origin).toEqual({ kind: "mix", name: title });
    expect(added.ids.length).toBeGreaterThan(3);
    expect(state().shuffle).toBe(false);
    // Nowhere to go: said, not a button.
    const column = app.within(app.screen.getByRole("complementary", { name: "En cours" }));
    expect(column.getByText(new RegExp(`le mix de « ${title} »`))).toBeTruthy();
    expect(column.queryByRole("button", { name: /le mix de/ })).toBeNull();

    // Several tracks: named by the one the menu opened on.
    await mixOf(app, [list[0], list[1]]);
    await mixOf(app, [list[0], list[2]]);
    const names = (sent("audio_add") as { origin: { name: string } }[]).map((a) => a.origin.name);
    expect(names.slice(1)).toEqual([
      `${titleOf(list[0])} et un autre`,
      `${titleOf(list[0])} et 2 autres`,
    ]);
  });

  it("goes to another player, and says what went wrong", async () => {
    let ids: number[] = [4, 5];
    const { sent } = backend({
      players_list: () => ({
        chosen: {
          kind: "program",
          available: true,
          player: { id: "vlc", name: "VLC", path: "C:\\vlc.exe", enqueue: true },
        },
        detected: [],
      }),
      tracks_mix: () => (ids.length > 0 ? ids : []),
    });
    const app = await renderApp();
    const list = await rows(app);
    await mixOf(app, [list[0]]);
    await app.waitFor(() => {
      expect(sent("tracks_play")).toEqual([{ ids: [4, 5], enqueue: false, allowOnline: false }]);
    });
    ids = [];
    await mixOf(app, [list[0]]);
    expect(await app.screen.findByText("Aucun morceau à lire pour ce mix.")).toBeTruthy();
    expect(sent("tracks_play")).toHaveLength(1);
  });

  it("says why a mix could not be made", async () => {
    backend({ tracks_mix: refuse({ code: "database", message: "fermée" }) });
    const app = await renderApp();
    await mixOf(app, [(await rows(app))[0]]);
    expect((await app.screen.findByRole("alert")).textContent).toMatch(/fermée/);
  });

  it("starts from an album and from an artist", async () => {
    const { sent } = backend();
    const app = await renderApp();
    await rows(app);
    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    const artists = await app.screen.findByRole("listbox", { name: /^Artistes/ });
    await app.user.click(app.within(artists).getAllByRole("option")[0]);
    const artist = await app.screen.findByRole("article");
    const name = app.within(artist).getByRole("heading", { level: 2 }).textContent;
    await app.user.click(app.within(artist).getByRole("button", { name: "Lancer un mix" }));
    const albums = artist.querySelectorAll<HTMLElement>(".album-tile-button");
    await app.user.click(albums[0]);
    const album = await app.screen.findByRole("article");
    const title = app.within(album).getByRole("heading", { level: 2 }).textContent;
    await app.user.click(app.within(album).getByRole("button", { name: "Lancer un mix" }));
    await app.waitFor(() => {
      const origins = (sent("audio_add") as { origin: unknown }[]).map((a) => a.origin);
      expect(origins).toEqual([
        { kind: "mix", name },
        { kind: "mix", name: title },
      ]);
    });
  });

  it("is not offered without a player", async () => {
    const { render } = await import("@testing-library/react");
    const { MixButton } = await import("./MixButton");
    const { container } = render(<MixButton ids={[1]} name="Blue" />);
    expect(container.innerHTML).toBe("");
  });
});

describe("« Continuer dans le même esprit » (KAN-95)", () => {
  /** A row played alone, then « Suivant »: its queue ended. */
  async function ended(app: App) {
    const list = await rows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: list[0] });
    const menu = app.within(app.screen.getByRole("menu"));
    await app.user.click(menu.getByRole("menuitem", { name: "Lire" }));
    await app.screen.findByRole("region", { name: "Lecteur" });
    expect(bar(app).queryByRole("button", { name: "Continuer dans le même esprit" })).toBeNull();
    await app.user.click(bar(app).getByRole("button", { name: "Suivant" }));
    return bar(app).findByRole("button", { name: "Continuer dans le même esprit" });
  }

  it("adds tracks close to the last one, and plays them", async () => {
    const { state } = backend();
    const app = await renderApp();
    await app.user.click(await ended(app));
    await app.waitFor(() => {
      expect(bar(app).queryByRole("button", { name: "Continuer dans le même esprit" })).toBeNull();
    });
    expect(state()).toMatchObject({ playing: true, at: 1, ended: false });
    expect(state().queueLength).toBeGreaterThan(2);
  });

  it("says when there is nothing to add, or why it failed", async () => {
    let answer: Override = () => 0;
    backend({ audio_continue: (args) => answer(args) });
    const app = await renderApp();
    const button = await ended(app);
    await app.user.click(button);
    expect(await bar(app).findByText("Aucun autre morceau à ajouter.")).toBeTruthy();
    answer = refuse({ code: "database", message: "fermée" });
    await app.user.click(button);
    expect(await bar(app).findByText(/fermée/)).toBeTruthy();
    // Played again: no longer said.
    await app.user.click(bar(app).getByRole("button", { name: "Lecture" }));
    await app.waitFor(() => {
      expect(bar(app).queryByText(/fermée/)).toBeNull();
    });
  });
});

describe("Réglages › Lecture › File sans fin (KAN-95)", () => {
  it("is off until turned on, and says why it could not be", async () => {
    let refused = false;
    const { sent, state } = backend({
      audio_control: (args) =>
        refused
          ? refuse({ code: "database", message: "fermée" })()
          : libraries?.handle("audio_control", args),
    });
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("button", { name: /^Réglages/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Lecture et son" }));
    const box = await app.screen.findByRole<HTMLInputElement>("checkbox", {
      name: "Continuer avec des morceaux proches quand la file se termine",
    });
    await app.waitFor(() => {
      expect(box.disabled).toBe(false);
    });
    expect(box.checked).toBe(false);
    await app.user.click(box);
    await app.waitFor(() => {
      expect(box.checked).toBe(true);
    });
    expect(sent("audio_control")).toEqual([{ control: { action: "endless", on: true } }]);
    expect(state().endless).toBe(true);
    refused = true;
    await app.user.click(box);
    expect((await app.screen.findAllByText(/fermée/)).length).toBeGreaterThan(0);
    expect(box.checked).toBe(true);
  });
});
