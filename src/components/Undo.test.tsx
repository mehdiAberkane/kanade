// @vitest-environment jsdom
// Ctrl+Z and Ctrl+Maj+Z (KAN-215) as a user presses them: one stack for the
// playlists, the queue, the hearts and the ratings, and the files, which the
// menus' own undos take from too.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { chooseIn } from "../dev/testMenus";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0005 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      return overrides[cmd]?.(args) ?? handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  /** What was asked of `cmd`, in order. */
  const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { mock, asked };
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const app = { ...rtl, user: userEvent.setup() };
  await rows(app);
  return app;
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The rows of the music, its heading apart. */
async function rows(app: Pick<App, "screen" | "waitFor" | "within">) {
  const list = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(list).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(list).getAllByRole("row").slice(1);
}

const titleOf = (row: HTMLElement) =>
  row.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";

const undo = (app: App) => app.user.keyboard("{Control>}z{/Control}");
const redo = (app: App) => app.user.keyboard("{Control>}{Shift>}Z{/Shift}{/Control}");

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Ctrl+Z (KAN-215)", () => {
  it("undoes hearts, ratings, playlists and the queue, the last first, and does them again", async () => {
    const { asked } = backend();
    const app = await renderApp();
    await undo(app);
    expect(await app.screen.findByText("Rien à annuler.")).toBeTruthy();

    const [first] = await rows(app);
    const title = titleOf(first);
    await app.user.click(first);
    await app.user.keyboard("3");
    await app.user.click(app.within(first).getByRole("button", { name: "Favori" }));
    await app.user.pointer({ keys: "[MouseRight]", target: first });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    await app.user.click(await app.screen.findByRole("menuitem", { name: /^Découvertes/ }));
    expect(await app.screen.findByText("1 morceau ajouté à « Découvertes ».")).toBeTruthy();
    await app.user.dblClick(first);
    await app.user.click(await app.screen.findByRole("button", { name: "File d'attente" }));
    await app.user.click(
      await app.screen.findByRole("button", { name: "Vider la file d'attente" }),
    );
    expect(await app.screen.findByText(/^File d'attente vidée : /)).toBeTruthy();

    const marks = () => asked("tracks_mark").slice(2);
    await undo(app);
    expect(await app.screen.findByText(/ remis dans la file d'attente\.$/)).toBeTruthy();
    await undo(app);
    expect(await app.screen.findByText("1 morceau retiré de « Découvertes ».")).toBeTruthy();
    await undo(app);
    expect(
      await app.screen.findByText(/^« .* » (ajouté|retiré) (aux|des) favoris\.$/),
    ).toBeTruthy();
    await undo(app);
    expect(await app.screen.findByText(new RegExp(`^Note de « ${title} » : `))).toBeTruthy();
    expect(marks()).toHaveLength(2);
    await undo(app);
    expect(await app.screen.findByText("Rien à annuler.")).toBeTruthy();

    // « Rétablir » of a notice, then the keys.
    await redo(app);
    expect(await app.screen.findByText(`Note de « ${title} » : 3 étoiles.`)).toBeTruthy();
    for (let i = 0; i < 3; i += 1) await redo(app);
    expect(await app.screen.findByText(/^File d'attente vidée : /)).toBeTruthy();
    await app.user.keyboard("{Control>}y{/Control}");
    expect(await app.screen.findByText("Rien à rétablir.")).toBeTruthy();
    expect(marks()).toHaveLength(4);
  });
});

/** Opens an entry of a sub-menu of the first track's menu. */
async function onFirst(app: App, menu: string, entry: string) {
  const [first] = await rows(app);
  await app.user.pointer({ keys: "[MouseRight]", target: first });
  await chooseIn(app, menu, entry);
}

describe("Ctrl+Z after files changed (KAN-215)", () => {
  it("puts the tags back, then writes them again; the menu takes from the same stack", async () => {
    const { asked } = backend();
    const app = await renderApp();
    await onFirst(app, "Tags", "Modifier les tags…");
    const title = app.screen.getByRole("textbox", { name: "Titre" });
    await app.user.clear(title);
    await app.user.type(title, "Zzz nouveau{Enter}");
    await app.screen.findByText("Tags enregistrés : 1 fichier modifié.");
    await undo(app);
    await app.screen.findByText("Modification annulée : 1 fichier rétabli.");
    await app.user.click(app.screen.getByRole("button", { name: "Rétablir" }));
    await app.screen.findByText("Tags enregistrés : 1 fichier modifié.");
    expect(asked("tags_write")).toHaveLength(2);
    expect(asked("tags_write")[1]).toEqual(asked("tags_write")[0]);

    await onFirst(app, "Tags", "Annuler la dernière modification des tags");
    await app.screen.findByText("Modification annulée : 1 fichier rétabli.");
    expect(asked("tags_undo")).toHaveLength(2);
    // Undone by the menu: Ctrl+Z has it no more.
    await undo(app);
    expect(await app.screen.findByText("Rien à annuler.")).toBeTruthy();
    expect(asked("tags_undo")).toHaveLength(2);
  });

  it("puts a tidied file back, then tidies it again", async () => {
    const { asked } = backend();
    const app = await renderApp();
    await onFirst(app, "Fichier", "Ranger le fichier…");
    await app.user.click(app.screen.getAllByRole("radio")[1]);
    await app.user.click(await app.screen.findByRole("button", { name: "Ranger 1 fichier" }));
    await app.screen.findByText(/^Fichiers rangés : /);
    await undo(app);
    await app.screen.findByText("Rangement annulé : 1 morceau remis en place.");
    await redo(app);
    await app.screen.findByText(/^Fichiers rangés : /);
    expect(asked("tidy_apply")[1]).toEqual(asked("tidy_apply")[0]);
    await onFirst(app, "Fichier", "Annuler le dernier rangement");
    await app.screen.findByText("Rangement annulé : 1 morceau remis en place.");
    await undo(app);
    expect(await app.screen.findByText("Rien à annuler.")).toBeTruthy();
    expect(asked("tidy_undo")).toHaveLength(2);
  });

  it("takes the last file out of the bin, then sends it again", async () => {
    const { asked } = backend();
    const app = await renderApp();
    const send = async () => {
      const [first] = await rows(app);
      await app.user.pointer({ keys: "[MouseRight]", target: first });
      await app.user.click(app.screen.getByRole("menuitem", { name: "Mettre à la corbeille…" }));
      await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
      await app.screen.findByText(/^1 fichier envoyé à la corbeille/);
    };
    await send();
    await send();
    await undo(app);
    await app.screen.findByText("1 fichier remis à sa place.");
    await redo(app);
    await app.screen.findByText(/^1 fichier envoyé à la corbeille/);
    expect(asked("tracks_trash")[2]).toEqual(asked("tracks_trash")[1]);
    await undo(app);
    await app.screen.findByText("1 fichier remis à sa place.");
    // Rust keeps the last sending: the one before cannot be undone.
    await undo(app);
    expect(await app.screen.findByText("Rien à annuler.")).toBeTruthy();
    expect(asked("duplicates_undo")).toHaveLength(2);
  });
});

describe("Ctrl+Z on files that are no longer there (KAN-215)", () => {
  it("says that nothing came back, and offers nothing more", async () => {
    backend({
      tags_undo: () => ({
        written: 0,
        unchanged: 1,
        refused: [],
        moreRefused: 0,
        cancelled: false,
      }),
      duplicates_undo: () => ({ restored: 0, missing: 1 }),
    });
    const app = await renderApp();
    await onFirst(app, "Tags", "Modifier les tags…");
    const title = app.screen.getByRole("textbox", { name: "Titre" });
    await app.user.type(title, " bis{Enter}");
    await app.screen.findByText("Tags enregistrés : 1 fichier modifié.");
    const [first] = await rows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: first });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Mettre à la corbeille…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    await app.screen.findByText(/^1 fichier envoyé à la corbeille/);

    await undo(app);
    await app.screen.findByText("Aucun fichier remis ; 1 n'est plus dans la corbeille.");
    await undo(app);
    await app.screen.findByText("Rien à modifier : 1 fichier déjà à jour.");
    expect(app.screen.queryByRole("button", { name: "Rétablir" })).toBeNull();
    await redo(app);
    expect(await app.screen.findByText("Rien à rétablir.")).toBeTruthy();
  });
});

describe("Ctrl+Z, what it leaves (KAN-215)", () => {
  it("is the field's in a field, and nothing under a window", async () => {
    const { asked } = backend();
    const app = await renderApp();
    const [first] = await rows(app);
    await app.user.click(app.within(first).getByRole("button", { name: "Favori" }));
    await app.waitFor(() => {
      expect(asked("tracks_mark")).toHaveLength(1);
    });
    await app.user.click(app.screen.getByRole("searchbox"));
    await undo(app);
    await app.user.keyboard("{Escape}{F1}");
    await app.screen.findByRole("dialog");
    await undo(app);
    expect(asked("tracks_mark")).toHaveLength(1);
  });

  it("is in the palette, with what it undoes", async () => {
    const { asked } = backend();
    const app = await renderApp();
    const [first] = await rows(app);
    await app.user.click(app.within(first).getByRole("button", { name: "Favori" }));
    await app.waitFor(() => {
      expect(asked("tracks_mark")).toHaveLength(1);
    });
    const choose = async (name: RegExp) => {
      await app.user.keyboard("{Control>}k{/Control}");
      await app.user.type(await app.screen.findByRole("combobox"), "dernière action");
      await app.user.click(app.screen.getByRole("option", { name }));
    };
    await choose(/^Annuler la dernière action.* favoris\.\s*Ctrl\+Z$/);
    await app.waitFor(() => {
      expect(asked("tracks_mark")).toHaveLength(2);
    });
    await choose(/^Rétablir la dernière action/);
    await app.waitFor(() => {
      expect(asked("tracks_mark")).toHaveLength(3);
    });
  });

  it("no longer puts rows back once another queue plays", async () => {
    backend();
    const app = await renderApp();
    const [first, second] = await rows(app);
    await app.user.dblClick(first);
    await app.user.click(await app.screen.findByRole("button", { name: "File d'attente" }));
    await app.user.click(
      await app.screen.findByRole("button", { name: "Vider la file d'attente" }),
    );
    await app.screen.findByText(/^File d'attente vidée : /);
    await app.user.dblClick(second);
    await app.waitFor(() => {
      expect(app.screen.queryByText(/^File d'attente vidée : /)).toBeNull();
    });
    await undo(app);
    expect(await app.screen.findByText("Rien à annuler.")).toBeTruthy();
  });
});
