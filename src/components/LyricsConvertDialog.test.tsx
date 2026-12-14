// @vitest-environment jsdom
// « Convertir les paroles… » (KAN-64) as a user meets it: the whole App and
// the fake lyrics of the preview, from a selection, an album or an artist.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { LYRICS_PROGRESS, type LyricsPreview, type LyricsReport } from "../lib/lyricsEdit";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

/** `lyrics`: where every fake track has lyrics (1 in its tags, 2 a `.lrc`). */
function backend(lyrics: number, overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      const answer = handleMockCommand(cmd, args, { libraries: mock });
      if (cmd !== "tracks_list") return answer;
      return (answer as TrackRow[]).map((row) => {
        const told = [...row] as TrackRow;
        told[30] = lyrics;
        return told;
      });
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

const dialog = async (app: App) =>
  app.within(await app.screen.findByRole("dialog", { name: /^Convertir les paroles : / }));

async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

/** The first rows chosen, then « Convertir les paroles… » of their menu. */
async function open(app: App, until = 2) {
  const list = await rows(app);
  await app.user.click(list[0]);
  if (until > 0) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(list[until]);
    await app.user.keyboard("{/Shift}");
  }
  await app.user.pointer({ keys: "[MouseRight]", target: list[0] });
  await app.user.click(app.screen.getByRole("menuitem", { name: "Convertir les paroles…" }));
  return dialog(app);
}

