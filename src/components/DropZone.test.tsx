// @vitest-environment jsdom
// Files dropped on the window or opened from the Explorer (KAN-74), as a
// user meets them: on the player's band or bar they play at once, on a
// playlist open they join it, elsewhere their folders become libraries. The
// fake backend keeps the batches (src/dev/mockHanded.ts); some tests answer
// by hand instead. jsdom has no layout: the element under the pointer is
// chosen by each test (`aimAt`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { PASSING, UNREAD } from "../dev/mockHanded";
import type { Opened } from "../lib/handed";
import type { PlaylistEdit } from "../lib/playlists";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(
  options: {
    scenario?: "empty";
    openedAtLaunch?: boolean;
    overrides?: Partial<Record<string, Override>>;
  } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({
    scenario: options.scenario,
    stepMs: 1000,
    trackScale: 0.002,
    openedAtLaunch: options.openedAtLaunch,
  });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { calls, asked };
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
  await rtl.screen.findByRole("button", { name: "Listes" });
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The element under the pointer, as the test says. */
let under: () => Element | null = () => null;
const pointer = vi.fn<(x: number, y: number) => Element | null>(() => under());
function aimAt(element: () => Element | null) {
  under = element;
}

const FILES = { paths: [String.raw`C:\Users\you\Downloads\Démo du salon.flac`] };
const at = (x: number, y: number) => ({ ...FILES, position: { x, y } });

/** Files dragged over the window, then dropped; Rust names them `batch`. */
async function drop(app: App, batch: number) {
  await app.act(() => emit("tauri://drag-enter", at(10, 20)));
  await app.act(() => emit("tauri://drag-drop", at(10, 20)));
  await app.act(() => emit("files-dropped", { batch }));
}

const veil = () => document.querySelector(".drop-overlay")?.textContent ?? null;
const strip = () => document.querySelector(".drop-strip");
const notice = () => document.querySelector<HTMLElement>(".toast");
const lines = () => [...(notice()?.querySelectorAll("p") ?? [])].map((line) => line.textContent);

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: () => void) {}
      observe() {
        this.callback();
      }
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("track-scroll") ? 1600 : 0;
  });
  under = () => null;
  // jsdom has none: the test chooses what the pointer is over.
  pointer.mockClear();
  document.elementFromPoint = pointer;
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Files dropped on the window", () => {
  it("play at once on the band at the bottom, or on the player's bar", async () => {
    const { asked } = backend();
    const app = await renderApp();
    // Nothing dragged: the band waits, hidden.
    expect(strip()?.className).toBe("drop-strip");

    aimAt(strip);
    await app.act(() => emit("tauri://drag-enter", at(10, 20)));
    expect(veil()).toBe("Dépose ici pour écouter tout de suite");
    expect(strip()?.className).toBe("drop-strip drop-strip-shown drop-target-on");
    await app.act(() => emit("tauri://drag-drop", at(10, 20)));
    expect(veil()).toBeNull();
    await app.act(() => emit("files-dropped", { batch: 4 }));
    // Only what does not play is said (KAN-142).
    await app.waitFor(() => {
      expect(lines()).toEqual([
        `« ${UNREAD} » est dans un format que le lecteur de Kanade ne lit pas.`,
      ]);
    });
    expect(asked("handed_play")).toEqual([{ batch: 4 }]);
    // The file out of every library plays first, in the player's bar.
    const bar = await app.screen.findByRole("region", { name: "Lecteur" });
    expect(await app.within(bar).findByText(PASSING.title)).toBeTruthy();

    // The WMA, to Windows' own player.
    const box = app.within(notice() as HTMLElement);
    await app.user.click(box.getByRole("button", { name: "Ouvrir avec le lecteur de Windows" }));
    await app.waitFor(() => {
      expect(lines()).toEqual(["Ouverts avec le lecteur de Windows."]);
    });
    expect(asked("handed_open_windows")).toEqual([{ batch: 4 }]);
    await app.user.click(
      app.within(notice() as HTMLElement).getByRole("button", { name: "Fermer l'avis" }),
    );
    expect(notice()).toBeNull();

    // Dragged from elsewhere onto the player's bar: the veil follows.
    aimAt(() => document.body);
    await app.act(() => emit("tauri://drag-enter", at(10, 20)));
    expect(veil()).toBe("Dépose un dossier pour l'ajouter comme bibliothèque");
    expect(strip()?.className).toBe("drop-strip drop-strip-shown");
    aimAt(() => bar.querySelector(".now-track"));
    await app.act(() => emit("tauri://drag-over", { position: { x: 12, y: 22 } }));
    expect(veil()).toBe("Dépose ici pour écouter tout de suite");
    await app.act(() => emit("tauri://drag-leave"));
    expect(veil()).toBeNull();
    expect(strip()?.className).toBe("drop-strip");
  });

  it("join the playlist open; a playlist holds no file out of every library", async () => {
    let found = { ids: [] as number[], outside: 0, ignored: 1 };
    const { asked } = backend();
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    await app.user.click(await app.screen.findByRole("button", { name: /^Découvertes/ }));
    const list = await app.screen.findByRole("region", { name: "Découvertes" });
    aimAt(() => list.querySelector("p"));

    await app.act(() => emit("tauri://drag-enter", at(10, 20)));
    expect(veil()).toBe("Dépose ici pour ajouter à « Découvertes »");
    expect(document.querySelector(".drop-target.drop-target-on")).toBeTruthy();
    await app.act(() => emit("tauri://drag-drop", at(10, 20)));
    expect(document.querySelector(".drop-target")).toBeNull();
    await app.act(() => emit("files-dropped", { batch: 2 }));
    await app.waitFor(() => {
      expect(lines()).toEqual([
        "2 morceaux ajoutés à « Découvertes ».",
        "2 fichiers hors des bibliothèques : une liste ne tient que les morceaux des bibliothèques.",
      ]);
    });
    const [handed] = asked("handed_tracks") as { batch: number }[];
    expect(handed).toEqual({ batch: 2 });
    const edits = asked("playlists_edit").map((a) => (a as { edit: PlaylistEdit }).edit);
    expect(edits).toEqual([
      { kind: "add", id: expect.any(Number) as number, tracks: expect.any(Array) as number[] },
    ]);
    // The playlist shows them.
    expect(await app.screen.findByRole("grid", { name: "Liste Découvertes" })).toBeTruthy();
    expect(asked("handed_play")).toEqual([]);

    // Nothing of the libraries: said, nothing asked of the playlist.
    app.cleanup();
    const { asked: askedAgain } = backend({ overrides: { handed_tracks: () => found } });
    const again = await renderApp();
    await again.user.click(again.screen.getByRole("button", { name: "Listes" }));
    await again.screen.findByRole("region", { name: "Apéro jazz" });
    aimAt(() => document.querySelector('[data-drop="playlist"]'));
    await drop(again, 3);
    await again.waitFor(() => {
      expect(lines()).toEqual([
        "Aucun morceau des bibliothèques à ajouter.",
        "1 élément ignoré : ni un fichier audio, ni un dossier.",
      ]);
    });
    found = { ids: [], outside: 3, ignored: 0 };
    await drop(again, 4);
    await again.waitFor(() => {
      expect(lines()).toEqual([
        "3 fichiers hors des bibliothèques : une liste ne tient que les morceaux des bibliothèques.",
      ]);
    });
    expect(askedAgain("playlists_edit")).toEqual([]);
  });

  it("make their folders libraries anywhere else, as before", async () => {
    const { asked } = backend();
    const app = await renderApp();
    aimAt(() => document.body);
    await drop(app, 6);
    await app.waitFor(() => {
      expect(lines()).toHaveLength(1);
    });
    expect(lines()[0]).toMatch(/^Bibliothèque « .+ » ajoutée\.$/);
    expect(asked("handed_libraries")).toEqual([{ batch: 6 }]);
    // A folder in a library already: refused, said with its path.
    await drop(app, 7);
    await app.waitFor(() => {
      expect(lines()).toEqual([
        String.raw`D:\Musique déposée : Ce dossier est dans la bibliothèque « Musique » : ses morceaux y sont déjà.`,
      ]);
    });
  });

  it("say only what could not play when no library gave a track", async () => {
    backend({ scenario: "empty" });
    const app = await renderApp();
    aimAt(strip);
    await drop(app, 1);
    await app.waitFor(() => {
      expect(lines()).toEqual([
        `« ${UNREAD} » est dans un format que le lecteur de Kanade ne lit pas.`,
      ]);
    });
  });

  it("take the window's zoom into account", async () => {
    backend();
    vi.stubGlobal("devicePixelRatio", 2);
    const app = await renderApp();
    await app.act(() => emit("tauri://drag-enter", at(100, 240)));
    expect(pointer).toHaveBeenLastCalledWith(50, 120);
  });

  it("say what went wrong", async () => {
    let play: () => Promise<unknown> = refuse({ code: "not_handed" });
    const { asked } = backend({
      overrides: { handed_play: () => play(), handed_unseen: refuse({ code: "not_handed" }) },
    });
    const app = await renderApp();
    // What was opened at launch could not be asked: nothing said.
    await app.waitFor(() => {
      expect(asked("handed_unseen")).toHaveLength(1);
    });
    expect(notice()).toBeNull();
    aimAt(strip);
    await drop(app, 9);
    await app.waitFor(() => {
      expect(lines()).toEqual(["Ces fichiers ne sont plus en mémoire : dépose-les à nouveau."]);
    });
    // No button for Windows' player then.
    expect(app.within(notice() as HTMLElement).getAllByRole("button")).toHaveLength(1);

    // All played: nothing to say, the notice before gone (KAN-142).
    play = () =>
      Promise.resolve({
        played: 2,
        passing: 0,
        unread: 0,
        firstUnread: null,
        ignored: 0,
        added: false,
      });
    await drop(app, 10);
    await app.waitFor(() => {
      expect(notice()).toBeNull();
    });
    expect(asked("handed_play")).toEqual([{ batch: 9 }, { batch: 10 }]);
  });

  it("leave an image to the cover window", async () => {
    const { asked } = backend();
    const app = await renderApp();
    const image = { paths: [String.raw`C:\Images\pochette.JPG`], position: { x: 1, y: 1 } };
    await app.act(() => emit("tauri://drag-enter", image));
    expect(veil()).toBe(
      "Une image devient une pochette : ouvre d'abord « Pochette… » sur un album",
    );
    expect(strip()?.className).toBe("drop-strip");
    await app.act(() => emit("tauri://drag-over", { position: { x: 5, y: 5 } }));
    await app.act(() => emit("tauri://drag-drop", image));
    expect(veil()).toBeNull();
    expect(pointer).not.toHaveBeenCalled();
    expect(asked("handed_play")).toEqual([]);

    // No cover window to take it: said.
    await app.act(() => emit("cover-dropped", { error: null }));
    expect(lines()).toEqual([
      "Pour changer une pochette, ouvre « Pochette… » sur un album, puis dépose l'image dessus.",
    ]);
    await app.act(() => emit("cover-dropped", { error: { code: "not_handed" } }));
    expect(lines()).toEqual(["Ces fichiers ne sont plus en mémoire : dépose-les à nouveau."]);
  });
});

