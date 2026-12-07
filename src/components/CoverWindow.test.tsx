// @vitest-environment jsdom
// The cover window (KAN-33) as a user meets it: an album's pictures, a new
// cover from a file, the clipboard, an image dropped or one of its pictures,
// the cover written as cover.jpg, the last change undone. The fake backend of
// the covers answers (src/dev/mockCovers.ts); some tests answer by hand.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockCovers, NOT_MINE } from "../dev/mockCovers";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { createMockOnline, NOT_MINE as NOT_ONLINE, type OnlineScenario } from "../dev/mockOnline";
import { COVER_EVENTS, type LightenReport } from "../lib/coverEdit";
import type { TagReport } from "../lib/tags";
import { fromRow, type TrackRow } from "../lib/tracks";

type Override = (args: InvokeArgs | undefined) => unknown;

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

/** A track of « Kind of Blue », its cover in its tags or not. */
function row(id: number, title: string, hasCover = true, album = "Kind of Blue"): TrackRow {
  return [
    id,
    1,
    0,
    null,
    `D:\\Musique\\${album}\\${title}.flac`,
    title,
    "Miles Davis",
    "Miles Davis",
    album,
    id,
    1,
    1959,
    "Jazz",
    "FLAC",
    300_000,
    900,
    30_000_000,
    null,
    1_700_000_000_000,
    hasCover,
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
    0,
    null,
    0,
  ];
}

const ALBUM = [
  row(1, "So What"),
  row(2, "Freddie Freeloader"),
  row(3, "Blue in Green"),
  row(4, "All Blues"),
];

function backend(rows: TrackRow[] = ALBUM, overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  const byId = new Map(rows.map((r) => [r[0], r]));
  const covers = createMockCovers((id) => byId.get(id as number), 1);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      const answer = covers.handle(cmd, args);
      if (answer === NOT_MINE) throw new Error(`no answer for ${cmd}`);
      return answer;
    },
    { shouldMockEvents: true },
  );
  return { calls, covers };
}

async function renderWindow(
  rows: TrackRow[] = ALBUM,
  title = "Kind of Blue",
  view: "pictures" | "lighten" = "pictures",
) {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { CoverWindow } = await import("./CoverWindow");
  const onWritten = vi.fn();
  const onClose = vi.fn();
  rtl.render(
    <CoverWindow
      tracks={rows.map(fromRow)}
      title={title}
      view={view}
      onWritten={onWritten}
      onClose={onClose}
    />,
  );
  const dialog = await rtl.screen.findByRole("dialog");
  return { ...rtl, user: userEvent.setup(), onWritten, onClose, dialog: rtl.within(dialog) };
}

type Window = Awaited<ReturnType<typeof renderWindow>>;

/**
 * The clipboard, set after user-event's: its setup puts a clipboard of its
 * own on the navigator.
 */
function clipboard(read: () => Promise<unknown>) {
  Object.defineProperty(window.navigator, "clipboard", { value: { read }, configurable: true });
}

/** The window back on the album's pictures. */
async function pictures(app: Window) {
  return app.within(
    await app.screen.findByRole("list", { name: "Images des pistes et du dossier" }),
  );
}

/**
 * The covers and the fake Cover Art Archive (src/dev/mockOnline.ts), the
 * search online `on` or not; « Activer et chercher » turns it on.
 */
