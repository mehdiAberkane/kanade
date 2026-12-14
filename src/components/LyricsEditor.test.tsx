// @vitest-environment jsdom
// Lyrics typed or pasted in the panel (KAN-64) as a user meets it: the whole
// App and the fake lyrics of the preview, saved in a `.lrc` or in the tags.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { LIBRARY_EVENTS } from "../lib/libraries";
import type { TrackLyrics } from "../lib/lyrics";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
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
  const last = (cmd: string) => calls.filter((c) => c.cmd === cmd).slice(-1)[0]?.args;
  return { calls, last };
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

/** The rows of « Toute la musique », without its heading. */
async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

const panel = async (app: App) =>
  app.within(await app.screen.findByRole("dialog", { name: "Paroles" }));

/** The panel opened on a row, from its menu. */
async function open(app: App, row: HTMLElement) {
  await app.user.pointer({ keys: "[MouseRight]", target: row });
  await app.user.click(
    app.within(app.screen.getByRole("menu")).getByRole("menuitem", { name: "Paroles" }),
  );
  return panel(app);
}

const none: TrackLyrics = { lrc: { state: "none" }, tags: { state: "none" }, lrcVersion: null };
const lrc = (text: string, lrcVersion: string): TrackLyrics => ({
  ...none,
  lrc: { state: "text", text, encoding: null },
  lrcVersion,
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Lyrics written in the panel", () => {
  it("are added in a .lrc, then shown from there", async () => {
    let held = none;
    const { last } = backend({
      track_lyrics: () => held,
      lyrics_save: (args) => {
        held = lrc((args as { text: string }).text, "2");
        return { state: "saved", change: null };
      },
    });
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    await app.user.click(await on.findByRole("button", { name: "Ajouter des paroles…" }));
    expect(on.getByRole("heading", { name: "Ajouter des paroles" })).toBeTruthy();
    const area = on.getByRole("textbox");
    expect(document.activeElement).toBe(area);
    const save = on.getByRole<HTMLButtonElement>("button", { name: "Enregistrer" });
    expect(save.disabled).toBe(true);
    expect(on.getByRole<HTMLInputElement>("radio", { name: "Fichier .lrc" }).checked).toBe(true);
    await app.user.click(area);
    await app.user.paste("Premier vers\nSecond vers");
    expect(on.getByText("Crée un fichier .lrc à côté du morceau, du même nom.")).toBeTruthy();
    await app.user.click(save);
    expect(last("lyrics_save")).toMatchObject({
      to: "lrc",
      text: "Premier vers\nSecond vers",
      seen: null,
    });
    expect(await on.findByText("Paroles enregistrées dans le fichier .lrc.")).toBeTruthy();
    expect(on.queryByRole("textbox")).toBeNull();
    // Nothing to undo: the `.lrc` before is not kept.
    expect(on.queryByRole("button", { name: "Annuler" })).toBeNull();
  });

  it("go into the tags, shown at once, and are undone from there", async () => {
    const { last } = backend();
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    await app.user.click(await on.findByRole("button", { name: /Ajouter des paroles…|Modifier…/ }));
    await app.user.clear(on.getByRole("textbox"));
    await app.user.type(on.getByRole("textbox"), "Un vers à moi");
    await app.user.click(on.getByRole("radio", { name: "Tags du fichier" }));
    await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
    expect(await on.findByText("Paroles enregistrées dans les tags.")).toBeTruthy();
    expect(await on.findByText("Un vers à moi")).toBeTruthy();

    await app.user.click(on.getByRole("button", { name: "Annuler" }));
    expect(await on.findByText("Annulé : les tags sont comme avant.")).toBeTruthy();
    expect(typeof (last("tags_undo") as { change: unknown }).change).toBe("number");
    await app.waitFor(() => {
      expect(on.queryByText("Un vers à moi")).toBeNull();
    });
  });

  it("give way to those of the .lrc once undone in the tags", async () => {
    const before = lrc("Vers du fichier", "1");
    let held = before;
    backend({
      track_lyrics: () => held,
      lyrics_save: (args) => {
        const { text } = args as { text: string };
        held = { ...before, tags: { state: "text", text, encoding: null } };
        void emit(LIBRARY_EVENTS.changed);
        return { state: "saved", change: 3 };
      },
      tags_undo: () => {
        held = before;
        void emit(LIBRARY_EVENTS.changed);
        return { written: 1, unchanged: 0, refused: [], moreRefused: 0, cancelled: false };
      },
    });
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    await app.user.click(await on.findByRole("button", { name: "Modifier…" }));
    await app.user.type(on.getByRole("textbox"), " retouché");
    await app.user.click(on.getByRole("radio", { name: "Tags du fichier" }));
    await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
    expect(await on.findByText("Vers du fichier retouché")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Annuler" }));
    expect(await on.findByText("Vers du fichier")).toBeTruthy();
    expect(on.queryByText(/Pas de paroles/)).toBeNull();
  });

  it("leave the tags when blank, and say when they were there already", async () => {
    let held: TrackLyrics = { ...none, tags: { state: "text", text: "Vers", encoding: null } };
    const answers = [{ state: "unchanged" }, { state: "saved", change: 4 }];
    backend({
      track_lyrics: () => held,
      lyrics_save: () => {
        if (answers.length === 1) held = none;
        void emit(LIBRARY_EVENTS.changed);
        return answers.shift();
      },
    });
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    const save = async (text: string) => {
      await app.user.click(await on.findByRole("button", { name: "Modifier…" }));
      await app.user.clear(on.getByRole("textbox"));
      if (text !== "") await app.user.type(on.getByRole("textbox"), text);
      await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
    };
    await save("Vers ");
    expect(await on.findByText("Les tags avaient déjà ces paroles.")).toBeTruthy();
    expect(on.queryByRole("button", { name: "Annuler" })).toBeNull();
    await save("");
    expect(await on.findByText("Paroles retirées des tags.")).toBeTruthy();
    expect(on.getByRole("button", { name: "Annuler" })).toBeTruthy();
    expect(await on.findByText(/Pas de paroles pour ce morceau/)).toBeTruthy();
  });

  it("say when they cannot be undone", async () => {
    let answer: () => unknown = () => ({
      written: 0,
      unchanged: 0,
      refused: [{ id: 1, name: "a.mp3", kind: "changed" }],
      moreRefused: 0,
      cancelled: false,
    });
    backend({
      track_lyrics: () => none,
      lyrics_save: () => ({ state: "saved", change: 3 }),
      tags_undo: () => answer(),
    });
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    const write = async () => {
      await app.user.click(await on.findByRole("button", { name: "Ajouter des paroles…" }));
      await app.user.type(on.getByRole("textbox"), "A");
      await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
      await app.user.click(await on.findByRole("button", { name: "Annuler" }));
    };
    await write();
    expect((await on.findByRole("alert")).textContent).toMatch(/^Pas annulé : /);
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
    answer = () => Promise.reject({ code: "nothing_to_undo" });
    await write();
    expect((await on.findByRole("alert")).textContent).not.toMatch(/^Pas annulé : /);
  });

  it("are never lost: asked about before leaving, kept when the panel closes", async () => {
    backend({ track_lyrics: () => lrc("Vers d'avant", "1") });
    const app = await renderApp();
    const list = await rows(app);
    let on = await open(app, list[0]);
    const edit = async () => {
      await app.user.click(await on.findByRole("button", { name: "Modifier…" }));
    };
    await edit();
    expect(on.getByRole("heading", { name: "Modifier les paroles" })).toBeTruthy();
    expect(on.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Vers d'avant");
    // Nothing typed: Escape leaves the editor, not the panel. Not elsewhere.
    app.screen.getByRole("searchbox").focus();
    app.fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(on.getByRole("textbox")).toBeTruthy();
    on.getByRole("textbox").focus();
    await app.user.keyboard("{Escape}");
    expect(on.queryByRole("textbox")).toBeNull();
    expect(on.getByText("Vers d'avant")).toBeTruthy();

    // Typed: the question, its safe answer focused; Escape goes back to it.
    await edit();
    await app.user.type(on.getByRole("textbox"), " et après");
    await app.user.keyboard("{Escape}");
    expect(document.activeElement).toBe(on.getByRole("button", { name: "Continuer" }));
    await app.user.keyboard("{Escape}");
    expect(on.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(on.getByRole("textbox"));
    await app.user.click(on.getByRole("button", { name: "Annuler" }));
    await app.user.click(on.getByRole("button", { name: "Continuer" }));

    // Opened on another track meanwhile: still the text typed for the first.
    on = await open(app, list[1]);
    expect(on.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Vers d'avant et après");
    await app.user.click(on.getByRole("button", { name: "Annuler" }));
    await app.user.click(on.getByRole("button", { name: "Abandonner" }));
    expect(on.queryByRole("textbox")).toBeNull();

    // An editor where nothing was typed gives way to the track asked for.
    await edit();
    on = await open(app, list[0]);
    expect(on.queryByRole("textbox")).toBeNull();
  });

  it("never replace a .lrc changed since unseen", async () => {
    const answers = [
      { state: "refused", why: { kind: "lrc_changed" } },
      { state: "saved", change: null },
    ];
    let held = lrc("Vers d'avant", "1");
    const { last } = backend({
      track_lyrics: () => held,
      lyrics_save: () => {
        held = lrc("Vers d'un autre", "2");
        return answers.shift();
      },
    });
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    await app.user.click(await on.findByRole("button", { name: "Modifier…" }));
    await app.user.type(on.getByRole("textbox"), " à moi");
    await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
    expect((await on.findByRole("alert")).textContent).toBe(
      "Pas enregistré : le fichier .lrc a changé depuis que Kanade l'a lu.",
    );
    // What was typed stays, next to what the file holds now.
    expect(on.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Vers d'avant à moi");
    expect(on.getByText("Vers d'un autre")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Remplacer quand même" }));
    expect(last("lyrics_save")).toMatchObject({ text: "Vers d'avant à moi", seen: "2" });
    expect(await on.findByText("Paroles enregistrées dans le fichier .lrc.")).toBeTruthy();
  });

  it("stay typed when they cannot be saved", async () => {
    let answer: () => unknown = () => ({
      state: "refused",
      why: { kind: "refused", refusal: { kind: "read_only" } },
    });
    backend({ track_lyrics: () => none, lyrics_save: () => answer() });
    const app = await renderApp();
    const on = await open(app, (await rows(app))[0]);
    await app.user.click(await on.findByRole("button", { name: "Ajouter des paroles…" }));
    await app.user.type(on.getByRole("textbox"), "A");
    await app.user.click(on.getByRole("radio", { name: "Tags du fichier" }));
    await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
    expect((await on.findByRole("alert")).textContent).toMatch(/lecture seule/);
    // Another place: the refusal was about the one before.
    await app.user.click(on.getByRole("radio", { name: "Fichier .lrc" }));
    expect(on.queryByRole("alert")).toBeNull();
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
    answer = () => Promise.reject({ code: "lyrics_busy" });
    await app.user.click(on.getByRole("button", { name: "Enregistrer" }));
    expect((await on.findByRole("alert")).textContent).toMatch(/Des paroles sont déjà en cours/);
    expect(on.getByRole<HTMLTextAreaElement>("textbox").value).toBe("A");
  });
});