describe("Files opened from the Explorer", () => {
  const opened = (more: Partial<Opened>): Opened => ({
    batch: 7,
    played: 1,
    passing: 0,
    unread: 0,
    firstUnread: null,
    ignored: 0,
    added: false,
    ...more,
  });

  it("are heard as the window starts, the launch's asked once it listens", async () => {
    const { asked } = backend({
      overrides: {
        // From this answer on, Rust tells the files opened: the window
        // listens already.
        handed_unseen: async () => {
          await emit("files-opened", opened({ passing: 1 }));
          await emit("files-opened", opened({ unread: 1, firstUnread: "Live", added: true }));
          return null;
        },
      },
    });
    const app = await renderApp();
    await app.waitFor(() => {
      expect(lines()).toEqual(["« Live » est dans un format que le lecteur de Kanade ne lit pas."]);
    });
    expect(asked("handed_unseen")).toHaveLength(1);
  });

  it("play at once, those of a selection said together", async () => {
    const { asked } = backend({ openedAtLaunch: true });
    const app = await renderApp();
    // Opened at launch, before the window listened: only the file that does
    // not play is said (KAN-142).
    await app.waitFor(() => {
      expect(lines()).toEqual([
        `« ${UNREAD} » est dans un format que le lecteur de Kanade ne lit pas.`,
      ]);
    });
    expect(asked("handed_unseen")).toHaveLength(1);
    const bar = await app.screen.findByRole("region", { name: "Lecteur" });
    expect(await app.within(bar).findByText(PASSING.title)).toBeTruthy();

    // The next files of the selection join them.
    await app.act(() =>
      emit("files-opened", opened({ unread: 1, firstUnread: "Autre", ignored: 2, added: true })),
    );
    expect(lines()).toEqual([
      `2 fichiers, dont « ${UNREAD} », sont dans un format que le lecteur de Kanade ne lit pas.`,
      "2 éléments ignorés : ni un fichier audio, ni un dossier.",
    ]);
    // Those after them that play leave what is said.
    await app.act(() => emit("files-opened", opened({ added: true })));
    expect(lines()).toHaveLength(2);
    await app.user.click(
      app
        .within(notice() as HTMLElement)
        .getByRole("button", { name: "Ouvrir avec le lecteur de Windows" }),
    );
    await app.waitFor(() => {
      expect(asked("handed_open_windows")).toEqual([{ batch: 1 }]);
    });

    // Opened later: on their own.
    await app.act(() => emit("files-opened", opened({ played: 0 })));
    expect(lines()).toEqual(["Aucun fichier audio à lire."]);
    expect(app.within(notice() as HTMLElement).getAllByRole("button")).toHaveLength(1);
    await app.user.click(
      app.within(notice() as HTMLElement).getByRole("button", { name: "Fermer l'avis" }),
    );
    // Added to the queue, the notice closed: nothing to say.
    await app.act(() => emit("files-opened", opened({ added: true })));
    expect(notice()).toBeNull();
    // Opened later, with one Windows' player can open.
    await app.act(() =>
      emit("files-opened", opened({ batch: 8, played: 0, unread: 3, firstUnread: "Un" })),
    );
    expect(lines()).toEqual([
      "3 fichiers, dont « Un », sont dans un format que le lecteur de Kanade ne lit pas.",
    ]);
    // Then others, which all play: what was said of those before goes.
    await app.act(() => emit("files-opened", opened({ batch: 9, played: 2 })));
    expect(notice()).toBeNull();
  });

  it("say what Windows' player did with the others", async () => {
    let answer: () => unknown = () => ({ launched: false });
    backend({
      openedAtLaunch: true,
      overrides: { handed_open_windows: () => answer() },
    });
    const app = await renderApp();
    const open = async () => {
      await app.user.click(
        await app.screen.findByRole("button", { name: "Ouvrir avec le lecteur de Windows" }),
      );
    };
    await open();
    await app.waitFor(() => {
      expect(lines()).toEqual(["Windows n'a ouvert aucun lecteur pour ces fichiers."]);
    });

    await app.act(() => emit("files-opened", opened({ unread: 1, firstUnread: "B" })));
    answer = () => ({ launched: true, onlyFirst: true });
    await open();
    await app.waitFor(() => {
      expect(lines()[0]).toMatch(/^Le lecteur de Windows ne lit qu'un morceau à la fois/);
    });

    await app.act(() => emit("files-opened", opened({ unread: 1, firstUnread: "B" })));
    answer = refuse({ code: "not_handed" });
    await open();
    await app.waitFor(() => {
      expect(lines()).toEqual(["Ces fichiers ne sont plus en mémoire : dépose-les à nouveau."]);
    });
  });
});
