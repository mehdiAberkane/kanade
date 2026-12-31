// @vitest-environment jsdom
// « Mettre à la corbeille… » and « Exporter en CSV… » as a user meets them
// (KAN-94): from a track's menu, the window saying how many files and the
// playlists they leave, the sending, its report and its undo; the list
// shown saved for a spreadsheet. The fake backend has a fake bin; some
// tests answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { TrashReport } from "../lib/duplicates";
import type { Playlists } from "../lib/playlists";
import type { TrackRow } from "../lib/tracks";
import { chooseIn, openSubMenu } from "../dev/testMenus";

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
  return {
    sent: (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args),
    tracks: () => mock.handle("tracks_list") as TrackRow[],
    playlists: () => (mock.handle("playlists_get") as Playlists).playlists,
    edit: (edit: object) => mock.handle("playlists_edit", { edit }),
  };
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

/** The menu of these rows. */
async function menuOf(app: App, chosen: HTMLElement[]) {
  await app.user.click(chosen[0]);
  if (chosen.length > 1) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(chosen[chosen.length - 1]);
    await app.user.keyboard("{/Shift}");
  }
  await app.user.pointer({ keys: "[MouseRight]", target: chosen[0] });
  return app.within(app.screen.getByRole("menu"));
}

const UNDO = "Annuler la dernière mise à la corbeille";

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
});