function onlineBackend(
  options: { on?: boolean; scenario?: OnlineScenario } = {},
  overrides: Partial<Record<string, Override>> = {},
) {
  let on = options.on ?? true;
  const byId = new Map(ALBUM.map((r) => [r[0], r]));
  const rowById = (id: unknown) => byId.get(id as number);
  const covers = createMockCovers(rowById, 1);
  const unused = () => Promise.reject(new Error("no tags written here"));
  const online = createMockOnline(rowById, 1, { writeEach: unused }, () => on, options.scenario);
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      if (cmd === "settings_get") return { onlineLookup: on, scanAtLaunch: true };
      if (cmd === "settings_set") {
        on = (args as { settings: { onlineLookup: boolean } }).settings.onlineLookup;
        return null;
      }
      const looked = online.handle(cmd, args);
      if (looked !== NOT_ONLINE) return looked;
      const answer = covers.handle(cmd, args);
      if (answer === NOT_MINE) throw new Error(`no answer for ${cmd}`);
      return answer;
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

/** « Chercher en ligne… » of the window open on the album. */
async function openOnline() {
  const app = await renderWindow();
  await pictures(app);
  await app.user.click(app.dialog.getByRole("button", { name: "Chercher en ligne…" }));
  expect(app.dialog.getByRole("heading").textContent).toBe("Pochette en ligne · Kind of Blue");
  return app;
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  vi.unstubAllGlobals();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Cover window", () => {
  it("shows the album's pictures and gives every track one of them, then undoes it", async () => {
    const { calls } = backend();
    const app = await renderWindow();
    expect(app.dialog.getByRole("heading").textContent).toBe("Pochette · Kind of Blue");
    const list = await pictures(app);
    expect(
      app.dialog.getByText("Les pistes n'ont pas toutes la même pochette : 2 différentes."),
    ).toBeTruthy();
    const items = list.getAllByRole("button");
    expect(items.map((b) => b.textContent.replace(/\s+/g, " "))).toEqual([
      expect.stringMatching(/^Pochette dans 3 pistes sur 4/),
      expect.stringMatching(/^Pochette dans 1 piste sur 4/),
      expect.stringMatching(/^Dos dans 1 piste sur 4/),
      expect.stringMatching(/^Image du dossier cover.jpg/),
    ]);
    // The album's cover in large, at first.
    expect(items[0].getAttribute("aria-pressed")).toBe("true");
    expect(app.dialog.getByText(/^Pochette · 600 × 600 px .* dans 3 pistes sur 4$/)).toBeTruthy();
    await app.user.click(items[2]);
    expect(app.dialog.getByText(/^Dos · 600 × 600 px/)).toBeTruthy();
    await app.user.click(items[0]);

    await app.user.click(
      app.dialog.getByRole("button", { name: "Mettre cette image sur toutes les pistes" }),
    );
    expect(await app.dialog.findByRole("heading", { name: "Pochette enregistrée" })).toBeTruthy();
    expect(app.dialog.getByRole("status").textContent).toBe("4 fichiers modifiés");
    expect(app.onWritten).toHaveBeenCalled();
    const set = calls.find((c) => c.cmd === "cover_set")?.args as { source: unknown };
    expect(set.source).toEqual({ kind: "picture", key: "pochette-Kind of Blue" });

    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    await app.waitFor(() => {
      expect(app.dialog.getByText("Toutes les pistes ont la même pochette.")).toBeTruthy();
    });
    // Already every track's only cover: nothing to give them.
    expect(
      app.dialog.getByRole("button", { name: "Mettre cette image sur toutes les pistes" }),
    ).toHaveProperty("disabled", true);
    await app.user.click(
      app.dialog.getByRole("button", { name: "Annuler la dernière modification" }),
    );
    expect(await app.dialog.findByRole("heading", { name: "Pochettes rétablies" })).toBeTruthy();
    expect(app.dialog.queryByRole("button", { name: "Annuler cette modification" })).toBeNull();
    await app.user.click(app.dialog.getByRole("button", { name: "Fermer" }));
    expect(app.onClose).toHaveBeenCalled();
  });

  it("writes an image picked, or nothing when the dialog is closed, and undoes it from the report", async () => {
    let answer: TagReport | null = null;
    const { covers } = backend(ALBUM, {
      cover_set: () => answer,
    });
    const app = await renderWindow();
    await pictures(app);
    await app.user.click(app.dialog.getByRole("button", { name: "Choisir une image…" }));
    // Closed: back to the pictures.
    expect(await pictures(app)).toBeTruthy();
    answer = await (covers.handle("cover_set", {
      ids: [1, 2],
      source: { kind: "file" },
    }) as Promise<TagReport>);
    answer = {
      ...answer,
      written: 1,
      refused: [{ id: 2, name: "Freddie.flac", kind: "read_only" }],
      moreRefused: 2,
    };
    await app.user.click(app.dialog.getByRole("button", { name: "Choisir une image…" }));
    expect(await app.dialog.findByRole("heading", { name: "Pochette enregistrée" })).toBeTruthy();
    expect(app.dialog.getByText("fichier en lecture seule", { exact: false })).toBeTruthy();
    expect(app.dialog.getByText("Et 2 autres.")).toBeTruthy();
    await app.user.click(app.dialog.getByRole("button", { name: "Annuler cette modification" }));
    expect(await app.dialog.findByRole("heading", { name: "Pochettes rétablies" })).toBeTruthy();
  });

  it("pastes an image from the clipboard, and says when there is none", async () => {
    const { calls } = backend();
    let items: { types: string[]; getType: (t: string) => Promise<Blob> }[] = [];
    let fail: Error | null = null;
    const app = await renderWindow();
    clipboard(() => (fail ? Promise.reject(fail) : Promise.resolve(items)));
    await pictures(app);
    const paste = () => app.user.click(app.dialog.getByRole("button", { name: "Coller l'image" }));
    await paste();
    expect((await app.dialog.findByRole("alert")).textContent).toBe(
      "Le presse-papiers ne contient pas d'image.",
    );
    fail = new Error("NotAllowedError");
    await paste();
    await app.waitFor(() => {
      expect(app.dialog.getByRole("alert").textContent).toBe(
        "Kanade n'a pas pu lire le presse-papiers.",
      );
    });
    fail = null;
    items = [
      { types: ["text/plain"], getType: () => Promise.resolve(new Blob(["texte"])) },
      {
        types: ["image/png"],
        getType: () => Promise.resolve(new Blob([new Uint8Array([1, 2, 3])])),
      },
    ];
    await paste();
    expect(await app.dialog.findByRole("heading", { name: "Pochette enregistrée" })).toBeTruthy();
    const staged = calls.find((c) => c.cmd === "cover_stage")?.args;
    expect(Array.from(staged as Uint8Array)).toEqual([1, 2, 3]);
  });

  it("says why a pasted image was refused", async () => {
    backend(ALBUM, {
      cover_stage: refuse({ code: "not_a_cover" }),
    });
    const app = await renderWindow();
    clipboard(() =>
      Promise.resolve([{ types: ["image/png"], getType: () => Promise.resolve(new Blob(["x"])) }]),
    );
    await pictures(app);
    await app.user.click(app.dialog.getByRole("button", { name: "Coller l'image" }));
    expect((await app.dialog.findByRole("alert")).textContent).toContain(
      "Cette image ne peut pas servir de pochette",
    );
  });

  it("takes an image dropped on the window, or says why not", async () => {
    const { covers } = backend();
    const app = await renderWindow();
    await pictures(app);
    await emit(COVER_EVENTS.dropped, { error: { code: "not_a_cover" } });
    expect((await app.dialog.findByRole("alert")).textContent).toContain(
      "Cette image ne peut pas servir de pochette",
    );
    // The Rust side made it the cover to use.
    covers.handle("cover_stage");
    await emit(COVER_EVENTS.dropped, { error: null });
    expect(await app.dialog.findByRole("heading", { name: "Pochette enregistrée" })).toBeTruthy();
    // Gone meanwhile: said.
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    await emit(COVER_EVENTS.dropped, { error: null });
    expect(await app.dialog.findByRole("heading", { name: "Pochette non écrite" })).toBeTruthy();
    expect(app.dialog.getByRole("alert").textContent).toBe(
      "Aucune image à utiliser : dépose-la de nouveau, ou colle-la.",
    );
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    expect(await pictures(app)).toBeTruthy();
  });

  it("extracts the cover as cover.jpg, or says why not", async () => {
    let fail = false;
    const { covers } = backend(ALBUM, {
      cover_extract: (args) =>
        fail ? refuse({ code: "covers_busy" })() : covers.handle("cover_extract", args),
    });
    const app = await renderWindow();
    await pictures(app);
    await app.user.click(app.dialog.getByRole("button", { name: "Extraire en cover.jpg" }));
    expect(await app.dialog.findByRole("heading", { name: "Extraction" })).toBeTruthy();
    expect(app.dialog.getByText(/« Kind of Blue »/)).toBeTruthy();
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    fail = true;
    await app.user.click(await app.dialog.findByRole("button", { name: "Extraire en cover.jpg" }));
    expect(await app.dialog.findByRole("heading", { name: "Extraction impossible" })).toBeTruthy();
  });

  it("offers the folder's image, and nothing to extract without a cover", async () => {
    // « Arrival » has a cover.jpg in its folder, and no cover in its tags.
    const arrival = [row(7, "Dancing Queen", false, "Arrival"), row(8, "Money", false, "Arrival")];
    const { calls } = backend(arrival);
    const app = await renderWindow(arrival, "Arrival");
    const list = await pictures(app);
    expect(app.dialog.getByText("Aucune piste n'a de pochette.")).toBeTruthy();
    expect(app.dialog.getByRole("button", { name: "Extraire en cover.jpg" })).toHaveProperty(
      "disabled",
      true,
    );
    await app.user.click(list.getByRole("button", { name: /Image du dossier cover\.jpg/ }));
    expect(app.dialog.getByText(/^Image du dossier : cover\.jpg · 1 400 × 1 400 px/)).toBeTruthy();
    await app.user.click(
      app.dialog.getByRole("button", { name: "Mettre l'image du dossier dans les pistes" }),
    );
    expect(await app.dialog.findByRole("heading", { name: "Pochette enregistrée" })).toBeTruthy();
    expect(calls.find((c) => c.cmd === "cover_set")?.args).toMatchObject({
      source: { kind: "picture", key: "folder" },
    });
  });

  it("says when the pictures cannot be read, and draws none it did not get", async () => {
    backend(ALBUM, {
      cover_pictures: refuse({ code: "database", message: "locked" }),
    });
    const app = await renderWindow();
    expect((await app.dialog.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : locked",
    );
    expect(app.dialog.queryByText("Lecture des images…")).toBeNull();
    app.cleanup();

    const empty = [row(9, "Seul", false, "Sans pochette")];
    backend(empty, {
      cover_picture: () => new Uint8Array(0),
      cover_pictures: () => ({ tracks: 1, read: 1, without: 1, pictures: [], folder: null }),
      cover_last: refuse({ code: "database", message: "locked" }),
    });
    const none = await renderWindow(empty, "Seul");
    expect(await none.dialog.findByText("Aucune piste n'a de pochette.")).toBeTruthy();
    expect(none.dialog.getByRole("img", { name: "Aucune image" })).toBeTruthy();
    expect(none.dialog.queryByRole("list")).toBeNull();
  });

  it("draws no thumbnail it could not read, nor one that comes once closed", async () => {
    let late: (bytes: Uint8Array) => void = () => undefined;
    backend(ALBUM, {
      cover_picture: (args) =>
        (args as { size: string }).size === "large"
          ? refuse({ code: "track_not_found" })()
          : new Promise((resolve) => {
              late = resolve;
            }),
    });
    const app = await renderWindow();
    await pictures(app);
    await app.waitFor(() => {
      expect(app.dialog.getAllByRole("img").length).toBeGreaterThan(0);
    });
    expect(app.dialog.queryAllByRole("img").every((img) => img.tagName === "SPAN")).toBe(true);
    app.cleanup();
    late(new TextEncoder().encode("<svg/>"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("can be stopped while it writes, closes on Escape, and keeps Tab inside", async () => {
    let finish: (report: TagReport) => void = () => undefined;
    const { calls } = backend(ALBUM, {
      cover_set: () =>
        new Promise<TagReport>((resolve) => {
          finish = resolve;
        }),
      cover_cancel: () => Promise.reject(new Error("gone")),
    });
    const app = await renderWindow();
    await pictures(app);
    // Tab and Shift+Tab go round the buttons.
    await app.waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Choisir une image…");
    });
    const buttons = app.dialog.getAllByRole("button");
    buttons[buttons.length - 1].focus();
    await app.user.keyboard("{Tab}");
    expect(document.activeElement).toBe(buttons[0]);
    await app.user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("{Tab}");
    expect(document.activeElement).toBe(buttons[0]);

    await app.user.click(app.dialog.getByRole("button", { name: "Choisir une image…" }));
    expect(await app.dialog.findByText("Préparation…")).toBeTruthy();
    await emit(COVER_EVENTS.progress, { done: 1, total: 4 });
    expect(await app.dialog.findByText("1 sur 4 fichiers")).toBeTruthy();
    // Escape does not close it while it writes.
    await app.user.keyboard("{Escape}");
    expect(app.onClose).not.toHaveBeenCalled();
    await app.user.click(app.dialog.getByRole("button", { name: "Arrêter" }));
    expect(calls.some((c) => c.cmd === "cover_cancel")).toBe(true);
    finish({ written: 1, unchanged: 0, refused: [], moreRefused: 0, cancelled: true });
    expect(await app.dialog.findByRole("status")).toBeTruthy();
    expect(app.dialog.getByRole("status").textContent).toBe("Arrêté : 1 fichier modifié");
    await app.user.keyboard("a{Escape}");
    expect(app.onClose).toHaveBeenCalled();
  });

  it("says why a cover was not written", async () => {
    backend(ALBUM, { cover_undo: refuse({ code: "no_cover_change" }) });
    const app = await renderWindow();
    await pictures(app);
    // The undo, offered by an earlier change: none left.
    await emit(COVER_EVENTS.progress, { done: 0, total: 1 });
    await app.user.click(app.dialog.getByRole("button", { name: "Choisir une image…" }));
    await app.user.click(
      await app.dialog.findByRole("button", { name: "Annuler cette modification" }),
    );
    expect(await app.dialog.findByRole("heading", { name: "Pochette non écrite" })).toBeTruthy();
    expect(app.dialog.getByRole("alert").textContent).toBe(
      "Aucune modification des pochettes à annuler.",
    );
  });
});

/** « Birth of the Cool »: its fake covers are of 1 600 px and 1,85 Mo (mockHealth.ts). */
const HEAVY = [
  row(11, "Move", true, "Birth of the Cool"),
  row(12, "Jeru", true, "Birth of the Cool"),
  row(13, "Godchild", true, "Birth of the Cool"),
];

/** The estimate's lines, once read. */
async function estimate(app: Window, first: RegExp) {
  return app.dialog.findByText(first, undefined, { timeout: 3000 });
}

describe("Lighter covers (KAN-58)", () => {
  it("estimates the room won, makes the covers lighter, says the room measured, and undoes it", async () => {
    const { calls } = backend(HEAVY);
    const app = await renderWindow(HEAVY, "Birth of the Cool", "lighten");
    expect(app.dialog.getByRole("heading").textContent).toBe(
      "Alléger les pochettes · Birth of the Cool",
    );
    const shrink = app.dialog.getByRole("checkbox", {
      name: "Réduire les images plus grandes que",
    });
    expect(document.activeElement).toBe(shrink);
    expect(app.dialog.getByRole("combobox", { name: "Plus grand côté" })).toHaveProperty(
      "value",
      "1200",
    );
    expect(app.dialog.getByText("Lecture des fichiers…")).toBeTruthy();
    expect(await estimate(app, /^3 fichiers à modifier : 3 images réduites\.$/)).toBeTruthy();
    expect(
      app.dialog.getByText(/^Environ [\d,]+ Mo gagnés : leurs images passent de/),
    ).toBeTruthy();
    // Nothing read of the pictures: the window opened on making them lighter.
    expect(calls.some((c) => c.cmd === "cover_pictures")).toBe(false);

    await app.user.click(app.dialog.getByRole("button", { name: "Alléger 3 fichiers" }));
    expect(await app.dialog.findByRole("heading", { name: "Pochettes allégées" })).toBeTruthy();
    expect(app.dialog.getByRole("status").textContent).toBe("3 fichiers modifiés");
    expect(
      app.dialog.getByText(/^Place gagnée : [\d,]+ Mo \(de 85,8 Mo à [\d,]+ Mo\)\.$/),
    ).toBeTruthy();
    expect(app.onWritten).toHaveBeenCalled();
    const sent = calls.find((c) => c.cmd === "cover_lighten")?.args;
    expect(sent).toEqual({ ids: [11, 12, 13], options: { shrink: 1200, strip: "none" } });

    // Back on the pictures: the covers are lighter, the undo says what it undoes.
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à l'allègement" }));
    expect(
      await estimate(app, /^Rien à alléger : les images sont déjà assez petites\.$/),
    ).toBeTruthy();
    expect(app.dialog.getByRole("button", { name: "Alléger" })).toHaveProperty("disabled", true);
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    await pictures(app);
    expect(app.dialog.getByText(/^Pochette · 1 200 × 1 200 px · 154,7 Ko/)).toBeTruthy();
    await app.user.click(app.dialog.getByRole("button", { name: "Annuler le dernier allègement" }));
    expect(await app.dialog.findByRole("heading", { name: "Pochettes rétablies" })).toBeTruthy();
    expect(app.dialog.getByRole("status").textContent).toBe("3 fichiers rétablis");
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    await pictures(app);
    expect(app.dialog.getByText(/^Pochette · 1 600 × 1 600 px · 1,8 Mo/)).toBeTruthy();
    // And from the pictures, back to making them lighter.
    await app.user.click(app.dialog.getByRole("button", { name: "Alléger les pochettes…" }));
    expect(await estimate(app, /^3 fichiers à modifier/)).toBeTruthy();
    app.cleanup();
    expect(calls[calls.length - 1].cmd).toBe("cover_lighten_stop");
  });

  it("takes out the other pictures, or all of them, and needs something to do", async () => {
    const { calls } = backend();
    const app = await renderWindow(ALBUM, "Kind of Blue", "lighten");
    expect(
      await estimate(app, /^Rien à alléger : les images sont déjà assez petites\.$/),
    ).toBeTruthy();
    await app.user.click(
      app.dialog.getByRole("radio", { name: "Toutes sauf la pochette (dos, livret, disque…)" }),
    );
    expect(await estimate(app, /^1 fichier à modifier : 1 image retirée\.$/)).toBeTruthy();
    expect(app.dialog.getByText("3 fichiers sont déjà légers.")).toBeTruthy();
    await app.user.click(app.dialog.getByRole("radio", { name: "Toutes, la pochette aussi" }));
    expect(
      app.dialog.getByText("Les fichiers n'auront plus de pochette dans leurs tags."),
    ).toBeTruthy();
    expect(await estimate(app, /^4 fichiers à modifier : 5 images retirées\.$/)).toBeTruthy();
    await app.user.selectOptions(
      app.dialog.getByRole("combobox", { name: "Plus grand côté" }),
      "800",
    );
    await estimate(app, /^4 fichiers à modifier/);
    await app.waitFor(() => {
      const asked = calls.filter((c) => c.cmd === "cover_lighten_preview");
      expect(asked[asked.length - 1].args).toEqual({
        ids: [1, 2, 3, 4],
        options: { shrink: 800, strip: "all" },
      });
    });
    // Nothing chosen: nothing asked.
    const asked = calls.length;
    await app.user.click(
      app.dialog.getByRole("checkbox", { name: "Réduire les images plus grandes que" }),
    );
    expect(app.dialog.getByRole("combobox", { name: "Plus grand côté" })).toHaveProperty(
      "disabled",
      true,
    );
    await app.user.click(app.dialog.getByRole("radio", { name: "Aucune" }));
    expect(app.dialog.getByText("Choisis une taille, ou des images à retirer.")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(calls.slice(asked).some((c) => c.cmd === "cover_lighten_preview")).toBe(false);
    await app.user.click(
      app.dialog.getByRole("checkbox", { name: "Réduire les images plus grandes que" }),
    );
    expect(await estimate(app, /^Rien à alléger/)).toBeTruthy();
    expect(app.dialog.getByRole("combobox", { name: "Plus grand côté" })).toHaveProperty(
      "value",
      "1200",
    );
    await app.user.click(app.dialog.getByRole("button", { name: "Fermer" }));
    expect(app.onClose).toHaveBeenCalled();
  });

  it("shows where the estimate stands, and only its last answer", async () => {
    const answers: ((preview: unknown) => void)[] = [];
    const failures: ((error: unknown) => void)[] = [];
    const preview = (files: number) => ({
      tracks: 4,
      files,
      shrunk: files,
      removed: 0,
      bytesBefore: 4_000_000,
      bytesAfter: 1_000_000,
      unchanged: 4 - files,
      left: 1,
    });
    backend(ALBUM, {
      cover_lighten_preview: () =>
        new Promise((resolve, reject) => {
          answers.push(resolve);
          failures.push(reject);
        }),
    });
    const app = await renderWindow(ALBUM, "Kind of Blue", "lighten");
    await app.waitFor(() => {
      expect(answers.length).toBe(1);
    });
    await app.act(() => emit(COVER_EVENTS.lightenProgress, { done: 2, total: 4 }));
    expect(app.dialog.getByText("Lecture des fichiers : 2 sur 4")).toBeTruthy();
    expect(app.dialog.getByRole("progressbar", { name: "Fichiers lus" })).toHaveProperty(
      "value",
      2,
    );
    await app.user.click(app.dialog.getByRole("radio", { name: "Toutes, la pochette aussi" }));
    await app.waitFor(() => {
      expect(answers.length).toBe(2);
    });
    await app.user.click(
      app.dialog.getByRole("radio", { name: "Toutes sauf la pochette (dos, livret, disque…)" }),
    );
    await app.waitFor(() => {
      expect(answers.length).toBe(3);
    });
    // The first two answer late: neither shown, nor the failure.
    app.act(() => {
      answers[0](preview(1));
      failures[1]({ code: "covers_busy" });
    });
    await app.act(() => emit(COVER_EVENTS.lightenProgress, { done: 1, total: 4 }));
    expect(app.dialog.queryByText(/fichier à modifier/)).toBeNull();
    expect(app.dialog.queryByRole("alert")).toBeNull();
    app.act(() => {
      answers[2](preview(2));
    });
    expect(await estimate(app, /^2 fichiers à modifier : 2 images réduites\.$/)).toBeTruthy();
    expect(app.dialog.getByText("2 fichiers sont déjà légers.")).toBeTruthy();
    expect(
      app.dialog.getByText(
        "1 fichier ne peut pas être modifié : introuvable, illisible, en lecture seule ou seulement sur OneDrive.",
      ),
    ).toBeTruthy();
    // Progress heard once read is not shown.
    await app.act(() => emit(COVER_EVENTS.lightenProgress, { done: 3, total: 4 }));
    expect(app.dialog.queryByText("Lecture des fichiers : 3 sur 4")).toBeNull();
    // A newer estimate refused: said.
    // An estimate stopped answers none: still reading.
    await app.user.click(app.dialog.getByRole("radio", { name: "Aucune" }));
    await app.waitFor(() => {
      expect(answers.length).toBe(4);
    });
    app.act(() => {
      answers[3](null);
    });
    expect(await app.dialog.findByText("Lecture des fichiers…")).toBeTruthy();
    // A newer estimate refused: said.
    await app.user.click(app.dialog.getByRole("radio", { name: "Toutes, la pochette aussi" }));
    await app.waitFor(() => {
      expect(answers.length).toBe(5);
    });
    app.act(() => {
      failures[4]({ code: "invalid_lighten" });
    });
    expect((await app.dialog.findByRole("alert")).textContent).toBe(
      "Choisis une taille proposée, ou des images à retirer.",
    );
  });

  it("says why the covers were not made lighter", async () => {
    backend(HEAVY, {
      cover_lighten: refuse({ code: "covers_busy" }),
      cover_lighten_stop: refuse({ code: "covers_busy" }),
    });
    const app = await renderWindow(HEAVY, "Birth of the Cool", "lighten");
    await estimate(app, /^3 fichiers à modifier/);
    await app.user.click(app.dialog.getByRole("button", { name: "Alléger 3 fichiers" }));
    expect(await app.dialog.findByRole("heading", { name: "Pochettes non allégées" })).toBeTruthy();
    expect(app.dialog.getByRole("alert").textContent).toMatch(/déjà en cours d'écriture/);
    expect(app.onWritten).not.toHaveBeenCalled();
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à l'allègement" }));
    expect(await estimate(app, /^3 fichiers à modifier/)).toBeTruthy();
    app.cleanup();
  });

  it("reads nothing again when stopped before the first file", async () => {
    const stopped: LightenReport = {
      written: 0,
      unchanged: 0,
      refused: [],
      moreRefused: 0,
      cancelled: true,
      sizeBefore: 0,
      sizeAfter: 0,
    };
    backend(HEAVY, { cover_lighten: () => Promise.resolve(stopped) });
    const app = await renderWindow(HEAVY, "Birth of the Cool", "lighten");
    await estimate(app, /^3 fichiers à modifier/);
    await app.user.click(app.dialog.getByRole("button", { name: "Alléger 3 fichiers" }));
    expect(await app.dialog.findByRole("heading", { name: "Arrêté" })).toBeTruthy();
    expect(app.onWritten).not.toHaveBeenCalled();
    app.cleanup();
  });
});

describe("Opening the cover window", () => {
  let libraries: MockLibraries | undefined;

  afterEach(() => {
    libraries?.dispose();
  });

  function app() {
    libraries = createMockLibraries({ stepMs: 5, trackScale: 0.002 });
    const mock = libraries;
    mockIPC((cmd, args) => handleMockCommand(cmd, args, { libraries: mock }), {
      shouldMockEvents: true,
    });
  }

  async function renderApp() {
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { default: App } = await import("../App");
    rtl.render(<App />);
    return { ...rtl, user: userEvent.setup() };
  }

  it("opens from an album's page and from a track's menu, and takes the images dropped", async () => {
    app();
    const page = await renderApp();
    const grid = await page.screen.findByRole("grid", { name: "Toute la musique" });
    await page.waitFor(() => {
      expect(page.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
    });
    const rows = page.within(grid).getAllByRole("row").slice(1);
    // No cover window: an image dropped says where to drop it.
    await emit(COVER_EVENTS.dropped, { error: null });
    expect(await page.screen.findByText(/ouvre « Pochette… » sur un album/)).toBeTruthy();
    await emit(COVER_EVENTS.dropped, { error: { code: "not_a_cover" } });
    expect(await page.screen.findByText(/Cette image ne peut pas servir de pochette/)).toBeTruthy();
    // An image, no cover window open: said where it goes.
    const image = { paths: [String.raw`C:\Images\pochette.jpg`], position: { x: 0, y: 0 } };
    await page.act(() => emit("tauri://drag-enter", image));
    expect(
      await page.screen.findByText(
        "Une image devient une pochette : ouvre d'abord « Pochette… » sur un album",
      ),
    ).toBeTruthy();
    await page.act(() => emit("tauri://drag-leave"));

    await page.user.click(rows[0]);
    await page.user.keyboard("{Shift>}");
    await page.user.click(rows[1]);
    await page.user.keyboard("{/Shift}");
    await page.user.pointer({ keys: "[MouseRight]", target: rows[1] });
    await page.user.click(page.screen.getByRole("menuitem", { name: "Pochette…" }));
    expect((await page.screen.findByRole("heading", { name: /^Pochette · / })).textContent).toBe(
      "Pochette · 2 morceaux",
    );
    // Open: an image dropped is for it, not for the drop zone.
    await emit(COVER_EVENTS.dropped, { error: { code: "no_staged_cover" } });
    expect(
      await page.within(page.screen.getByRole("dialog")).findByText(/Aucune image à utiliser/),
    ).toBeTruthy();
    // Open: an image dragged over the window is for it.
    await page.act(() => emit("tauri://drag-enter", image));
    expect(await page.screen.findByText("Dépose l'image pour en faire la pochette")).toBeTruthy();
    await page.act(() => emit("tauri://drag-drop", image));
    await page.user.click(
      page.within(page.screen.getByRole("dialog")).getByRole("button", { name: "Fermer" }),
    );

    await page.user.pointer({ keys: "[MouseRight]", target: rows[3] });
    await page.user.click(page.screen.getByRole("menuitem", { name: "Pochette…" }));
    const title = rows[3].querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
    expect((await page.screen.findByRole("heading", { name: /^Pochette · / })).textContent).toBe(
      `Pochette · ${title}`,
    );
    await page.user.keyboard("{Escape}");

    await page.user.click(page.screen.getByRole("tab", { name: "Albums" }));
    const albums = await page.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    const tile = (await page.within(albums).findAllByRole("option"))[1];
    await page.user.click(tile);
    await page.user.click(await page.screen.findByRole("button", { name: "Pochette…" }));
    const heading = await page.screen.findByRole("heading", { name: /^Pochette · / });
    expect(heading.textContent).toBe(
      `Pochette · ${page.within(page.screen.getByRole("main")).getByRole("heading", { level: 2, name: /^(?!Pochette)/ }).textContent}`,
    );
  });
  it("opens on making the covers lighter from a track's menu and an artist's page (KAN-58)", async () => {
    app();
    const page = await renderApp();
    const grid = await page.screen.findByRole("grid", { name: "Toute la musique" });
    await page.waitFor(() => {
      expect(page.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
    });
    const rows = page.within(grid).getAllByRole("row").slice(1);
    await page.user.click(rows[0]);
    await page.user.keyboard("{Shift>}");
    await page.user.click(rows[2]);
    await page.user.keyboard("{/Shift}");
    await page.user.pointer({ keys: "[MouseRight]", target: rows[2] });
    await page.user.click(page.screen.getByRole("menuitem", { name: "Alléger les pochettes…" }));
    expect(
      (await page.screen.findByRole("heading", { name: /^Alléger les pochettes · / })).textContent,
    ).toBe("Alléger les pochettes · 3 morceaux");
    await page.user.keyboard("{Escape}");
    // One track: its title.
    await page.user.click(rows[3]);
    await page.user.pointer({ keys: "[MouseRight]", target: rows[3] });
    await page.user.click(page.screen.getByRole("menuitem", { name: "Alléger les pochettes…" }));
    const title = rows[3].querySelector("[role=gridcell]")?.firstChild?.textContent ?? "";
    expect(
      (await page.screen.findByRole("heading", { name: /^Alléger les pochettes · / })).textContent,
    ).toBe(`Alléger les pochettes · ${title}`);
    await page.user.keyboard("{Escape}");

    await page.user.click(page.screen.getByRole("tab", { name: "Artistes" }));
    const artists = await page.screen.findByRole("listbox", { name: /^Artistes/ });
    await page.user.click((await page.within(artists).findAllByRole("option"))[0]);
    await page.screen.findByRole("button", { name: "‹ Artistes" });
    const name = document.getElementById("artist-heading")?.textContent;
    await page.user.click(page.screen.getByRole("button", { name: "Alléger les pochettes…" }));
    expect(
      (await page.screen.findByRole("heading", { name: /^Alléger les pochettes · / })).textContent,
    ).toBe(`Alléger les pochettes · ${name}`);
  });
});

describe("Covers found online", () => {
  it("says what would leave first, then shows the editions' images and writes the one picked", async () => {
    const { calls } = onlineBackend({ on: false });
    const app = await openOnline();
    expect(await app.dialog.findByText(/^Kanade envoie à MusicBrainz/)).toBeTruthy();
    expect(app.dialog.getByText(/Cover Art Archive \(coverartarchive.org\)/)).toBeTruthy();
    // Nothing asked of the network but the search, refused.
    expect(calls.filter((c) => c.cmd.startsWith("cover_online")).map((c) => c.cmd)).toEqual([
      "cover_online_search",
    ]);
    await app.user.click(app.dialog.getByRole("button", { name: "Activer et chercher" }));
    expect(calls.find((c) => c.cmd === "settings_set")?.args).toEqual({
      settings: { onlineLookup: true, scanAtLaunch: true },
    });

    // The editions with images (not the bootleg), the first one's front cover picked.
    const edition = await app.dialog.findByRole("combobox", { name: "Édition" });
    const options = app.within(edition).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^Kind of Blue · 1959-08-17 · US · CD · 4 pistes · 3 images$/),
      expect.stringMatching(/^Kind of Blue \(Legacy Edition\) · .* · 6 images$/),
    ]);
    expect(document.activeElement).toBe(edition);
    const list = app.within(await app.dialog.findByRole("list", { name: "Images de l'édition" }));
    const images = list.getAllByRole("button");
    expect(images.map((b) => b.textContent)).toEqual(["Pochette", "Dos", "DisqueCD"]);
    expect(images[0].getAttribute("aria-pressed")).toBe("true");
    expect(await app.dialog.findByText(/^Pochette · 1 200 × 1 200 px · /)).toBeTruthy();
    await app.user.click(images[1]);
    expect(await app.dialog.findByText(/^Dos · 500 × 500 px · /)).toBeTruthy();

    // Another edition: its images, its front cover picked.
    await app.user.selectOptions(edition, options[1]);
    const legacy = "00000002-0000-4000-8000-000000000000";
    expect(await app.dialog.findByText(/^Pochette · Digipak · 1 200 × 1 200 px/)).toBeTruthy();
    expect(
      app
        .within(app.dialog.getByRole("list", { name: "Images de l'édition" }))
        .getAllByRole("button"),
    ).toHaveLength(6);
    await app.user.click(
      app.dialog.getByRole("button", { name: "Mettre cette image sur toutes les pistes" }),
    );
    expect(await app.dialog.findByRole("heading", { name: "Pochette enregistrée" })).toBeTruthy();
    expect(app.onWritten).toHaveBeenCalled();
    const set = calls.find((c) => c.cmd === "cover_set")?.args as { source: unknown };
    expect(set.source).toEqual({ kind: "online", release: legacy, image: "201" });

    // Back to the tracks' pictures, the new cover on them.
    await app.user.click(app.dialog.getByRole("button", { name: "Retour à la pochette" }));
    const after = await pictures(app);
    expect(after.getAllByRole("button")[0].textContent).toMatch(/^Pochette dans les 4 pistes/);
  });

  it("says when nothing is found or the network fails, and goes back", async () => {
    onlineBackend({ scenario: "offline" });
    let app = await openOnline();
    expect((await app.dialog.findByRole("alert")).textContent).toMatch(
      /connexion|réseau|Internet/i,
    );
    await app.user.click(app.dialog.getByRole("button", { name: "Réessayer" }));
    expect(await app.dialog.findByRole("alert")).toBeTruthy();
    await app.user.click(app.dialog.getByRole("button", { name: "Retour" }));
    expect(await pictures(app)).toBeTruthy();
    app.cleanup();
    clearMocks();

    // The setting not saved: said, nothing searched.
    onlineBackend(
      { on: false },
      { settings_set: refuse({ code: "database", message: "base verrouillée" }) },
    );
    app = await openOnline();
    await app.user.click(await app.dialog.findByRole("button", { name: "Activer et chercher" }));
    expect((await app.dialog.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : base verrouillée",
    );
    app.cleanup();
    clearMocks();

    onlineBackend({ scenario: "none" });
    app = await openOnline();
    expect(
      await app.dialog.findByText(/^Cover Art Archive n'a d'image d'aucune édition/),
    ).toBeTruthy();
    await app.user.click(app.dialog.getByRole("button", { name: "Retour" }));
    expect(await pictures(app)).toBeTruthy();
  });

  it("says why an edition's images, or the image picked, could not be had", async () => {
    let refusing = true;
    onlineBackend(
      {},
      {
        cover_online_images: () => {
          if (refusing) return refuse({ code: "online", error: { kind: "timed_out" } })();
          return Promise.resolve([{ id: "101", kind: "front", comment: null }]);
        },
        cover_online_pick: refuse({ code: "not_a_cover" }),
        cover_online_view: refuse({ code: "online", error: { kind: "offline" } }),
      },
    );
    const app = await openOnline();
    expect(await app.dialog.findByRole("alert")).toBeTruthy();
    expect(app.dialog.queryByRole("list", { name: "Images de l'édition" })).toBeNull();
    refusing = false;
    const edition = app.dialog.getByRole("combobox", { name: "Édition" });
    const options = app.within(edition).getAllByRole("option");
    await app.user.selectOptions(edition, options[1]);
    expect((await app.dialog.findByRole("alert")).textContent).toMatch(
      /Cette image ne peut pas servir de pochette/,
    );
    expect(
      app.dialog.getByRole("button", { name: "Mettre cette image sur toutes les pistes" }),
    ).toHaveProperty("disabled", true);
  });

  it("keeps only the answers for the edition and the image chosen last", async () => {
    /** Answers the test gives by hand, in the order it wants. */
    interface Deferred {
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }
    const pending: Partial<Record<string, Deferred[]>> = {};
    const later = (cmd: string) => () =>
      new Promise((resolve, reject) => {
        (pending[cmd] ??= []).push({ resolve, reject });
      });
    const edition = (n: number, title: string, artist: string) => ({
      id: `e${String(n)}`,
      title,
      artist,
      date: null,
      country: null,
      status: null,
      formats: [],
      discs: 1,
      tracks: 4,
      matched: 4,
      files: 4,
      lengthGapMs: null,
      known: false,
      covers: 2,
    });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    onlineBackend(
      {},
      {
        cover_online_search: () => [
          edition(0, "", ""),
          edition(1, "Kind of Blue", "Miles Davis"),
          edition(2, "Kind of Blue", "Miles Davis"),
        ],
        cover_online_images: later("images"),
        cover_online_pick: later("pick"),
        cover_online_view: (args) => {
          const { image, size } = args as { image: string; size: string };
          if (size === "large") return svg;
          // The front cover: nothing to draw; the back: later.
          return image === "101" ? new Uint8Array() : later("view")();
        },
      },
    );
    const settle = async (cmd: string, at: number, answer: unknown, ok = true) => {
      const { resolve, reject } = await vi.waitFor(() => {
        const asked = pending[cmd]?.[at];
        if (!asked) throw new Error(`${cmd} not asked yet`);
        return asked;
      });
      await app.act(async () => {
        if (ok) resolve(answer);
        else reject(answer);
        await new Promise((done) => setTimeout(done, 0));
      });
    };
    const two = [
      { id: "101", kind: "front", comment: null },
      { id: "102", kind: "back", comment: null },
    ];
    const app = await openOnline();
    const box = await app.dialog.findByRole("combobox", { name: "Édition" });
    const options = app.within(box).getAllByRole("option");
    expect(options[0].textContent).toBe("Sans titre · 4 pistes · 2 images");
    expect(app.dialog.getByText("Sans titre : 2 images sur Cover Art Archive.")).toBeTruthy();

    // An edition left before its images came: they are not shown, nor picked.
    await app.user.selectOptions(box, options[1]);
    await settle("images", 0, two);
    expect(app.dialog.getByText("Liste des images…")).toBeTruthy();
    expect(pending.pick).toBeUndefined();
    await app.user.selectOptions(box, options[2]);
    await settle("images", 1, { code: "online", error: { kind: "offline" } }, false);
    expect(app.dialog.queryByRole("alert")).toBeNull();
    await settle("images", 2, []);
    expect(
      app.dialog.getByText("Cover Art Archive n'a plus d'image de cette édition."),
    ).toBeTruthy();

    // An image left before it came: its answer, or its refusal, changes nothing.
    await app.user.selectOptions(box, options[1]);
    await settle("images", 3, two);
    const list = app.within(app.dialog.getByRole("list", { name: "Images de l'édition" }));
    await app.user.click(list.getByRole("button", { name: "Dos" }));
    await settle("pick", 0, { width: 10, height: 10, bytes: 10 });
    expect(app.dialog.getByText("Téléchargement de l'image…")).toBeTruthy();
    await app.user.click(list.getByRole("button", { name: "Pochette" }));
    await settle("pick", 1, { code: "not_a_cover" }, false);
    expect(app.dialog.queryByRole("alert")).toBeNull();
    await settle("pick", 2, { width: 1200, height: 1200, bytes: 2048 });
    expect(app.dialog.getByText("Pochette · 1 200 × 1 200 px · 2 Ko")).toBeTruthy();
    expect(
      await app.dialog.findByRole("img", { name: /^Pochette · 1\s200 × 1\s200 px/ }),
    ).toHaveProperty("tagName", "IMG");
    // The back's small views come once it is no longer in large.
    for (const [at] of (pending.view ?? []).entries()) await settle("view", at, svg);
    expect(
      app.dialog.getByRole("button", { name: "Mettre cette image sur toutes les pistes" }),
    ).toHaveProperty("disabled", false);
  });
});
