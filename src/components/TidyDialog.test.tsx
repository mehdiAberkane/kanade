// @vitest-environment jsdom
// The tidying as a user meets it (KAN-29): from the track menu, the
// template chosen or typed, the preview of what moves and what stays, then
// the moves, their report and their undo. The fake backend moves the fake
// tracks; some tests answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { TIDY_PROGRESS, type PreviewMove, type TidyReport } from "../lib/tidy";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function row(id: number, title: string): TrackRow {
  return [
    id,
    1,
    0,
    null,
    `D:\\Musique\\Rip\\${title}.flac`,
    title,
    "Miles Davis",
    "Miles Davis",
    "Kind of Blue",
    id,
    1,
    1959,
    "Jazz",
    "FLAC",
    180_000,
    900,
    20_000_000,
    null,
    1_700_000_000_000,
    false,
    false,
    false,
    0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    0,
    null,
    0,
  ];
}

function backend(options: { tracks?: TrackRow[]; overrides?: Record<string, Override> } = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list" && options.tracks) return options.tracks;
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

async function grid(app: App) {
  const found = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(found).getAllByRole("row").length).toBeGreaterThan(1);
  });
  return found;
}

const rowOf = (app: App, title: string) => app.screen.getByRole("row", { name: new RegExp(title) });

async function menuOn(app: App, row: HTMLElement) {
  await app.user.pointer({ keys: "[MouseRight]", target: row });
  return app.within(app.screen.getByRole("menu"));
}

