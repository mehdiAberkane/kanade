// @vitest-environment jsdom
// « Envoyer vers un dossier… » (KAN-34) as a user meets it: the whole App,
// the fake libraries and the fake USB key « E:\ » of the preview.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { SEND_EVENTS, type SendPreview, type SendReport } from "../lib/send";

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

/** The first album's page, and its « Envoyer vers un dossier… ». */
async function openAlbum(app: App) {
  await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
  const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
  const tiles = await app.within(albums).findAllByRole("option");
  await app.user.click(tiles[1]);
  await app.user.click(await app.screen.findByRole("button", { name: "Envoyer vers un dossier…" }));
  return dialog(app);
}

async function dialog(app: App) {
  return app.within(await app.screen.findByRole("dialog", { name: /Envoyer vers un dossier/ }));
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Envoyer vers un dossier", () => {
  it("sends an album to a key, then finds it there the next time", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const send = await openAlbum(app);
    expect(send.getByText("Aucun dossier choisi.")).toBeTruthy();
    const go = send.getByRole("button", { name: "Envoyer" });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    expect(await send.findByText("E:\\")).toBeTruthy();
    expect(await send.findByText(/fichiers? à copier/)).toBeTruthy();
    expect(send.getByText("8 Go libres.")).toBeTruthy();
    // Another template: the preview again, with it.
    await app.user.selectOptions(
      send.getByRole("combobox", { name: "Noms des fichiers" }),
      String.raw`{artiste de l'album}\{album}\[{piste} - ]{titre}`,
    );
    await app.waitFor(() => {
      const previews = calls.filter((c) => c.cmd === "send_preview");
      expect(JSON.stringify(previews.slice(-1)[0]?.args)).toContain("{album}");
    });
    await app.user.click(go);
    expect(await send.findByText(/fichiers? copiés? \(/)).toBeTruthy();
    await app.user.click(send.getByRole("button", { name: "Fermer" }));

    // Again: everything is there.
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer vers un dossier…" }));
    const again = await dialog(app);
    await app.user.click(again.getByRole("button", { name: "Choisir le dossier…" }));
    expect(await again.findByText(/^Rien à copier, \d+ déjà là\.$/)).toBeTruthy();
    expect(again.getByRole<HTMLButtonElement>("button", { name: "Envoyer" }).disabled).toBe(true);
    // Tab stays inside, both ways; Escape closes.
    await app.user.tab();
    await app.user.tab({ shift: true });
    expect(app.screen.getByRole("dialog")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the progress, and stops when asked", async () => {
    let finish: (report: SendReport) => void = () => undefined;
    backend({
      send_start: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      send_cancel: () => {
        finish({
          copied: 1,
          copiedBytes: 1024,
          there: 0,
          left: [],
          playlists: [],
          playlistsTaken: [],
          lyrics: 0,
          lyricsLeft: 0,
          stopped: null,
          cancelled: true,
        });
        return null;
      },
    });
    const app = await renderApp();
    const send = await openAlbum(app);
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    await app.user.click(await send.findByRole("button", { name: "Envoyer" }));
    expect(await send.findByText("Préparation de l'envoi…")).toBeTruthy();
    // Escape does nothing while files are copied.
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByRole("dialog")).toBeTruthy();
    await app.act(() => emit(SEND_EVENTS.progress, { done: 1, total: 4 }));
    expect(await send.findByText("1 sur 4 fichiers copiés…")).toBeTruthy();
    await app.user.click(send.getByRole("button", { name: "Arrêter" }));
    expect(await send.findByText(/Envoi arrêté/)).toBeTruthy();
  });

  it("says what keeps it from sending", async () => {
    let folder: unknown = null;
    let refused = false;
    const many: SendPreview = {
      items: Array.from({ length: 105 }, (_, i) => ({
        id: 900 + i,
        to: `Dossier\\${String(i)}.flac`,
        size: 10,
        state: "taken",
      })),
      copyFiles: 0,
      copyBytes: 4096,
      there: 0,
      free: 1024,
      playlists: [],
      lyrics: 0,
    };
    backend({
      send_folder: () =>
        refused ? refuse({ code: "send_into_library", name: "Musique" })() : folder,
      send_preview: () => many,
      send_start: refuse({ code: "send_busy" }),
    });
    const app = await renderApp();
    const send = await openAlbum(app);
    // The dialog closed: nothing chosen.
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    expect(send.getByText("Aucun dossier choisi.")).toBeTruthy();
    refused = true;
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    expect(await send.findByText(/fait partie de la bibliothèque « Musique »/)).toBeTruthy();
    refused = false;
    folder = { folder: "F:\\Musique", free: 1024 };
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    expect(await send.findByText(/Pas assez de place/)).toBeTruthy();
    expect(send.getByText("… et 5 autres")).toBeTruthy();
    expect(send.getByText("Dossier\\0.flac : un autre fichier porte déjà ce nom")).toBeTruthy();
    expect(send.getByRole<HTMLButtonElement>("button", { name: "Envoyer" }).disabled).toBe(true);
  });

  it("says a preview refused", async () => {
    backend({ send_preview: refuse({ code: "no_send_folder" }) });
    const app = await renderApp();
    const send = await openAlbum(app);
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    expect(await send.findByText("Choisis d'abord le dossier où envoyer la musique.")).toBeTruthy();
  });

  it("says when its templates cannot be read", async () => {
    backend({ send_state: refuse({ code: "database", message: "locked" }) });
    const app = await renderApp();
    const send = await openAlbum(app);
    expect(await send.findByRole("alert")).toBeTruthy();
    expect(send.queryByRole("combobox")).toBeNull();
  });

  it("says a sending refused, and goes back to its setting", async () => {
    backend({ send_start: refuse({ code: "send_busy" }) });
    const app = await renderApp();
    const send = await openAlbum(app);
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    await app.user.click(await send.findByRole("button", { name: "Envoyer" }));
    expect(await send.findByText(/déjà en cours d'envoi/)).toBeTruthy();
    expect(send.getByRole("button", { name: "Changer de dossier…" })).toBeTruthy();
    await app.user.click(send.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("opens from a track's menu, an artist's page and a playlist", async () => {
    backend();
    const app = await renderApp();
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(1);
    });
    // Two tracks chosen: the window says how many.
    const rows = app.within(grid).getAllByRole("row");
    await app.user.click(rows[1]);
    await app.user.keyboard("{Shift>}");
    await app.user.click(rows[2]);
    await app.user.keyboard("{/Shift}");
    await app.user.pointer({ keys: "[MouseRight]", target: rows[2] });
    await app.user.click(
      app.within(app.screen.getByRole("menu")).getByRole("menuitem", {
        name: "Envoyer vers un dossier…",
      }),
    );
    expect(await app.screen.findByRole("dialog", { name: /: 2 morceaux$/ })).toBeTruthy();
    await app.user.keyboard("{Escape}");

    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    const list = await app.screen.findByRole("listbox", { name: /Artistes/ });
    const artists = await app.within(list).findAllByRole("option");
    await app.user.click(artists[0]);
    await app.user.click(
      await app.screen.findByRole("button", { name: "Envoyer vers un dossier…" }),
    );
    await dialog(app);
    await app.user.keyboard("{Escape}");

    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    const side = app.within(
      await app.screen.findByRole("navigation", { name: "Listes de lecture" }),
    );
    await app.user.click(await side.findByRole("button", { name: /Apéro jazz/ }));
    await app.user.click(
      await app.screen.findByRole("button", { name: "Envoyer vers un dossier…" }),
    );
    const send = await dialog(app);
    await app.user.click(send.getByRole("button", { name: "Choisir le dossier…" }));
    expect(await send.findByText(/Listes écrites à la racine : .+\.m3u8\./)).toBeTruthy();
  });
});