describe("« Mettre à la corbeille… » (KAN-94)", () => {
  it("says the playlists left, sends the file, and puts it all back", async () => {
    const { edit, playlists, tracks } = backend();
    const app = await renderApp();
    const [first] = await rows(app);
    const title = titleOf(first);
    const id = tracks().find((row) => row[5] === title)?.[0] ?? 0;
    for (const p of playlists()) {
      if (p.rule === null) edit({ kind: "remove", id: p.id, tracks: [id] });
    }
    edit({ kind: "create", name: "Soir", folder: null, tracks: [id] });
    const inList = () => playlists().find((p) => p.name === "Soir")?.tracks;

    let menu = await menuOf(app, [first]);
    expect((await openSubMenu(app, "Fichier")).textContent).not.toContain(UNDO);
    await app.user.click(menu.getByRole("menuitem", { name: "Mettre à la corbeille…" }));
    const dialog = app.within(
      app.screen.getByRole("alertdialog", { name: "Mettre à la corbeille" }),
    );
    expect(dialog.getByText(`« ${title} »`)).toBeTruthy();
    expect(dialog.getByText(/^1 fichier à la corbeille de Windows, .* libérés\.$/)).toBeTruthy();
    expect(dialog.getByText(/le morceau dans ses listes/)).toBeTruthy();

    // Closed without a word: nothing went.
    const cancel = dialog.getByRole("button", { name: "Annuler" });
    expect(document.activeElement).toBe(cancel);
    await app.user.keyboard("{Tab}");
    const go = dialog.getByRole("button", { name: "Envoyer à la corbeille" });
    expect(document.activeElement).toBe(go);
    await app.user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(cancel);
    await app.user.keyboard("x{Escape}");
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    expect(inList()).toEqual([id]);

    menu = await menuOf(app, [(await rows(app))[0]]);
    await app.user.click(menu.getByRole("menuitem", { name: "Mettre à la corbeille…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    // All went: the window gives way to a notice, which puts it back (KAN-176).
    expect(await app.screen.findByText(/^1 fichier envoyé à la corbeille/)).toBeTruthy();
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(inList()).toEqual([]);
    await app.waitFor(() => {
      expect(app.screen.queryByRole("row", { name: new RegExp(title) })).toBeNull();
    });

    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(await app.screen.findByText("1 fichier remis à sa place.")).toBeTruthy();
    expect(app.screen.queryByRole("button", { name: "Annuler" })).toBeNull();
    expect(inList()).toEqual([id]);
    expect(titleOf((await rows(app))[0])).toBe(title);
  });

  it("sends a selection, and undoes it from the menu", async () => {
    const { sent } = backend();
    const app = await renderApp();
    const list = await rows(app);
    const titles = list.map(titleOf);
    const menu = await menuOf(app, list.slice(0, 3));
    await app.user.click(
      menu.getByRole("menuitem", { name: "Mettre les 3 morceaux à la corbeille…" }),
    );
    const question = app.within(app.screen.getByRole("alertdialog"));
    expect(question.getByText("3 morceaux")).toBeTruthy();
    expect(question.getByText(/les fichiers reviennent à leur place/)).toBeTruthy();
    await app.user.click(question.getByRole("button", { name: "Envoyer à la corbeille" }));
    expect(await app.screen.findByText(/^3 fichiers envoyés à la corbeille/)).toBeTruthy();
    expect((sent("tracks_trash")[0] as { ids: number[] }).ids).toHaveLength(3);
    await app.waitFor(async () => {
      expect(titleOf((await rows(app))[0])).toBe(titles[3]);
    });

    await menuOf(app, [(await rows(app))[0]]);
    await chooseIn(app, "Fichier", UNDO);
    expect(await app.screen.findByText("3 fichiers remis à leur place.")).toBeTruthy();
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.waitFor(async () => {
      expect((await rows(app)).map(titleOf).slice(0, 4)).toEqual(titles.slice(0, 4));
    });
  });

  it("stays open while the files go, then says those left where they are", async () => {
    let answer: (report: TrashReport) => void = () => undefined;
    const { sent } = backend({
      tracks_trash: () =>
        new Promise<TrashReport>((resolve) => {
          answer = resolve;
        }),
    });
    const app = await renderApp();
    const menu = await menuOf(app, [(await rows(app))[0]]);
    await app.user.click(menu.getByRole("menuitem", { name: "Mettre à la corbeille…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    const dialog = app.within(app.screen.getByRole("dialog"));
    expect(dialog.getByText("Envoi de 1 fichier…")).toBeTruthy();
    expect(document.activeElement).toBe(app.screen.getByRole("dialog"));
    // Nothing to reach, nothing to close.
    await app.user.keyboard("{Tab}{Escape}");
    expect(app.screen.getByRole("dialog")).toBeTruthy();
    expect(sent("tracks_trash")).toHaveLength(1);

    answer({
      trashed: 0,
      freed: 0,
      refused: Array.from({ length: 52 }, (_, i) => ({
        id: 900_000 + i,
        refusal: { code: "online_only" },
      })),
    });
    const said = app.within(await dialog.findByRole("alert"));
    expect(
      said.getByText(
        "« n° 900000 » laissé : seulement sur OneDrive : Kanade ne pourrait pas le remettre.",
      ),
    ).toBeTruthy();
    expect(said.getByText("Et 2 autres fichiers laissés.")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Annuler la mise à la corbeille" })).toBeNull();
    await app.user.click(dialog.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("says those left when some went, and puts back the others (KAN-176)", async () => {
    const overrides: Partial<Record<string, Override>> = {
      playlists_get: refuse({ code: "database", message: "locked" }),
      tracks_trash: (args) => ({
        trashed: 1,
        freed: 2_000_000,
        refused: [{ id: (args as { ids: number[] }).ids[1], refusal: { code: "online_only" } }],
      }),
      duplicates_undo: () => ({ restored: 1, missing: 0 }),
    };
    const { sent } = backend(overrides);
    const app = await renderApp();
    const list = await rows(app);
    const menu = await menuOf(app, list.slice(0, 2));
    await app.user.click(
      menu.getByRole("menuitem", { name: "Mettre les 2 morceaux à la corbeille…" }),
    );
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    const dialog = app.within(
      await app.screen.findByRole("dialog", { name: "Mettre à la corbeille" }),
    );
    const said = app.within(await dialog.findByRole("status"));
    expect(said.getByText(/^1 fichier envoyé à la corbeille/)).toBeTruthy();
    expect(said.getByText(new RegExp(`^« ${titleOf(list[1])} » laissé`))).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Annuler la mise à la corbeille" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(await app.screen.findByText("1 fichier remis à sa place.")).toBeTruthy();
    expect(sent("duplicates_undo")).toHaveLength(1);
  });

  it("offers nothing for a track whose file is gone", async () => {
    const { tracks } = backend({
      tracks_list: () =>
        tracks().map((row) => {
          const gone = [...row] as TrackRow;
          gone[2] = 2;
          gone[3] = 1_700_000_000_000;
          return gone;
        }),
    });
    const app = await renderApp();
    const menu = await menuOf(app, [(await rows(app))[0]]);
    expect(menu.queryByRole("menuitem", { name: /à la corbeille…/ })).toBeNull();
  });
});

describe("« Exporter en CSV… » (KAN-94)", () => {
  it("saves the list as it is shown", async () => {
    const { sent } = backend();
    const app = await renderApp();
    const titles = (await rows(app)).map(titleOf);
    await app.user.click(app.screen.getByRole("button", { name: "Exporter en CSV…" }));
    expect(await app.screen.findByText(/^\d+ morceaux exportés\.$/)).toBeTruthy();
    const { text } = sent("tracks_save_csv")[0] as { text: string };
    const lines = text.split("\r\n");
    expect(lines[0].startsWith("\uFEFFTitre;Favori;Artiste;")).toBe(true);
    expect(lines[1].startsWith(titles[0])).toBe(true);
    expect(lines[2].startsWith(titles[1])).toBe(true);
  });

  it("says nothing once the dialog is closed, and why a file is refused", async () => {
    const overrides: Partial<Record<string, Override>> = { tracks_save_csv: () => false };
    const { sent } = backend(overrides);
    const app = await renderApp();
    await rows(app);
    const save = app.screen.getByRole("button", { name: "Exporter en CSV…" });
    await app.user.click(save);
    await app.waitFor(() => {
      expect(save).toHaveProperty("disabled", false);
    });
    expect(sent("tracks_save_csv")).toHaveLength(1);
    expect(app.screen.queryByText(/exportés?\./)).toBeNull();
    overrides.tracks_save_csv = refuse({ code: "io", message: "disque plein" });
    await app.user.click(save);
    expect((await app.screen.findByRole("alert")).textContent).toMatch(/disque plein/);
  });
});
