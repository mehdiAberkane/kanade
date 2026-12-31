// @vitest-environment jsdom
// « Analyser le volume… » (KAN-35) as a user meets it: the whole App, the
// fake libraries and their fake analysis.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { LIBRARY_EVENTS } from "../lib/libraries";
import { LOUDNESS_EVENTS, type LoudnessReport } from "../lib/loudness";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return () => Promise.reject(error);
}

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

/** The first album's page, and its « Analyser le volume… ». */
async function openAlbum(app: App) {
  await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
  const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
  const tiles = await app.within(albums).findAllByRole("option");
  await app.user.click(tiles[1]);
  await app.user.click(await app.screen.findByRole("button", { name: "Analyser le volume…" }));
  return dialog(app);
}

async function dialog(app: App) {
  return app.within(await app.screen.findByRole("dialog", { name: /Analyser le volume/ }));
}

const cancelled: LoudnessReport = {
  written: 1,
  unchanged: 0,
  done: 0,
  left: [],
  moreLeft: 0,
  cancelled: true,
};

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Analyser le volume", () => {
  it("analyses an album whole, then finds it done the next time", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const analyse = await openAlbum(app);
    expect(await analyse.findByText(/fichiers? (à analyser|ont déjà|a déjà)/)).toBeTruthy();
    // Measured again on demand: the whole album is to analyse.
    await app.user.click(analyse.getByRole("checkbox", { name: /^Réanalyser/ }));
    expect(await analyse.findByText(/à analyser \(1 album/)).toBeTruthy();
    const asked = calls.filter((c) => c.cmd === "loudness_preview").slice(-1)[0]?.args as {
      request: { groups: { album: boolean }[]; redo: boolean };
    };
    expect(asked.request.redo).toBe(true);
    expect(asked.request.groups).toHaveLength(1);
    expect(asked.request.groups[0].album).toBe(true);
    await app.user.click(analyse.getByRole("button", { name: "Analyser" }));
    expect(await analyse.findByText(/^(ReplayGain écrit dans|Aucun fichier modifié)/)).toBeTruthy();
    await app.user.click(analyse.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    // The report seen, no notice stays.
    expect(app.screen.queryByText(/^Analyse du volume/)).toBeNull();

    // Again: the album has its gains.
    await app.user.click(app.screen.getByRole("button", { name: "Analyser le volume…" }));
    const again = await dialog(app);
    expect(await again.findByText(/^Rien à analyser\.$/)).toBeTruthy();
    expect(again.getByRole<HTMLButtonElement>("button", { name: "Analyser" }).disabled).toBe(true);
    // Tab stays inside, both ways; Escape closes.
    await app.user.tab();
    await app.user.tab({ shift: true });
    expect(app.screen.getByRole("dialog")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("goes on in the background, from page to page, and stops when asked", async () => {
    let finish: (report: LoudnessReport) => void = () => undefined;
    backend({
      loudness_start: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      loudness_cancel: () => {
        finish(cancelled);
        return null;
      },
    });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    await app.user.click(analyse.getByRole("checkbox", { name: /^Réanalyser/ }));
    await analyse.findByText(/à analyser/);
    await app.user.click(analyse.getByRole("button", { name: "Analyser" }));
    expect(await analyse.findByText("Préparation de l'analyse…")).toBeTruthy();
    await app.act(() => emit(LOUDNESS_EVENTS.progress, { done: 1, total: 4 }));
    expect(await analyse.findByText("1 sur 4 fichiers analysés…")).toBeTruthy();
    await app.user.click(analyse.getByRole("button", { name: "Continuer en arrière-plan" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    // Another page: the notice stays at the bottom.
    await app.user.click(app.screen.getByRole("button", { name: "Statistiques" }));
    expect(
      await app.screen.findByText(/^Analyse du volume : 1 sur 4 fichiers analysés…/),
    ).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Afficher" }));
    const shown = await dialog(app);
    await app.user.click(shown.getByRole("button", { name: "Arrêter" }));
    expect(await shown.findByText(/^Analyse arrêtée/)).toBeTruthy();
    expect(shown.getByText("ReplayGain écrit dans 1 fichier.")).toBeTruthy();
  });

  it("tells, once its window is closed, that it ended", async () => {
    let finish: (report: LoudnessReport) => void = () => undefined;
    backend({
      loudness_start: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    await app.user.click(analyse.getByRole("checkbox", { name: /^Réanalyser/ }));
    await analyse.findByText(/à analyser/);
    await app.user.click(analyse.getByRole("button", { name: "Analyser" }));
    await app.user.keyboard("{Escape}");
    expect(await app.screen.findByText(/^Analyse du volume : préparation…/)).toBeTruthy();
    // While it runs, the window opened again shows it, not a new one.
    await app.user.click(app.screen.getByRole("button", { name: "Analyser le volume…" }));
    expect(await (await dialog(app)).findByText("Préparation de l'analyse…")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    await app.act(async () => {
      finish({ ...cancelled, cancelled: false });
      await Promise.resolve();
    });
    expect(await app.screen.findByText(/^Analyse du volume terminée\./)).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Voir le bilan" }));
    const report = await dialog(app);
    expect(report.getByText("ReplayGain écrit dans 1 fichier.")).toBeTruthy();
    await app.user.click(report.getByRole("button", { name: "Fermer" }));
    expect(app.screen.queryByText(/^Analyse du volume/)).toBeNull();
  });

  it("says what refused, the preview or the analysis", async () => {
    backend({
      loudness_preview: refuse({ code: "database", message: "locked" }),
    });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    expect(await analyse.findByRole("alert")).toBeTruthy();
    expect(analyse.getByRole<HTMLButtonElement>("button", { name: "Analyser" }).disabled).toBe(
      true,
    );
  });

  it("says when the tracks cannot be read", async () => {
    let failing = false;
    backend({
      tracks_list: (args) =>
        failing
          ? refuse({ code: "database", message: "locked" })()
          : handleMockCommand("tracks_list", args, { libraries: libraries as MockLibraries }),
    });
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[1]);
    // The window's list (KAN-86), read again and refused.
    failing = true;
    await app.act(() => emit(LIBRARY_EVENTS.changed));
    await app.user.click(await app.screen.findByRole("button", { name: "Analyser le volume…" }));
    const analyse = await dialog(app);
    expect(await analyse.findByRole("alert")).toBeTruthy();
    expect(analyse.queryByText("Préparation de l'aperçu…")).toBeNull();
  });

  it("names a hundred files left, and counts the others", async () => {
    backend({
      loudness_preview: () => ({
        albums: 1,
        singles: 0,
        files: 3,
        durationMs: 600_000,
        done: 0,
        left: Array.from({ length: 105 }, (_, i) => ({
          id: 900 + i,
          name: `${String(i)}.wma`,
          kind: "unsupported",
        })),
        moreLeft: 2,
      }),
    });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    expect(await analyse.findByText("107 fichiers laissés :")).toBeTruthy();
    expect(analyse.getByText("… et 7 autres")).toBeTruthy();
    expect(analyse.getByText(/^« 0\.wma » : format/)).toBeTruthy();
  });

  it("says an analysis refused, then forgets it", async () => {
    backend({ loudness_start: refuse({ code: "loudness_busy" }) });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    await app.user.click(analyse.getByRole("checkbox", { name: /^Réanalyser/ }));
    await analyse.findByText(/à analyser/);
    await app.user.click(analyse.getByRole("button", { name: "Analyser" }));
    expect(await analyse.findByText(/en cours d'analyse/)).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByText(/^L'analyse du volume a échoué/)).toBeNull();
  });

  it("tells a failure that ends while its window is closed", async () => {
    let fail: (error: unknown) => void = () => undefined;
    backend({
      loudness_start: () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    await app.user.click(analyse.getByRole("checkbox", { name: /^Réanalyser/ }));
    await analyse.findByText(/à analyser/);
    await app.user.click(analyse.getByRole("button", { name: "Analyser" }));
    await app.user.keyboard("{Escape}");
    await app.act(async () => {
      fail({ code: "database", message: "locked" });
      await Promise.resolve();
    });
    expect(await app.screen.findByText(/^L'analyse du volume a échoué\./)).toBeTruthy();
    // Read, and closed from its cross.
    await app.user.click(app.screen.getByRole("button", { name: "Fermer l'avis" }));
    expect(app.screen.queryByText(/^L'analyse du volume/)).toBeNull();
  });

  it("tells it was stopped, its window closed meanwhile (KAN-176)", async () => {
    let finish: (report: LoudnessReport) => void = () => undefined;
    backend({
      loudness_start: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      loudness_cancel: () => null,
    });
    const app = await renderApp();
    const analyse = await openAlbum(app);
    await app.user.click(analyse.getByRole("checkbox", { name: /^Réanalyser/ }));
    await analyse.findByText(/à analyser/);
    await app.user.click(analyse.getByRole("button", { name: "Analyser" }));
    await app.user.click(await analyse.findByRole("button", { name: "Arrêter" }));
    await app.user.keyboard("{Escape}");
    await app.act(async () => {
      finish(cancelled);
      await Promise.resolve();
    });
    expect(await app.screen.findByText("Analyse du volume arrêtée.")).toBeTruthy();
  });

  it("opens from a track's menu and an artist's page; the list filters what lacks it", async () => {
    backend();
    const app = await renderApp();
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(1);
    });
    const rows = app.within(grid).getAllByRole("row");
    await app.user.click(rows[1]);
    await app.user.keyboard("{Shift>}");
    await app.user.click(rows[2]);
    await app.user.keyboard("{/Shift}");
    await app.user.pointer({ keys: "[MouseRight]", target: rows[2] });
    await app.user.click(
      app.within(app.screen.getByRole("menu")).getByRole("menuitem", {
        name: "Analyser le volume…",
      }),
    );
    expect(await app.screen.findByRole("dialog", { name: /: 2 morceaux$/ })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    // One track: named by its title.
    await app.user.click(rows[3]);
    await app.user.pointer({ keys: "[MouseRight]", target: rows[3] });
    await app.user.click(
      app.within(app.screen.getByRole("menu")).getByRole("menuitem", {
        name: "Analyser le volume…",
      }),
    );
    await app.screen.findByRole("dialog", { name: /^Analyser le volume : / });
    expect(app.screen.queryByRole("dialog", { name: /morceaux$/ })).toBeNull();
    await app.user.keyboard("{Escape}");

    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    const list = await app.screen.findByRole("listbox", { name: /Artistes/ });
    const artists = await app.within(list).findAllByRole("option");
    await app.user.click(artists[0]);
    await app.user.click(await app.screen.findByRole("button", { name: "Analyser le volume…" }));
    await dialog(app);
    await app.user.keyboard("{Escape}");

    // « Sans ReplayGain » among the filters.
    await app.user.click(app.screen.getByRole("button", { name: /^Filtres/ }));
    const panel = app.within(app.screen.getByRole("group", { name: "Filtres" }));
    await app.user.click(panel.getByRole("checkbox", { name: /^Sans ReplayGain/ }));
    expect(
      app
        .within(app.screen.getByRole("list", { name: "Filtres actifs" }))
        .getByText("Sans ReplayGain"),
    ).toBeTruthy();
  });
});