/** Opens the tidying on the row of `title`. */
async function tidyOn(app: App, title: string) {
  const menu = await menuOn(app, rowOf(app, title));
  await app.user.click(menu.getByRole("menuitem", { name: "Ranger le fichier…" }));
  return app.within(app.screen.getByRole("dialog", { name: "Ranger les fichiers" }));
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

const report = (fields: Partial<TidyReport> = {}): TidyReport => ({
  moved: 0,
  neighbours: 0,
  unchanged: 0,
  left: [],
  moreLeft: 0,
  foldersRemoved: 0,
  cancelled: false,
  ...fields,
});

const move = (n: number, fields: Partial<PreviewMove> = {}): PreviewMove => ({
  id: n,
  library: "Musique",
  from: `Rip\\${n}.flac`,
  to: `Miles Davis\\${n}.flac`,
  left: null,
  ...fields,
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Tidying", () => {
  it("tidies a track's file from its menu, then puts it back", async () => {
    backend();
    const app = await renderApp();
    const list = await grid(app);
    const first = app.within(list).getAllByRole("row")[1];
    const title = first.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
    let menu = await menuOn(app, first);
    expect(menu.queryByRole("menuitem", { name: "Annuler le dernier rangement" })).toBeNull();
    await app.user.click(menu.getByRole("menuitem", { name: "Ranger le fichier…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Ranger les fichiers" }));
    expect(dialog.getByText(`« ${title} »`)).toBeTruthy();
    const radios = dialog.getAllByRole<HTMLInputElement>("radio");
    expect(radios.map((r) => r.checked)).toEqual([true, false, false, false]);
    expect(document.activeElement).toBe(radios[0]);
    // The sample tracks are where the first template puts them.
    expect(await dialog.findByText("Tout est déjà rangé : rien à déplacer.")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Ranger" })).toHaveProperty("disabled", true);

    await app.user.click(radios[1]);
    expect(await dialog.findByText("1 morceau à déplacer")).toBeTruthy();
    const moves = dialog.getByRole("list", { name: "Aperçu des déplacements" });
    expect(moves.textContent).toMatch(/→/);
    await app.user.click(dialog.getByRole("button", { name: "Ranger 1 fichier" }));
    // Moved whole: the window gives way to a notice (KAN-176).
    expect(await app.screen.findByText(/^Fichiers rangés : 1 morceau déplacé/)).toBeTruthy();
    expect(app.screen.queryByRole("dialog")).toBeNull();

    menu = await menuOn(app, rowOf(app, title));
    await app.user.click(menu.getByRole("menuitem", { name: "Annuler le dernier rangement" }));
    expect(
      await app.screen.findByText("Rangement annulé : 1 morceau remis en place."),
    ).toBeTruthy();
    // Nothing more to undo from what an undo says.
    expect(app.screen.queryByRole("button", { name: "Annuler" })).toBeNull();
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("puts the files back from its notice, on another page too (KAN-176)", async () => {
    backend();
    const app = await renderApp();
    const list = await grid(app);
    const menu = await menuOn(app, app.within(list).getAllByRole("row")[1]);
    await app.user.click(menu.getByRole("menuitem", { name: "Ranger le fichier…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Ranger les fichiers" }));
    await app.user.click(dialog.getAllByRole("radio")[1]);
    await app.user.click(await dialog.findByRole("button", { name: "Ranger 1 fichier" }));
    await app.screen.findByText(/^Fichiers rangés : /);
    await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(
      await app.screen.findByText("Rangement annulé : 1 morceau remis en place."),
    ).toBeTruthy();
  });

  it("takes a template of one's own: its fields inserted, its problems said", async () => {
    backend();
    const app = await renderApp();
    const list = await grid(app);
    const first = app.within(list).getAllByRole("row")[1];
    const title = first.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
    const menu = await menuOn(app, first);
    await app.user.click(menu.getByRole("menuitem", { name: "Ranger le fichier…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Ranger les fichiers" }));
    await app.user.click(dialog.getByRole("radio", { name: "Modèle libre" }));
    const field = dialog.getByRole<HTMLInputElement>("textbox", { name: "Modèle" });
    expect(field.value).toBe(
      String.raw`{artiste de l'album}\[{année} - ]{album}\[{piste} - ]{titre}`,
    );

    await app.user.clear(field);
    await app.user.paste("{artist}");
    expect(await dialog.findByRole("alert")).toHaveProperty(
      "textContent",
      "« {artist} » n'est pas un champ : choisis-en un ci-dessous.",
    );
    expect(dialog.getByRole("button", { name: "Ranger" })).toHaveProperty("disabled", true);
    await app.user.clear(field);
    await app.user.paste("[{titre}");
    await app.waitFor(() => {
      expect(dialog.getByRole("alert").textContent).toMatch(/pas fermé/);
    });
    await app.user.clear(field);
    await app.user.paste("{album}\\");
    await app.waitFor(() => {
      expect(dialog.getByRole("alert").textContent).toMatch(/après le dernier/);
    });

    // A field's button inserts it where the cursor is.
    const fields = app.within(dialog.getByRole("group", { name: "Insérer un champ" }));
    await app.user.click(fields.getByRole("button", { name: "Titre" }));
    expect(field.value).toBe("{album}\\{titre}");
    // Back in the field, after what was inserted.
    await app.waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
    expect(field.selectionStart).toBe(field.value.length);
    field.setSelectionRange(0, 0);
    await app.user.click(fields.getByRole("button", { name: "Artiste" }));
    expect(field.value).toBe("{artiste}{album}\\{titre}");
    expect(await dialog.findByText("1 morceau à déplacer")).toBeTruthy();
    // Artist and album in one folder's name, as typed; the title for the file.
    const preview = dialog.getByRole("list", { name: "Aperçu des déplacements" }).textContent;
    expect(preview.split(" devient ")[1].split("\\")).toHaveLength(2);
    expect(preview).toMatch(new RegExp(`\\\\${title}\\.\\w+$`));
    // Back to an offered one: the field goes.
    await app.user.click(dialog.getAllByRole("radio")[2]);
    expect(dialog.queryByRole("textbox", { name: "Modèle" })).toBeNull();
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("lists the files that stay first, and only so many", async () => {
    const moves = [
      ...Array.from({ length: 206 }, (_, i) => move(i + 10)),
      move(1, { left: { reason: "exists" }, from: "Rip\\x.flac", to: "Miles Davis\\x.flac" }),
    ];
    const { calls } = backend({
      tracks: [row(1, "So What")],
      overrides: {
        tidy_preview: () => ({ moves, unchanged: 0 }),
        tidy_apply: () => Promise.resolve(report({ moved: 206 })),
      },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await tidyOn(app, "So What");
    expect(await dialog.findByText("206 morceaux à déplacer · 1 laissé en place")).toBeTruthy();
    const items = app
      .within(dialog.getByRole("list", { name: "Aperçu des déplacements" }))
      .getAllByRole("listitem");
    expect(items).toHaveLength(200);
    expect(items[0].textContent).toBe(
      "Rip\\x.flac→ devient Miles Davis\\x.flacun fichier porte déjà ce nom",
    );
    expect(dialog.getByText("Et 7 autres.")).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Ranger 206 fichiers" }));
    await app.screen.findByText(/^Fichiers rangés : /);
    const asked = calls.find((c) => c.cmd === "tidy_apply")?.args;
    expect(asked).toEqual({
      ids: [1],
      template: String.raw`{artiste de l'album}\[{année} - ]{album}\[{piste} - ]{titre}`,
    });
  });

  it("says when the preview cannot be made", async () => {
    backend({
      tracks: [row(1, "So What")],
      overrides: { tidy_preview: refuse({ code: "database", message: "locked" }) },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await tidyOn(app, "So What");
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : locked",
    );
  });

  it("shows the progress, stops when asked, and lists the files left", async () => {
    let finish: (report: TidyReport) => void = () => undefined;
    const { calls } = backend({
      tracks: [row(1, "So What")],
      overrides: {
        tidy_preview: () => ({ moves: [move(1)], unchanged: 0 }),
        tidy_apply: () =>
          new Promise<TidyReport>((resolve) => {
            finish = resolve;
          }),
        // Not stopped: the tidying goes to its end.
        tidy_cancel: refuse(new Error("gone")),
      },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await tidyOn(app, "So What");
    await app.user.click(await dialog.findByRole("button", { name: "Ranger 1 fichier" }));
    const running = app.within(
      await app.screen.findByRole("dialog", { name: "Rangement des fichiers" }),
    );
    expect(running.getByText("Préparation…")).toBeTruthy();
    await app.act(() => emit(TIDY_PROGRESS, { done: 1, total: 4 }));
    expect(running.getByText("1 sur 4 fichiers")).toBeTruthy();
    // Moving: Escape does not close it, Tab stays on « Arrêter ».
    await app.user.keyboard("{Escape}");
    await app.user.tab({ shift: true });
    const stop = running.getByRole("button", { name: "Arrêter" });
    expect(document.activeElement).toBe(stop);
    await app.user.click(stop);
    expect(calls.some((c) => c.cmd === "tidy_cancel")).toBe(true);

    await app.act(async () => {
      finish(
        report({
          moved: 1,
          left: [
            { reason: "exists", id: 1, name: "a.flac" },
            { reason: "album_left", id: null, name: "cover.jpg" },
          ],
          moreLeft: 2,
          cancelled: true,
        }),
      );
      await Promise.resolve();
    });
    const done = app.within(await app.screen.findByRole("dialog", { name: "Fichiers rangés" }));
    expect(done.getByText("Arrêté : 1 morceau déplacé · 4 laissés en place")).toBeTruthy();
    expect(
      app
        .within(done.getByRole("list", { name: "Fichiers laissés en place" }))
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "a.flac : un fichier porte déjà ce nom",
      "cover.jpg : reste avec les morceaux de son album qui n'ont pas bougé",
    ]);
    expect(done.getByText("Et 2 autres.")).toBeTruthy();
    // Tab goes round the window's buttons.
    await app.user.tab();
    expect(document.activeElement).toBe(done.getByRole("button", { name: "Annuler ce rangement" }));
  });

  it("opens the window of an undo that lasts, then says the files left (KAN-176)", async () => {
    let finish: (report: TidyReport) => void = () => undefined;
    backend({
      tracks: [row(1, "So What")],
      overrides: {
        tidy_state: () => ({
          template: "{titre}",
          templates: [],
          last: { id: 3, doneMs: 1, files: 2 },
        }),
        tidy_undo: () =>
          new Promise<TidyReport>((resolve) => {
            finish = resolve;
          }),
      },
    });
    const app = await renderApp();
    await grid(app);
    const menu = await menuOn(app, rowOf(app, "So What"));
    await app.user.click(menu.getByRole("menuitem", { name: "Annuler le dernier rangement" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    const running = app.within(
      await app.screen.findByRole("dialog", { name: "Annulation du dernier rangement" }),
    );
    expect(running.getByRole("button", { name: "Arrêter" })).toBeTruthy();
    await app.act(async () => {
      finish(report({ moved: 1, left: [{ reason: "exists", id: 1, name: "a.flac" }] }));
      await Promise.resolve();
    });
    const done = app.within(await app.screen.findByRole("dialog", { name: "Rangement annulé" }));
    expect(done.getByText(/^1 morceau remis en place · 1 laissé/)).toBeTruthy();
    // An undo is not undone.
    expect(done.getAllByRole("button").map((b) => b.textContent)).toEqual(["Fermer"]);
  });

  it("says when a tidying or its undo could not run", async () => {
    backend({
      tracks: [row(1, "So What")],
      overrides: {
        tidy_state: () => ({
          template: "{titre}",
          templates: [],
          last: { id: 3, doneMs: 1, files: 2 },
        }),
        tidy_preview: () => ({ moves: [move(1)], unchanged: 0 }),
        tidy_apply: refuse({ code: "tidy_busy" }),
        tidy_undo: refuse({ code: "nothing_to_tidy_back" }),
      },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await tidyOn(app, "So What");
    // No template offered: one's own, from the last one used.
    expect(dialog.getByRole<HTMLInputElement>("radio", { name: "Modèle libre" }).checked).toBe(
      true,
    );
    expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "Modèle" }).value).toBe("{titre}");
    await app.user.click(await dialog.findByRole("button", { name: "Ranger 1 fichier" }));
    const failed = app.within(
      await app.screen.findByRole("dialog", { name: "Rangement impossible" }),
    );
    expect(failed.getByRole("alert").textContent).toBe(
      "Des fichiers sont déjà en cours de rangement : attends la fin, ou arrête-le.",
    );
    await app.user.click(failed.getByRole("button", { name: "Fermer" }));

    const menu = await menuOn(app, rowOf(app, "So What"));
    await app.user.click(menu.getByRole("menuitem", { name: "Annuler le dernier rangement" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe("Aucun rangement à annuler.");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("says what a preview was refused with, and forgets an answer come too late", async () => {
    const answers: {
      resolve: (preview: unknown) => void;
      reject: (error: unknown) => void;
    }[] = [];
    const { calls } = backend({
      tracks: [row(1, "So What")],
      overrides: {
        tidy_preview: () =>
          new Promise((resolve, reject) => {
            answers.push({ resolve, reject });
          }),
        tidy_apply: () => Promise.resolve(report({ unchanged: 1 })),
      },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await tidyOn(app, "So What");
    const asked = (n: number) =>
      app.waitFor(() => {
        expect(answers).toHaveLength(n);
      });
    await asked(1);
    const radios = dialog.getAllByRole("radio");
    // The first answer comes after another template was chosen: dropped.
    await app.user.click(radios[1]);
    await asked(2);
    await app.act(async () => {
      answers[0].resolve({ moves: [move(1)], unchanged: 0 });
      await Promise.resolve();
    });
    expect(dialog.getByText("Préparation de l'aperçu…")).toBeTruthy();
    await app.user.click(radios[2]);
    await asked(3);
    await app.act(async () => {
      answers[1].reject({ code: "database", message: "late" });
      answers[2].reject("boom");
      await Promise.resolve();
    });
    expect((await dialog.findByRole("alert")).textContent).toBe("Erreur inattendue : boom");
    for (const [error, text] of [
      [null, "Erreur inattendue : null"],
      [{ code: "invalid_template" }, "Ce modèle de nom ne peut pas servir."],
    ] as const) {
      await app.user.click(radios[answers.length % 3]);
      await asked(answers.length + 1);
      await app.act(async () => {
        answers[answers.length - 1].reject(error);
        await Promise.resolve();
      });
      await app.waitFor(() => {
        expect(dialog.getByRole("alert").textContent).toBe(text);
      });
    }
    await app.user.click(radios[0]);
    await asked(answers.length + 1);
    await app.act(async () => {
      answers[answers.length - 1].resolve({ moves: [move(1)], unchanged: 0 });
      await Promise.resolve();
    });
    // Nothing moved: the list is not read again for it.
    const lists = calls.filter((c) => c.cmd === "tracks_list").length;
    await app.user.click(await dialog.findByRole("button", { name: "Ranger 1 fichier" }));
    expect(
      await app.screen.findByText("Rien à ranger : 0 morceau déplacé · 1 déjà rangé."),
    ).toBeTruthy();
    // Nor is there anything to undo.
    expect(app.screen.queryByRole("button", { name: "Annuler" })).toBeNull();
    expect(calls.filter((c) => c.cmd === "tracks_list")).toHaveLength(lists);
  });

  it("without its state, offers no undo and starts from nothing", async () => {
    backend({
      tracks: [row(1, "So What")],
      overrides: { tidy_state: refuse({ code: "database", message: "locked" }) },
    });
    const app = await renderApp();
    await grid(app);
    const menu = await menuOn(app, rowOf(app, "So What"));
    expect(menu.queryByRole("menuitem", { name: "Annuler le dernier rangement" })).toBeNull();
    await app.user.click(menu.getByRole("menuitem", { name: "Ranger le fichier…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Ranger les fichiers" }));
    const free = dialog.getByRole<HTMLInputElement>("radio", { name: "Modèle libre" });
    expect(free.checked).toBe(true);
    expect(document.activeElement).toBe(free);
    expect((await dialog.findByRole("alert")).textContent).toMatch(/nom du fichier/);
  });
});
