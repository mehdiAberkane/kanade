// @vitest-environment jsdom
// Tracks dragged from a list onto a playlist of the left column, or onto the
// queue (KAN-184), as a user does it: the app with the fake Rust side.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openTab } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: unknown }[] = [];
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      return override ? override(args) : handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { mock, asked };
}

/** What is under the pointer: jsdom has no layout. */
let under: Element | null = null;

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  document.elementFromPoint = () => under;
  rtl.render(<App />);
  const app = { ...rtl, user: userEvent.setup() };
  await app.screen.findByRole("button", { name: /^Voiture/ });
  return app;
}

type App = Awaited<ReturnType<typeof renderApp>>;

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  under = null;
  Reflect.deleteProperty(document, "elementFromPoint");
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

const rows = (app: App) =>
  [...app.screen.getByRole("grid").querySelectorAll("[data-index]")] as HTMLElement[];
const idOf = (row: HTMLElement) => Number(row.id.replace("track-", ""));
const list = (app: App, name: RegExp) => app.screen.getByRole("button", { name });
const label = () => document.querySelector(".carried")?.textContent;

/** Presses `row`, and moves over `to`. */
function drag(app: App, row: HTMLElement, to: Element | null, at = { clientX: 90, clientY: 90 }) {
  app.fireEvent.pointerDown(row, { button: 0, clientX: 400, clientY: 300 });
  under = to;
  app.fireEvent.pointerMove(window, at);
}

const drop = (app: App) => app.fireEvent.pointerUp(window, { clientX: 90, clientY: 90 });

/** Chooses the first rows, `n` of them, and gives their ids. */
async function choose(app: App, n: number) {
  await app.user.click(rows(app)[0]);
  if (n > 1) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(rows(app)[n - 1]);
    await app.user.keyboard("{/Shift}");
  }
  return rows(app).slice(0, n).map(idOf);
}

/** A track of the list plays, one on the disk: the player is there. */
async function playing(app: App, mock: MockLibraries) {
  const ids = rows(app).slice(2, 4).map(idOf);
  mock.handle("audio_add", { ids, mode: "play", allowOnline: true });
  return app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
}

const said = (app: App, text: string) => app.screen.findByText(text);

