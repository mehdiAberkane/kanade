// @vitest-environment jsdom
// The history of the changes of tags (KAN-54) as a user meets it: opened
// from the track menu, a change's files and their values before and after,
// and a change older than the last undone, a file written again since left
// as it is. The fake backend writes the fake tracks; some tests answer by
// hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { PastChange, PastFiles } from "../lib/tagHistory";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Record<string, Override> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd] as Override | undefined;
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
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

/** The first track of the list, and its title. */
async function firstTrack(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(1);
  });
  const row = app.within(grid).getAllByRole("row")[1];
  return row.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
}

/** The first row whose name holds `title`, read as plain text. */
const rowOf = (app: App, title: string) =>
  app.screen.getAllByRole("row", {
    name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  })[0];

async function menuOn(app: App, title: string) {
  await app.user.pointer({ keys: "[MouseRight]", target: rowOf(app, title) });
  return app.within(app.screen.getByRole("menu"));
}

/** Writes `value` into `field` of the track `title`, by the editor, and closes its report. */
async function write(app: App, title: string, field: string, value: string) {
  const menu = await menuOn(app, title);
  await app.user.click(menu.getByRole("menuitem", { name: "Modifier les tags…" }));
  const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
  const input = dialog.getByRole("textbox", { name: field });
  await app.user.clear(input);
  await app.user.type(input, value);
  await app.user.keyboard("{Enter}");
  const done = app.within(await app.screen.findByRole("dialog", { name: "Tags enregistrés" }));
  await app.user.click(done.getByRole("button", { name: "Fermer" }));
}

