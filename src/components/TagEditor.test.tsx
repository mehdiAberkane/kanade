// @vitest-environment jsdom
// The tag editor as a user meets it (KAN-7): from the track menu, on one
// track or several, then the writing, its report and its undo. The fake
// backend writes the fake tracks; some tests answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { TAGS_PROGRESS, type TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
function row(fields: {
  title: string;
  year?: number | null;
  genre?: string | null;
  format?: string;
  status?: number;
  /** The file's name, in the album's folder. */
  file?: string;
  artist?: string | null;
  albumArtist?: string | null;
}): TrackRow {
  return [
    nextId++,
    1,
    fields.status ?? 0,
    fields.status ? 1_700_000_000_000 : null,
    fields.file ? `D:\\Musique\\Kind of Blue\\${fields.file}` : `D:\\Musique\\${fields.title}.flac`,
    fields.title,
    fields.artist === undefined ? "Miles Davis" : fields.artist,
    fields.albumArtist === undefined ? "Miles Davis" : fields.albumArtist,
    "Kind of Blue",
    nextId,
    1,
    fields.year ?? 1959,
    fields.genre === undefined ? "Jazz" : fields.genre,
    fields.format ?? "FLAC",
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

/** Selects the rows of `titles`, first to last, and opens the editor on them. */
async function editorOn(app: App, titles: string[]) {
  await app.user.click(rowOf(app, titles[0]));
  if (titles.length > 1) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(rowOf(app, titles[titles.length - 1]));
    await app.user.keyboard("{/Shift}");
  }
  const menu = await menuOn(app, rowOf(app, titles[0]));
  await app.user.click(menu.getByRole("menuitem", { name: /^Modifier les tags/ }));
  return app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

const report = (fields: Partial<TagReport> = {}): TagReport => ({
  written: 0,
  unchanged: 0,
  refused: [],
  moreRefused: 0,
  cancelled: false,
  ...fields,
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Tag editor", () => {
  it("writes a track's tags, shows them in the list, and undoes the change", async () => {
    backend();
    const app = await renderApp();
    const list = await grid(app);
    const first = app.within(list).getAllByRole("row")[1];
    const title = first.querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
    let menu = await menuOn(app, first);
    expect(
      menu.queryByRole("menuitem", { name: "Annuler la dernière modification des tags" }),
    ).toBeNull();
    await app.user.click(menu.getByRole("menuitem", { name: "Modifier les tags…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
    expect(dialog.getByText(`« ${title} »`)).toBeTruthy();
    const field = dialog.getByRole<HTMLInputElement>("textbox", { name: "Titre" });
    expect(field.value).toBe(title);
    expect(document.activeElement).toBe(field);
    expect(dialog.getByRole("button", { name: "Enregistrer" })).toHaveProperty("disabled", true);

    await app.user.clear(field);
    await app.user.type(field, "Zzz nouveau titre");
    expect(dialog.getByText("1 fichier à modifier · 1 champ")).toBeTruthy();
    expect(dialog.getByText("· modifié")).toBeTruthy();
    await app.user.keyboard("{Enter}");
    // Written whole: the window gives way to a notice, which undoes it (KAN-176).
    expect(await app.screen.findByText("Tags enregistrés : 1 fichier modifié.")).toBeTruthy();
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(app.screen.getByRole("button", { name: "Annuler" })).toBeTruthy();
    await app.waitFor(() => {
      expect(rowOf(app, "Zzz nouveau titre")).toBeTruthy();
    });

    menu = await menuOn(app, rowOf(app, "Zzz nouveau titre"));
    await app.user.click(
      menu.getByRole("menuitem", { name: "Annuler la dernière modification des tags" }),
    );
    expect(await app.screen.findByText("Modification annulée : 1 fichier rétabli.")).toBeTruthy();
    // Nothing more to undo from what an undo says, and no window for it.
    expect(app.screen.queryByRole("button", { name: "Annuler" })).toBeNull();
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.waitFor(() => {
      expect(app.screen.queryByRole("row", { name: /Zzz nouveau titre/ })).toBeNull();
    });
  });

  it("edits several tracks: what they share, what they do not, the values checked", async () => {
    const { calls } = backend({
      tracks: [
        row({ title: "So What", year: 1959 }),
        row({ title: "Freddie Freeloader", year: 1960 }),
        row({ title: "Blue in Green", year: 1959 }),
      ],
      overrides: { tags_write: () => Promise.resolve(report({ written: 3 })) },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await editorOn(app, ["So What", "Blue in Green"]);
    expect(dialog.getByText("3 morceaux")).toBeTruthy();
    const title = dialog.getByRole<HTMLInputElement>("textbox", { name: "Titre" });
    expect([title.value, title.placeholder]).toEqual(["", "(valeurs multiples)"]);
    expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "Album" }).value).toBe(
      "Kind of Blue",
    );
    expect(
      dialog.getByText(
        "Un champ vidé retire sa valeur des fichiers. Les autres tags ne bougent pas. Plusieurs artistes ou genres : sépare-les par « ; ».",
      ),
    ).toBeTruthy();

    const year = dialog.getByRole("textbox", { name: "Année" });
    await app.user.type(year, "19");
    expect(dialog.getByText("Une année de quatre chiffres, comme 1959.")).toBeTruthy();
    expect(year.getAttribute("aria-invalid")).toBe("true");
    expect(dialog.getByRole("button", { name: "Enregistrer" })).toHaveProperty("disabled", true);
    // Enter does not save a value that cannot be written.
    await app.user.keyboard("{Enter}");
    expect(calls.some((c) => c.cmd === "tags_write")).toBe(false);
    await app.user.click(dialog.getByRole("button", { name: "Ne pas modifier : Année" }));
    expect(dialog.queryByText("Une année de quatre chiffres, comme 1959.")).toBeNull();
    expect((year as HTMLInputElement).placeholder).toBe("(valeurs multiples)");

    await app.user.clear(dialog.getByRole("textbox", { name: "Genre" }));
    expect(dialog.getByText("3 fichiers à modifier · 1 champ")).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await app.screen.findByText(/^Tags enregistrés : /);
    const write = calls.find((c) => c.cmd === "tags_write")?.args as {
      ids: number[];
      fields: Record<string, string>;
    };
    expect(write.ids).toHaveLength(3);
    expect(write.fields).toEqual({ genre: "" });
  });

  it("leaves aside the files Kanade cannot write", async () => {
    backend({
      tracks: [
        row({ title: "Old song", format: "WMA" }),
        row({ title: "Lost song", status: 2 }),
        row({ title: "Good song" }),
      ],
      // No last change read: no undo offered.
      overrides: { tags_last_change: refuse({ code: "database", message: "locked" }) },
    });
    const app = await renderApp();
    await grid(app);
    let dialog = await editorOn(app, ["Old song", "Lost song"]);
    expect(
      dialog.getByText(
        "Kanade ne peut écrire les tags d'aucun de ces morceaux : fichiers WMA, introuvables ou illisibles.",
      ),
    ).toBeTruthy();
    expect(dialog.getByRole("textbox", { name: "Titre" })).toHaveProperty("disabled", true);
    // Tab stays in the window: on its one button left.
    await app.user.tab();
    expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Annuler" }));
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();

    dialog = await editorOn(app, ["Old song", "Good song"]);
    expect(
      dialog.getByText("2 morceaux laissés de côté : fichier WMA, introuvable ou illisible."),
    ).toBeTruthy();
  });

  it("shows the progress, stops when asked, and lists the files refused", async () => {
    let finish: (value: TagReport) => void = () => undefined;
    const tracks = [row({ title: "So What" }), row({ title: "All Blues" })];
    const { calls } = backend({
      tracks,
      overrides: {
        tags_write: () =>
          new Promise<TagReport>((resolve) => {
            finish = resolve;
          }),
        // Not stopped: the change goes to its end.
        tags_cancel: refuse(new Error("gone")),
      },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await editorOn(app, ["So What"]);
    await app.user.type(dialog.getByRole("textbox", { name: "Genre" }), "Bebop{Enter}");
    const running = app.within(
      await app.screen.findByRole("dialog", { name: "Écriture des tags" }),
    );
    expect(running.getByText("Préparation…")).toBeTruthy();
    await app.act(() => emit(TAGS_PROGRESS, { done: 1, total: 5 }));
    expect(running.getByText("1 sur 5 fichiers")).toBeTruthy();
    // Writing: Escape does not close it, Tab stays on « Arrêter ».
    await app.user.keyboard("{Escape}");
    await app.user.tab({ shift: true });
    const stop = running.getByRole("button", { name: "Arrêter" });
    expect(document.activeElement).toBe(stop);
    await app.user.click(stop);
    expect(calls.some((c) => c.cmd === "tags_cancel")).toBe(true);

    await app.act(async () => {
      finish(
        report({
          refused: [{ kind: "read_only", id: tracks[0][0], name: "So What.flac" }],
          moreRefused: 2,
          cancelled: true,
        }),
      );
      await Promise.resolve();
    });
    const done = app.within(
      await app.screen.findByRole("dialog", { name: "Aucun fichier modifié" }),
    );
    expect(done.getByText("Arrêté : 3 refusés")).toBeTruthy();
    expect(done.getByRole("list", { name: "Fichiers non écrits" }).textContent).toBe(
      "So What.flac : fichier en lecture seule",
    );
    expect(done.getByText("Et 2 autres.")).toBeTruthy();
    expect(done.queryByRole("button", { name: "Annuler cette modification" })).toBeNull();
    // Nothing written: the list is not read again for it.
    const lists = calls.filter((c) => c.cmd === "tracks_list").length;
    await app.user.click(done.getByRole("button", { name: "Fermer" }));
    expect(calls.filter((c) => c.cmd === "tracks_list")).toHaveLength(lists);
  });

  it("says when a change could not be written, or undone", async () => {
    backend({
      tracks: [row({ title: "So What" })],
      overrides: {
        tags_write: refuse({ code: "tags_busy" }),
        tags_last_change: () => ({ id: 4, doneMs: 1, files: 2 }),
        tags_undo: refuse({ code: "nothing_to_undo" }),
        tags_cancel: () => Promise.reject(new Error("gone")),
      },
    });
    const app = await renderApp();
    await grid(app);
    const dialog = await editorOn(app, ["So What"]);
    await app.user.type(dialog.getByRole("textbox", { name: "Genre" }), "Bebop{Enter}");
    const failed = app.within(await app.screen.findByRole("dialog", { name: "Tags non écrits" }));
    expect(failed.getByRole("alert").textContent).toBe(
      "Des tags sont déjà en cours d'écriture : attends la fin, ou arrête-la.",
    );
    await app.user.click(failed.getByRole("button", { name: "Fermer" }));

    const menu = await menuOn(app, rowOf(app, "So What"));
    await app.user.click(
      menu.getByRole("menuitem", { name: "Annuler la dernière modification des tags" }),
    );
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Aucune modification des tags à annuler.",
    );
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });
});

describe("an undo that lasts (KAN-176)", () => {
  it("opens its window past a moment, then says the files left as they are", async () => {
    let finish: (value: TagReport) => void = () => undefined;
    backend({
      tracks: [row({ title: "So What" })],
      overrides: {
        tags_last_change: () => ({ id: 4, doneMs: 1, files: 2 }),
        tags_undo: () =>
          new Promise<TagReport>((resolve) => {
            finish = resolve;
          }),
      },
    });
    const app = await renderApp();
    await grid(app);
    const menu = await menuOn(app, rowOf(app, "So What"));
    await app.user.click(
      menu.getByRole("menuitem", { name: "Annuler la dernière modification des tags" }),
    );
    expect(app.screen.queryByRole("dialog")).toBeNull();
    const running = app.within(
      await app.screen.findByRole("dialog", { name: "Annulation de la modification" }),
    );
    expect(running.getByRole("button", { name: "Arrêter" })).toBeTruthy();
    await app.act(async () => {
      finish(report({ written: 1, refused: [{ kind: "changed", id: 1, name: "a.flac" }] }));
      await Promise.resolve();
    });
    const done = app.within(
      await app.screen.findByRole("dialog", { name: "Modification annulée" }),
    );
    expect(done.getByText("1 fichier rétabli · 1 refusé")).toBeTruthy();
    // An undo is not undone.
    expect(done.getAllByRole("button").map((b) => b.textContent)).toEqual(["Fermer"]);
  });
});

describe("Tag editor tools (KAN-53)", () => {
  /** The tool's panel, by its title. */
  const panel = (app: App, dialog: Awaited<ReturnType<typeof editorOn>>, title: string) =>
    app.within(dialog.getByRole("group", { name: title }));
  /** The Rust side's answer: every file written. */
  const writes = (files: number) => ({
    tags_write_each: () => Promise.resolve(report({ written: files })),
  });

  /** The fields each file was written with, by its title. */
  function written(calls: { cmd: string; args: InvokeArgs | undefined }[], rows: TrackRow[]) {
    const call = calls.find((c) => c.cmd === "tags_write_each");
    const files = (call?.args as { files: { id: number; fields: Record<string, string> }[] }).files;
    return files.map(({ id, fields }) => [rows.find((r) => r[0] === id)?.[5], fields]);
  }

  it("numbers the tracks in the list's order, shows each file's number, and writes them", async () => {
    const rows = [
      row({ title: "So What" }),
      row({ title: "Freddie Freeloader" }),
      row({ title: "Blue in Green" }),
    ];
    const { calls } = backend({ tracks: rows, overrides: writes(3) });
    const app = await renderApp();
    await grid(app);
    const dialog = await editorOn(app, ["So What", "Blue in Green"]);
    const open = dialog.getByRole("button", { name: "Numéroter les pistes" });
    await app.user.click(open);
    const tool = panel(app, dialog, "Numéroter les pistes");
    const start = tool.getByRole<HTMLInputElement>("textbox", { name: "Premier numéro" });
    expect(document.activeElement).toBe(start);
    expect(tool.getByText("Dans l'ordre de la liste, du n° 1 au n° 3.")).toBeTruthy();

    // A number that cannot be: Enter neither applies it nor saves the form.
    await app.user.clear(start);
    await app.user.type(start, "0{Enter}");
    expect(tool.getByText("Un nombre de 1 à 9 999.")).toBeTruthy();
    expect(start.getAttribute("aria-invalid")).toBe("true");
    expect(tool.getByRole("button", { name: "Appliquer" })).toHaveProperty("disabled", true);
    await app.user.clear(start);
    await app.user.type(start, "4");
    expect(tool.getByText("Dans l'ordre de la liste, du n° 4 au n° 6.")).toBeTruthy();
    await app.user.keyboard("{Enter}");
    expect(calls.some((c) => c.cmd.startsWith("tags_write"))).toBe(false);
    expect(dialog.queryByRole("group", { name: "Numéroter les pistes" })).toBeNull();
    expect(document.activeElement).toBe(
      dialog.getByRole("button", { name: "Numéroter les pistes" }),
    );

    const number = dialog.getByRole<HTMLInputElement>("textbox", { name: /^N° de piste/ });
    expect([number.value, number.placeholder, number.readOnly]).toEqual([
      "",
      "(valeur par fichier)",
      true,
    ]);
    const detail = app.within(dialog.getByRole("table", { name: "Détail par fichier" }));
    expect(detail.getAllByRole("row").map((r) => r.textContent)).toEqual([
      "MorceauN° de piste",
      `So What4avant : ${String(rows[0][9])}`,
      `Freddie Freeloader5avant : ${String(rows[1][9])}`,
      `Blue in Green6avant : ${String(rows[2][9])}`,
    ]);
    expect(dialog.getByText("3 fichiers à modifier · 1 champ")).toBeTruthy();
    // Each of them has an artist: none is left out.
    await app.user.click(dialog.getByRole("button", { name: "Artiste → artiste de l'album" }));
    const copy = panel(app, dialog, "Artiste → artiste de l'album");
    expect(copy.getByText("L'artiste de 3 morceaux devient l'artiste de leur album.")).toBeTruthy();
    await app.user.click(copy.getByRole("button", { name: "Fermer" }));

    await app.user.type(
      dialog.getByRole("textbox", { name: "Genre" }),
      "{Control>}a{/Control}Bebop",
    );
    expect(dialog.getByText("3 fichiers à modifier · 2 champs")).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Enregistrer" }));
    expect(await app.screen.findByText("Tags enregistrés : 3 fichiers modifiés.")).toBeTruthy();
    expect(written(calls, rows)).toEqual([
      ["So What", { genre: "Bebop", track: "4" }],
      ["Freddie Freeloader", { genre: "Bebop", track: "5" }],
      ["Blue in Green", { genre: "Bebop", track: "6" }],
    ]);
  });

  it("sets the case and the spaces, and a field filled goes back as it was", async () => {
    backend({
      tracks: [
        row({ title: "so  what", artist: "miles davis", genre: "jazz" }),
        row({ title: "BLUE IN GREEN", artist: "miles davis", genre: "jazz" }),
        row({ title: "All Blues" }),
      ],
    });
    const app = await renderApp();
    await grid(app);
    // Its accessible name has one space: the row's title is found as a pattern.
    const dialog = await editorOn(app, ["so +what", "All Blues"]);
    await app.user.click(dialog.getByRole("button", { name: "Majuscules et espaces" }));
    const tool = panel(app, dialog, "Majuscules et espaces");
    expect(document.activeElement).toBe(tool.getByRole("checkbox", { name: "Titre" }));
    expect(tool.getByText("6 valeurs changées, par exemple :")).toBeTruthy();
    // Four examples at most, each value once.
    expect(tool.getByRole("list", { name: "Exemples" }).textContent).toBe(
      "« so  what » → « So What »« BLUE IN GREEN » → « Blue in Green »« miles davis » → « Miles Davis »« jazz » → « Jazz »",
    );
    // The titles alone, from here on.
    await app.user.click(tool.getByRole("checkbox", { name: "Artiste" }));
    await app.user.click(tool.getByRole("checkbox", { name: "Genre" }));
    expect(tool.getByText("2 valeurs changées, par exemple :")).toBeTruthy();
    await app.user.click(tool.getByRole("radio", { name: "Les espaces seulement" }));
    expect(tool.getByText("1 valeur changée, par exemple :")).toBeTruthy();
    await app.user.click(tool.getByRole("checkbox", { name: "Titre" }));
    expect(tool.getByText("Rien à changer : les valeurs sont déjà écrites ainsi.")).toBeTruthy();
    expect(tool.getByRole("button", { name: "Appliquer" })).toHaveProperty("disabled", true);
    await app.user.click(tool.getByRole("checkbox", { name: "Titre" }));
    await app.user.click(tool.getByRole("radio", { name: "Une majuscule à chaque mot" }));
    await app.user.click(tool.getByRole("button", { name: "Appliquer" }));

    // Only the titles change: the other fields are left untouched.
    expect(dialog.queryByText("Artiste · modifié")).toBeNull();
    const title = dialog.getByRole<HTMLInputElement>("textbox", { name: /^Titre/ });
    expect(title.placeholder).toBe("(valeur par fichier)");
    expect(dialog.getByText("2 fichiers à modifier · 1 champ")).toBeTruthy();
    const detail = app.within(dialog.getByRole("table", { name: "Détail par fichier" }));
    expect(detail.getAllByRole("row")).toHaveLength(3);

    await app.user.click(dialog.getByRole("button", { name: "Ne pas modifier : Titre" }));
    expect(title.placeholder).toBe("(valeurs multiples)");
    expect(title.readOnly).toBe(false);
    expect(dialog.queryByRole("table", { name: "Détail par fichier" })).toBeNull();
    expect(dialog.getByRole("button", { name: "Enregistrer" })).toHaveProperty("disabled", true);

    // Escape closes the tool, then the editor.
    await app.user.click(dialog.getByRole("button", { name: "Majuscules et espaces" }));
    await app.user.keyboard("{Escape}");
    expect(dialog.queryByRole("group", { name: "Majuscules et espaces" })).toBeNull();
    expect(app.screen.getByRole("dialog", { name: "Modifier les tags" })).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Majuscules et espaces" }));
    await app.user.click(
      panel(app, dialog, "Majuscules et espaces").getByRole("button", { name: "Fermer" }),
    );
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("copies the artist to the album's, its guests left out or kept", async () => {
    const rows = [
      row({ title: "So What", artist: "Miles Davis feat. John Coltrane", albumArtist: null }),
      row({ title: "Freddie Freeloader", artist: "Miles Davis", albumArtist: null }),
      row({ title: "Blue in Green", artist: null, albumArtist: null }),
    ];
    const { calls } = backend({ tracks: rows, overrides: writes(2) });
    const app = await renderApp();
    await grid(app);
    let dialog = await editorOn(app, ["Blue in Green"]);
    await app.user.click(dialog.getByRole("button", { name: "Artiste → artiste de l'album" }));
    let tool = panel(app, dialog, "Artiste → artiste de l'album");
    expect(tool.getByText("Aucun de ces morceaux n'a d'artiste à copier.")).toBeTruthy();
    expect(tool.getByRole("button", { name: "Appliquer" })).toHaveProperty("disabled", true);
    await app.user.click(tool.getByRole("button", { name: "Fermer" }));
    await app.user.click(dialog.getByRole("button", { name: "Numéroter les pistes" }));
    expect(
      panel(app, dialog, "Numéroter les pistes").getByText("Le morceau reçoit le n° 1."),
    ).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Fermer" }));
    await app.user.click(dialog.getByRole("button", { name: "Depuis le nom du fichier" }));
    const names = panel(app, dialog, "Depuis le nom du fichier");
    await app.user.clear(names.getByRole("textbox", { name: "Modèle" }));
    await app.user.paste("{titre}");
    expect(names.getByText("1 morceau suit ce modèle.")).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));

    // In the albums' order: by artist, the one without last.
    dialog = await editorOn(app, ["Freddie Freeloader", "Blue in Green"]);
    await app.user.click(dialog.getByRole("button", { name: "Artiste → artiste de l'album" }));
    tool = panel(app, dialog, "Artiste → artiste de l'album");
    expect(
      tool.getByText(
        "L'artiste de 2 morceaux sur 3 devient l'artiste de leur album. 1 morceau sans artiste garde le sien.",
      ),
    ).toBeTruthy();
    await app.user.click(tool.getByRole("button", { name: "Appliquer" }));
    // The same for each track that has one: typed, the third left as it is.
    const albumArtist = dialog.getByRole<HTMLInputElement>("textbox", {
      name: /^Artiste de l'album/,
    });
    expect(albumArtist.placeholder).toBe("(valeur par fichier)");
    expect(dialog.getByText("2 fichiers à modifier · 1 champ")).toBeTruthy();

    await app.user.click(dialog.getByRole("button", { name: "Artiste → artiste de l'album" }));
    tool = panel(app, dialog, "Artiste → artiste de l'album");
    await app.user.click(tool.getByRole("checkbox", { name: /^Garder les invités/ }));
    await app.user.click(tool.getByRole("button", { name: "Appliquer" }));
    await app.user.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await app.screen.findByText(/^Tags enregistrés : /);
    expect(written(calls, rows)).toEqual([
      ["Freddie Freeloader", { albumArtist: "Miles Davis" }],
      ["So What", { albumArtist: "Miles Davis feat. John Coltrane" }],
    ]);
  });

  it("reads the fields in the files' names, with a preview file by file", async () => {
    const rows = [
      row({ title: "Track 1", file: "01 - So What.flac" }),
      row({ title: "Track 2", file: "02_-_Freddie_Freeloader.flac" }),
      // Track 0: no tag holds it, the title is read all the same.
      row({ title: "Track 3", file: "00 - Blue in Green.flac" }),
    ];
    const { calls } = backend({ tracks: rows, overrides: writes(3) });
    const app = await renderApp();
    await grid(app);
    const dialog = await editorOn(app, ["Track 1", "Track 3"]);
    await app.user.click(dialog.getByRole("button", { name: "Depuis le nom du fichier" }));
    const tool = panel(app, dialog, "Depuis le nom du fichier");
    const template = tool.getByRole<HTMLInputElement>("textbox", { name: "Modèle" });
    expect([template.value, document.activeElement === template]).toEqual([
      "{piste} - {titre}",
      true,
    ]);
    expect(tool.getByText("3 morceaux suivent ce modèle.")).toBeTruthy();
    const preview = () =>
      app
        .within(tool.getByRole("table", { name: "Aperçu" }))
        .getAllByRole("row")
        .map((r) => r.textContent);
    expect(preview()).toEqual([
      "FichierN° de pisteTitre",
      "01 - So What.flac1So What",
      "02_-_Freddie_Freeloader.flac2Freddie Freeloader",
      "00 - Blue in Green.flac—Blue in Green",
    ]);
    await app.user.click(tool.getByRole("checkbox", { name: /traits bas/ }));
    expect(tool.getByText("2 morceaux sur 3 suivent ce modèle.")).toBeTruthy();
    await app.user.click(tool.getByRole("checkbox", { name: /traits bas/ }));

    await app.user.clear(template);
    await app.user.paste("{piste} - {inconnu}");
    expect(tool.getByText("Champ inconnu : {inconnu}.")).toBeTruthy();
    expect(template.getAttribute("aria-invalid")).toBe("true");
    expect(tool.queryByRole("table", { name: "Aperçu" })).toBeNull();
    expect(tool.getByRole("button", { name: "Appliquer" })).toHaveProperty("disabled", true);
    // More folders than the paths have: the whole path shown, nothing read.
    await app.user.clear(template);
    await app.user.paste(String.raw`{*}\{*}\{*}\{*}\{titre}`);
    expect(tool.getByText("Aucun nom de fichier ne suit ce modèle.")).toBeTruthy();
    expect(preview()[1]).toBe(
      String.raw`D:\Musique\Kind of Blue\01 - So What.flacne suit pas le modèle`,
    );
    expect(tool.getByRole("button", { name: "Appliquer" })).toHaveProperty("disabled", true);

    const folder = tool.getByRole("button", { name: "{album}\\{piste} - {titre}" });
    await app.user.click(folder);
    expect(folder.getAttribute("aria-pressed")).toBe("true");
    expect(preview()[1]).toBe("Kind of Blue\\01 - So What.flacKind of Blue1So What");
    await app.user.click(tool.getByRole("button", { name: "Appliquer" }));

    // The album is already theirs: only the numbers and the titles change.
    expect(dialog.queryByText("Album · modifié")).toBeNull();
    expect(dialog.getByText("3 fichiers à modifier · 2 champs")).toBeTruthy();
    await app.user.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await app.screen.findByText(/^Tags enregistrés : /);
    expect(written(calls, rows)).toEqual([
      ["Track 1", { track: "1", title: "So What" }],
      ["Track 2", { track: "2", title: "Freddie Freeloader" }],
      ["Track 3", { title: "Blue in Green" }],
    ]);
  });

  it("shows each file's changes, and the values a tool leaves", async () => {
    backend({
      tracks: [
        row({ title: "so what", albumArtist: null }),
        row({ title: "blue in green", artist: null, albumArtist: null }),
        row({ title: "All Blues", artist: null, albumArtist: null }),
      ],
    });
    const app = await renderApp();
    await grid(app);
    // In the albums' order: the one with an artist first.
    const dialog = await editorOn(app, ["so what", "All Blues"]);
    await app.user.click(dialog.getByRole("button", { name: "Artiste → artiste de l'album" }));
    const copy = panel(app, dialog, "Artiste → artiste de l'album");
    expect(
      copy.getByText(
        "L'artiste de 1 morceau sur 3 devient l'artiste de son album. 2 morceaux sans artiste gardent le leur.",
      ),
    ).toBeTruthy();
    await app.user.click(copy.getByRole("button", { name: "Appliquer" }));
    await app.user.click(dialog.getByRole("button", { name: "Majuscules et espaces" }));
    await app.user.click(
      panel(app, dialog, "Majuscules et espaces").getByRole("button", { name: "Appliquer" }),
    );

    // A file changed in one field shows its others as they are; one that
    // nothing changes is not listed.
    const detail = app.within(dialog.getByRole("table", { name: "Détail par fichier" }));
    expect(detail.getAllByRole("row").map((r) => r.textContent)).toEqual([
      "MorceauTitreArtiste de l'album",
      "so whatSo Whatavant : so whatMiles Davisavant : vide",
      "blue in greenBlue in Greenavant : blue in green—",
    ]);
    expect(dialog.getByText("2 fichiers à modifier · 2 champs")).toBeTruthy();
  });

  it("lists 200 files in detail at most, and 100 in a tool's preview", async () => {
    const rows = Array.from({ length: 201 }, (_, i) =>
      row({ title: `Take ${String(i + 1)}`, file: `${String(i + 1)} - Take.flac` }),
    );
    backend({ tracks: rows });
    const app = await renderApp();
    const table = await grid(app);
    const first = app.within(table).getAllByRole("row")[1];
    await app.user.click(first);
    await app.user.keyboard("{Control>}a{/Control}");
    const menu = await menuOn(app, first);
    await app.user.click(menu.getByRole("menuitem", { name: /^Modifier les tags/ }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));

    await app.user.click(dialog.getByRole("button", { name: "Numéroter les pistes" }));
    await app.user.click(
      panel(app, dialog, "Numéroter les pistes").getByRole("button", { name: "Appliquer" }),
    );
    const detail = app.within(dialog.getByRole("table", { name: "Détail par fichier" }));
    expect(detail.getAllByRole("row")).toHaveLength(201);
    expect(dialog.getByText("Et 1 autre.")).toBeTruthy();

    await app.user.click(dialog.getByRole("button", { name: "Depuis le nom du fichier" }));
    const tool = panel(app, dialog, "Depuis le nom du fichier");
    expect(tool.getByText("201 morceaux suivent ce modèle.")).toBeTruthy();
    const preview = app.within(tool.getByRole("table", { name: "Aperçu" }));
    expect(preview.getAllByRole("row")).toHaveLength(101);
    expect(tool.getByText("Et 101 autres.")).toBeTruthy();
  });

  it("opens on an album's tracks from its page, and Escape leaves the page there", async () => {
    backend({
      tracks: [
        row({ title: "So What" }),
        row({ title: "Freddie Freeloader" }),
        row({ title: "Blue in Green" }),
      ],
    });
    const app = await renderApp();
    await grid(app);
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[0]);
    await app.user.click(await app.screen.findByRole("button", { name: "Modifier les tags…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
    expect(dialog.getByText("3 morceaux")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(app.screen.getByRole("button", { name: "Modifier les tags…" })).toBeTruthy();

    // Nor the cover's window takes the page back.
    await app.user.click(app.screen.getByRole("button", { name: "Pochette…" }));
    await app.screen.findByRole("heading", { name: /^Pochette · / });
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(app.screen.getByRole("button", { name: "Modifier les tags…" })).toBeTruthy();
  });
});