describe("tracks dragged from a list", () => {
  it("join the playlist they are dropped on, and leave it again", async () => {
    const { asked } = backend();
    const app = await renderApp();
    const ids = await choose(app, 3);
    const found = list(app, /^Découvertes/);
    found.getBoundingClientRect = () => new DOMRect(10, 20, 200, 40);

    // Hardly moved: still a click.
    app.fireEvent.pointerDown(rows(app)[1], { button: 0, clientX: 400, clientY: 300 });
    app.fireEvent.pointerMove(window, { clientX: 402, clientY: 301 });
    expect(label()).toBeUndefined();
    app.fireEvent.pointerUp(window);

    // Over nothing that takes them: how many.
    drag(app, rows(app)[1], app.screen.getByRole("main"));
    expect(label()).toBe("3 morceaux");
    expect(document.querySelector(".drop-target")).toBeNull();
    under = found.firstElementChild;
    app.fireEvent.pointerMove(window, { clientX: 1000, clientY: 700 });
    expect(label()).toBe("Ajouter 3 morceaux à « Découvertes »");
    const around = document.querySelector<HTMLElement>(".drop-target") as HTMLElement;
    expect([around.style.left, around.style.top, around.style.width]).toEqual([
      "10px",
      "20px",
      "200px",
    ]);
    drop(app);
    // The click that the drop makes chooses nothing else.
    app.fireEvent.click(rows(app)[5]);
    expect(label()).toBeUndefined();
    expect(app.screen.getAllByRole("row", { selected: true })).toHaveLength(3);
    expect(asked("playlists_edit")).toEqual([{ edit: { kind: "add", id: 4, tracks: ids } }]);
    await said(app, "3 morceaux ajoutés à « Découvertes ».");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await said(app, "3 morceaux retirés de « Découvertes ».");
  });

  it("go alone when the row is not chosen, from an album too", async () => {
    const { asked } = backend();
    const app = await renderApp();
    await choose(app, 2);
    const other = rows(app)[4];
    drag(app, other, list(app, /^Voiture/));
    expect(label()).toBe("Ajouter 1 morceau à « Voiture »");
    drop(app);
    expect(asked("playlists_edit")).toEqual([
      { edit: { kind: "add", id: 3, tracks: [idOf(other)] } },
    ]);

    await openTab(app, "Albums");
    const albums = app.within(await app.screen.findByRole("listbox", { name: /^Albums/ }));
    await app.user.click(albums.getAllByRole("option")[0]);
    await app.screen.findByRole("grid", { name: /^Pistes de/ });
    drag(app, rows(app)[0], list(app, /^Voiture/));
    drop(app);
    await app.waitFor(() => {
      expect(asked("playlists_edit")).toHaveLength(2);
    });
  });

  it("stay where they are: let go elsewhere, over a playlist by rule, or given up", async () => {
    const { asked } = backend();
    const app = await renderApp();
    const row = rows(app)[0];
    drag(app, row, null);
    drop(app);
    // One by rule fills itself.
    const byRule = [...document.querySelectorAll(".playlist-tree button")].filter(
      (b) => !(b as HTMLElement).dataset.takes,
    );
    expect(byRule.length).toBeGreaterThan(0);
    drag(app, row, byRule[byRule.length - 1]);
    expect(label()).toBe("1 morceau");
    drop(app);
    drag(app, row, list(app, /^Voiture/));
    await app.user.keyboard("{Escape}");
    expect(label()).toBeUndefined();
    drop(app);
    // Ctrl and Maj choose, a heart is pressed, the head has no track.
    for (const held of [{ ctrlKey: true }, { shiftKey: true }, { metaKey: true }]) {
      app.fireEvent.pointerDown(row, { button: 0, ...held });
      app.fireEvent.pointerMove(window, { clientX: 90, clientY: 90 });
      expect(label()).toBeUndefined();
    }
    drag(app, row.querySelector("button") as HTMLElement, list(app, /^Voiture/));
    expect(label()).toBeUndefined();
    expect(asked("playlists_edit")).toEqual([]);
  });

  it("keep the browser from dragging a cover by itself", async () => {
    backend();
    const app = await renderApp();
    const start = () => {
      const event = new Event("dragstart", { bubbles: true, cancelable: true });
      rows(app)[0].dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(start()).toBe(false);
    drag(app, rows(app)[0], null);
    expect(start()).toBe(true);
    drop(app);
    expect(start()).toBe(false);
  });

  it("bring the playlists further down the column", async () => {
    backend();
    const app = await renderApp();
    const column = app.screen.getByRole("region", { name: "Médiathèque" });
    column.getBoundingClientRect = () => new DOMRect(0, 0, 250, 400);
    drag(app, rows(app)[0], list(app, /^Voiture/), { clientX: 90, clientY: 390 });
    expect(column.scrollTop).toBeGreaterThan(0);
    drop(app);
  });

  it("say why the playlist did not take them", async () => {
    backend({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      playlists_edit: () => Promise.reject({ code: "database", message: "locked" }),
    });
    const app = await renderApp();
    drag(app, rows(app)[0], list(app, /^Voiture/));
    drop(app);
    expect((await app.screen.findByRole("alert")).textContent).toContain("locked");
  });

  it("go to the end of the queue, and leave it again (KAN-215)", async () => {
    const { mock, asked } = backend();
    const app = await renderApp();
    const player = await playing(app, mock);
    const button = player.getByRole("button", { name: "File d'attente" });
    const queued = () => mock.handle("audio_queue_ids", undefined) as number[];
    const before = queued();
    const ids = await choose(app, 2);
    drag(app, rows(app)[1], button);
    expect(label()).toBe("Ajouter 2 morceaux à la file d'attente");
    drop(app);
    await said(app, "2 morceaux ajoutés à la file d'attente.");
    expect(queued()).toEqual([...before, ...ids]);
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await said(app, "2 morceaux retirés de la file d'attente.");
    expect(queued()).toEqual(before);
    await app.user.click(app.screen.getByRole("button", { name: "Rétablir" }));
    await app.waitFor(() => {
      expect(queued()).toEqual([...before, ...ids]);
    });
    expect(asked("audio_add")).toHaveLength(1);
  });

  it("no longer leave a queue that changed since", async () => {
    const { mock } = backend();
    const app = await renderApp();
    const player = await playing(app, mock);
    drag(app, rows(app)[1], player.getByRole("button", { name: "File d'attente" }));
    drop(app);
    await said(app, "1 morceau ajouté à la file d'attente.");
    mock.handle("audio_control", { control: { action: "clear" } });
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    await said(app, "La file d'attente a changé depuis : rien n'en est retiré.");
  });
});