/** Opens the history from the menu of the track `title`; its changes, once read. */
async function history(app: App, title: string) {
  const menu = await menuOn(app, title);
  await app.user.click(menu.getByRole("menuitem", { name: "Historique des tags…" }));
  const dialog = app.screen.getByRole("dialog", { name: "Historique des tags" });
  const list = await app.within(dialog).findByRole("list", { name: "Modifications" });
  return { dialog, items: [...list.children] as HTMLElement[] };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

const change = (fields: Partial<PastChange> & { id: number }): PastChange => ({
  doneMs: Date.UTC(2026, 11, 1, 9),
  undoneMs: null,
  files: 1,
  keys: ["title"],
  ...fields,
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the history of the changes of tags (KAN-54)", () => {
  it("lists the changes, the last first, shows a change's files, and undoes an older one", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const title = await firstTrack(app);
    await write(app, title, "Titre", "Zzz un");
    await write(app, "Zzz un", "Genre", "Zzz genre");

    const opened = await history(app, "Zzz un");
    const { dialog } = opened;
    let { items } = opened;
    expect(document.activeElement).toBe(app.within(dialog).getByRole("button", { name: "Fermer" }));
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("1 fichier · Genre");
    expect(items[1].textContent).toContain("Tags modifiés");
    expect(items[1].textContent).toContain("1 fichier · Titre");

    const older = app.within(items[1]);
    await app.user.click(older.getByRole("button", { name: "Voir les fichiers" }));
    const files = await older.findByRole("list", { name: "Fichiers de la modification" });
    expect(files.children).toHaveLength(1);
    expect(files.textContent).toContain(`Titre : « ${title} » → « Zzz un »`);
    const shown = older.getByRole("button", { name: "Masquer les fichiers" });
    expect(shown.getAttribute("aria-expanded")).toBe("true");
    await app.user.click(shown);
    expect(older.queryByRole("list", { name: "Fichiers de la modification" })).toBeNull();

    await app.user.click(older.getByRole("button", { name: "Annuler cette modification" }));
    const undone = app.within(
      await app.screen.findByRole("dialog", { name: "Modification annulée" }),
    );
    expect(undone.getByText("1 fichier rétabli")).toBeTruthy();
    // By its id: not the last change.
    const asked = calls.find((c) => c.cmd === "tags_undo")?.args as { change?: unknown };
    expect(typeof asked.change).toBe("number");
    await app.user.click(undone.getByRole("button", { name: "Fermer" }));
    // The title back; the genre, written after it, is the newer change's.
    await app.waitFor(() => {
      expect(app.screen.queryByRole("row", { name: /Zzz un/ })).toBeNull();
    });
    expect(rowOf(app, title)).toBeTruthy();

    ({ items } = await history(app, title));
    expect(items[1].textContent).toMatch(/Annulée le /);
    expect(
      app.within(items[1]).queryByRole("button", { name: "Annuler cette modification" }),
    ).toBeNull();
    expect(
      app.within(items[0]).getByRole("button", { name: "Annuler cette modification" }),
    ).toBeTruthy();
  });

  it("leaves a file whose items were written again since, and says why", async () => {
    backend();
    const app = await renderApp();
    const title = await firstTrack(app);
    await write(app, title, "Titre", "Zzz un");
    await write(app, "Zzz un", "Titre", "Zzz deux");

    const { items } = await history(app, "Zzz deux");
    await app.user.click(
      app.within(items[1]).getByRole("button", { name: "Annuler cette modification" }),
    );
    const report = app.within(
      await app.screen.findByRole("dialog", { name: "Rien n'a été rétabli" }),
    );
    expect(report.getByText("1 refusé")).toBeTruthy();
    expect(report.getByRole("list", { name: "Fichiers non écrits" }).textContent).toContain(
      "ses tags ont changé depuis cette modification : laissé tel quel",
    );
    await app.user.click(report.getByRole("button", { name: "Fermer" }));
    expect(rowOf(app, "Zzz deux")).toBeTruthy();
  });

  it("shows a big change's files a hundred at a time, and keeps the focus inside", async () => {
    const page = (from: number): PastFiles => ({
      files: Array.from({ length: Math.min(100, 150 - from) }, (_, i) => ({
        id: from + i + 1,
        name: `${String(from + i + 1)}.flac`,
        path: `D:\\Musique\\${String(from + i + 1)}.flac`,
        before: { rating: [] },
        after: { rating: ["4"] },
      })),
      total: 150,
    });
    backend({
      tags_history: () => [
        change({ id: 7, files: 150, keys: ["rating"] }),
        change({ id: 6, files: 2 }),
      ],
      tags_change_files: (args) => {
        const { change: id, from } = args as { change: number; from: number };
        return id === 7 ? page(from) : refuse({ code: "database", message: "fermée" })();
      },
    });
    const app = await renderApp();
    const title = await firstTrack(app);
    const { dialog, items } = await history(app, title);
    expect(items[0].textContent).toContain("Notes écrites dans les fichiers");
    expect(items[0].textContent).toContain("150 fichiers · Note");

    const big = app.within(items[0]);
    await app.user.click(big.getByRole("button", { name: "Voir les fichiers" }));
    const files = await big.findByRole("list", { name: "Fichiers de la modification" });
    expect(files.children).toHaveLength(100);
    expect(files.children[0].textContent).toBe("1.flacNote : vide → « 4 étoiles »");
    expect(files.querySelector("strong")?.getAttribute("title")).toBe("D:\\Musique\\1.flac");
    await app.user.click(big.getByRole("button", { name: "Afficher 50 de plus (50 restants)" }));
    await app.waitFor(() => {
      expect(files.children).toHaveLength(150);
    });
    expect(big.queryByRole("button", { name: /de plus/ })).toBeNull();

    // One change's files at a time; one that cannot be read says why.
    await app.user.click(app.within(items[1]).getByRole("button", { name: "Voir les fichiers" }));
    expect(big.queryByRole("list", { name: "Fichiers de la modification" })).toBeNull();
    expect((await app.within(items[1]).findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );

    // Tab goes round the window's buttons, the last back to the first.
    const buttons = app.within(dialog).getAllByRole("button");
    const close = app.within(dialog).getByRole("button", { name: "Fermer" });
    close.focus();
    await app.user.tab();
    expect(document.activeElement).toBe(buttons[0]);
    await app.user.tab({ shift: true });
    expect(document.activeElement).toBe(close);
    app.act(() => {
      close.blur();
    });
    await app.user.tab();
    expect(document.activeElement).toBe(buttons[0]);

    // Escape closes it, and only it: the list is still there.
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(app.screen.getByRole("grid", { name: "Toute la musique" })).toBeTruthy();
  });

  it("says when there is nothing in it yet, or when it cannot be read", async () => {
    let answer: (changes: PastChange[]) => void = () => undefined;
    let asked = 0;
    backend({
      tags_history: () => {
        asked += 1;
        return asked === 1
          ? new Promise<PastChange[]>((resolve) => {
              answer = resolve;
            })
          : refuse({ code: "database", message: "fermée" })();
      },
    });
    const app = await renderApp();
    const title = await firstTrack(app);
    let menu = await menuOn(app, title);
    await app.user.click(menu.getByRole("menuitem", { name: "Historique des tags…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Historique des tags" }));
    expect(dialog.getByText("Lecture de l'historique…")).toBeTruthy();
    app.act(() => {
      answer([]);
    });
    expect(await dialog.findByText("Aucune modification des tags pour l'instant.")).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();

    menu = await menuOn(app, title);
    await app.user.click(menu.getByRole("menuitem", { name: "Historique des tags…" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
  });
});