const preview = (changes: Partial<LyricsPreview> = {}): LyricsPreview => ({
  files: 2,
  names: ["a.lrc", "b.lrc"],
  without: 0,
  left: [],
  moreLeft: 0,
  ...changes,
});
const report = (changes: Partial<LyricsReport> = {}): LyricsReport => ({
  written: 2,
  change: null,
  without: 0,
  left: [],
  moreLeft: 0,
  cancelled: false,
  ...changes,
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Convertir les paroles", () => {
  it("shows what each way would write, then writes it", async () => {
    const { calls } = backend(1, {
      lyrics_convert_preview: (args) =>
        (args as { to: string }).to === "lrc"
          ? preview({
              files: 203,
              names: ["a.lrc"],
              without: 1,
              left: [{ id: 3, name: "c.mp3", kind: "has_lrc" }],
            })
          : preview({ files: 0, names: [], without: 3 }),
      lyrics_convert: () => report({ left: [{ id: 3, name: "c.mp3", kind: "has_lrc" }] }),
    });
    const app = await renderApp();
    const on = await open(app);
    expect(on.getByRole("heading", { name: "Convertir les paroles : 3 morceaux" })).toBeTruthy();
    expect(await on.findByText("203 fichiers .lrc à créer.")).toBeTruthy();
    expect(on.getByText("a.lrc")).toBeTruthy();
    expect(on.getByText("… et 202 de plus")).toBeTruthy();
    expect(on.getByText("1 morceau sans paroles dans ses tags.")).toBeTruthy();
    expect(on.getByText("c.mp3 : un fichier .lrc est déjà là, laissé tel quel")).toBeTruthy();

    // The other way: nothing to do there, then back.
    await app.user.click(on.getByRole("radio", { name: /^Du fichier .lrc/ }));
    expect(await on.findByText("Aucun morceau à compléter.")).toBeTruthy();
    const go = on.getByRole<HTMLButtonElement>("button", { name: "Convertir" });
    expect(go.disabled).toBe(true);
    await app.user.click(on.getByRole("radio", { name: /^Des tags/ }));
    await app.waitFor(() => {
      expect(go.disabled).toBe(false);
    });
    await app.user.click(go);
    expect(await on.findByText("2 fichiers .lrc créés.")).toBeTruthy();
    expect(on.getByRole("list", { name: "Morceaux laissés" })).toBeTruthy();
    // Created files are not undone: no such button.
    expect(on.queryByRole("button", { name: /^Annuler/ })).toBeNull();
    const asked = calls.filter((c) => c.cmd === "lyrics_convert").map((c) => c.args);
    expect(asked).toHaveLength(1);
    expect(Object.keys(asked[0] as object).sort()).toEqual(["ids", "to"]);
    expect((asked[0] as { ids: number[] }).ids).toHaveLength(3);
    await app.user.click(on.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("undoes the tags written, from its report", async () => {
    const { calls } = backend(2, {
      lyrics_convert_preview: () => preview(),
      lyrics_convert: () => report({ change: 5 }),
      tags_undo: () => ({
        written: 2,
        unchanged: 0,
        refused: [],
        moreRefused: 0,
        cancelled: false,
      }),
    });
    const app = await renderApp();
    const on = await open(app);
    await app.user.click(on.getByRole("radio", { name: /^Du fichier .lrc/ }));
    expect(await on.findByText(/^2 morceaux reçoivent/)).toBeTruthy();
    expect(on.getByText("Fichiers à modifier")).toBeTruthy();
    await app.user.click(on.getByRole("button", { name: "Convertir" }));
    await app.user.click(await on.findByRole("button", { name: "Annuler cette modification" }));
    expect(app.screen.queryByRole("dialog", { name: /^Convertir les paroles/ })).toBeNull();
    await app.waitFor(() => {
      expect(calls.find((c) => c.cmd === "tags_undo")?.args).toEqual({ change: 5 });
    });
  });

  it("says how far it is, stops when asked, and stays open meanwhile", async () => {
    let finish: (report: LyricsReport) => void = () => undefined;
    const { calls } = backend(1, {
      lyrics_convert_preview: () => preview(),
      lyrics_convert: () => new Promise<LyricsReport>((resolve) => (finish = resolve)),
    });
    const app = await renderApp();
    const on = await open(app);
    await on.findByText("2 fichiers .lrc à créer.");
    await app.user.click(on.getByRole("button", { name: "Convertir" }));
    expect(await on.findByText("Préparation…")).toBeTruthy();
    await app.act(() => emit(LYRICS_PROGRESS, { done: 1, total: 2 }));
    expect(await on.findByText("1 sur 2 fichiers…")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    await app.user.click(on.getByRole("button", { name: "Arrêter" }));
    expect(calls.some((c) => c.cmd === "lyrics_convert_cancel")).toBe(true);
    await app.act(() => {
      finish(report({ written: 1, cancelled: true }));
      return Promise.resolve();
    });
    expect(await on.findByText("Arrêté avant la fin. 1 fichier .lrc créé.")).toBeTruthy();
  });

  it("says what failed, ignores an answer too old, and keeps the keyboard inside", async () => {
    const answers: ((answer: LyricsPreview) => void)[] = [];
    backend(1, {
      lyrics_convert_preview: (args) =>
        (args as { to: string }).to === "lrc"
          ? new Promise<LyricsPreview>((resolve) => answers.push(resolve))
          : // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
            Promise.reject({ code: "track_not_found" }),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      lyrics_convert: () => Promise.reject({ code: "lyrics_busy" }),
    });
    const app = await renderApp();
    const on = await open(app, 0);
    expect(on.getByText("Préparation de l'aperçu…")).toBeTruthy();
    await app.user.click(on.getByRole("radio", { name: /^Du fichier .lrc/ }));
    expect(await on.findByRole("alert")).toBeTruthy();
    // The preview of the first way answers now: not the one shown.
    await app.act(() => {
      answers[0](preview({ files: 9 }));
      return Promise.resolve();
    });
    expect(on.queryByText("9 fichiers .lrc à créer.")).toBeNull();
    await app.user.click(on.getByRole("radio", { name: /^Des tags/ }));
    expect(on.queryByRole("alert")).toBeNull();
    await app.act(() => {
      answers[1](preview());
      return Promise.resolve();
    });
    await app.user.click(on.getByRole("button", { name: "Convertir" }));
    expect((await on.findByRole("alert")).textContent).toMatch(/Des paroles sont déjà en cours/);

    // Tab goes round inside, both ways, and comes back in from outside.
    const first = on.getByRole("radio", { name: /^Des tags/ });
    const last = on.getByRole("button", { name: "Annuler" });
    last.focus();
    await app.user.tab();
    expect(document.activeElement).toBe(first);
    await app.user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
    last.blur();
    await app.user.tab();
    expect(document.activeElement).toBe(first);
    await app.user.keyboard("{Shift}{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves an old refusal of a window already closed", async () => {
    let fail: (error: unknown) => void = () => undefined;
    backend(1, {
      lyrics_convert_preview: () => new Promise((_, reject) => (fail = reject)),
    });
    const app = await renderApp();
    const on = await open(app, 0);
    await app.user.click(on.getByRole("button", { name: "Annuler" }));
    await app.act(() => {
      fail({ code: "track_not_found" });
      return Promise.resolve();
    });
    expect(app.screen.queryByRole("alert")).toBeNull();
  });

  it("opens from an album and from an artist", async () => {
    backend(1);
    const app = await renderApp();
    const opens = async (tab: string) => {
      await app.user.click(await app.screen.findByRole("tab", { name: tab }));
      const list = await app.screen.findByRole("listbox", { name: `${tab} : Toute la musique` });
      await app.user.click((await app.within(list).findAllByRole("option"))[1]);
      await app.user.click(
        await app.screen.findByRole("button", { name: "Convertir les paroles…" }),
      );
      const on = await dialog(app);
      await app.user.click(on.getByRole("button", { name: "Annuler" }));
      expect(app.screen.queryByRole("dialog")).toBeNull();
    };
    await opens("Albums");
    await opens("Artistes");
  });

  it("is not offered for tracks without lyrics", async () => {
    backend(0);
    const app = await renderApp();
    const list = await rows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: list[0] });
    expect(app.screen.getByRole("menu")).toBeTruthy();
    expect(app.screen.queryByRole("menuitem", { name: "Convertir les paroles…" })).toBeNull();
  });
});
