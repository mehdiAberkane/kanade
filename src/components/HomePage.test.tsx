// @vitest-environment jsdom
// « Accueil » (KAN-213) as a user meets it: the page Kanade opens on, its
// four rows of covers, played by their round button, opened by a click; what
// was played is offered again; the setting to open on the music instead. The
// tracks come from the fake backend.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import {
  createMockLibraries,
  type MockLibraries,
  type LibrariesScenario,
} from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import { cacheAppearance, DEFAULT_APPEARANCE, type Layout } from "../lib/appearance";
import type { TrackRow } from "../lib/tracks";

vi.unmock("../lib/opening");

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(
  options: {
    scenario?: LibrariesScenario;
    layout?: Layout;
    /** The tracks as listed, changed. */
    tracks?: (rows: TrackRow[]) => TrackRow[];
    overrides?: Partial<Record<string, Override>>;
  } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({
    scenario: options.scenario ?? "sample",
    stepMs: 5,
    trackScale: 0.01,
  });
  const mock = libraries;
  const appearance = { ...DEFAULT_APPEARANCE, layout: options.layout ?? "library" };
  cacheAppearance(appearance);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "appearance_get") return appearance;
      const answer = handleMockCommand(cmd, args, { libraries: mock });
      return cmd === "tracks_list" && options.tracks
        ? options.tracks(answer as TrackRow[])
        : answer;
    },
    { shouldMockEvents: true },
  );
  return calls;
}

const refuse = (error: unknown) => () =>
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  Promise.reject(error);

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

const row = (app: App, title: string) => app.screen.findByRole("region", { name: title });

/** The covers of a row: the buttons that open them. */
const tiles = (section: HTMLElement) => [
  ...section.querySelectorAll<HTMLElement>(".album-tile-button"),
];

const nameOf = (tile: HTMLElement) => tile.querySelector(".album-title")?.textContent ?? "";
const lineOf = (tile: HTMLElement) => tile.querySelector(".album-line")?.textContent ?? "";
const title = (app: App) => app.screen.getByRole("heading", { level: 1 }).textContent;
const back = (app: App) =>
  app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));

const ROWS = [
  "Reprendre",
  "Ajoutés récemment",
  "Les plus écoutés ces 30 derniers jours",
  "Favoris au hasard",
];

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute("data-layout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Accueil", () => {
  it("is where Kanade opens, with four rows of covers", async () => {
    backend();
    const app = await renderApp();
    await row(app, "Reprendre");
    expect(title(app)).toBe("Accueil");
    expect(app.screen.getByRole("button", { name: "Accueil" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(app.screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(
      expect.arrayContaining(ROWS),
    );
    for (const name of ROWS) expect(tiles(await row(app, name))).toHaveLength(8);
    // What each row says of its albums, then their artist.
    expect(lineOf(tiles(await row(app, ROWS[2]))[0])).toMatch(/^\d+ écoutes? · ./);
    expect(lineOf(tiles(await row(app, ROWS[3]))[0])).toMatch(/^\d+ favoris? · ./);
  });

  it("opens an album by a click, and comes back by « Précédent »", async () => {
    backend();
    const app = await renderApp();
    const [first] = tiles(await row(app, "Ajoutés récemment"));
    const name = nameOf(first);
    await app.user.click(first);
    await app.waitFor(() => {
      expect(title(app)).toBe(name);
    });
    await back(app);
    await row(app, "Ajoutés récemment");
    expect(title(app)).toBe("Accueil");
  });

  it("plays by the round button, and offers it again first", async () => {
    const calls = backend();
    const app = await renderApp();
    const section = await row(app, "Ajoutés récemment");
    const name = nameOf(tiles(section)[2]);
    await app.user.click(app.within(section).getByRole("button", { name: `Lire « ${name} »` }));
    await app.waitFor(() => {
      expect(calls.find((c) => c.cmd === "audio_add")?.args).toMatchObject({
        origin: { kind: "album", title: name },
      });
    });
    // Nothing moves under the mouse; once the page is opened again, it is there.
    await app.waitFor(() => {
      expect(localStorage.getItem("kanade.recents")).toContain(name);
    });
    await openPage(app, "Statistiques");
    await openPage(app, "Accueil");
    expect(nameOf(tiles(await row(app, "Reprendre"))[0])).toBe(name);
  });

  it("offers the lists played, and opens their page", async () => {
    backend();
    localStorage.setItem(
      "kanade.recents",
      JSON.stringify([
        { kind: "favorites" },
        { kind: "playlist", id: 2 },
        { kind: "auto", id: "recentlyAdded" },
      ]),
    );
    const app = await renderApp();
    const lists = tiles(await row(app, "Reprendre")).slice(0, 3);
    expect(nameOf(lists[0])).toBe("Favoris");
    expect(lineOf(lists[0])).toMatch(/^\d+ morceaux$/);
    expect(lineOf(lists[1])).toMatch(/^Liste · \d+ morceaux?$/);
    // The cover of its first track.
    await app.waitFor(() => {
      expect(
        app.within(app.screen.getByRole("region", { name: "Reprendre" })).getByText("Favoris"),
      ).toBeTruthy();
      expect(document.querySelector("img.home-list")).not.toBeNull();
    });
    const name = nameOf(lists[1]);
    await app.user.click(lists[1]);
    await app.waitFor(() => {
      expect(title(app)).toBe(name);
    });
    await back(app);
    // « Lire » on a list: its tracks that are there, from the list.
    const section = await row(app, "Reprendre");
    await app.user.click(app.within(section).getByRole("button", { name: `Lire « ${name} »` }));
    await app.waitFor(() => {
      expect(app.within(section).getByRole("button", { name: `Pause « ${name} »` })).toBeTruthy();
    });
    await app.user.click(tiles(section)[0]);
    await app.screen.findByRole("grid", { name: "Favoris" });
  });

  it("draws other favourites on demand, kept until Kanade is closed", async () => {
    backend();
    const app = await renderApp();
    const shown = async () => tiles(await row(app, "Favoris au hasard")).map(nameOf);
    const before = await shown();
    await app.user.click(app.screen.getByRole("button", { name: "En tirer d'autres" }));
    const after = await shown();
    expect(after).not.toEqual(before);
    await app.user.click(tiles(await row(app, "Reprendre"))[0]);
    await back(app);
    expect(await shown()).toEqual(after);
  });

  it("has the menu of an album on its covers", async () => {
    backend();
    const app = await renderApp();
    const [first] = tiles(await row(app, "Ajoutés récemment"));
    app.fireEvent.contextMenu(first);
    const menu = await app.screen.findByRole("menu");
    expect(app.within(menu).getByRole("menuitem", { name: /^Lire ensuite/ })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
  });

  it("opens on the music next time, once its box is unchecked", async () => {
    backend();
    const app = await renderApp();
    await row(app, "Reprendre");
    const box = app.screen.getByRole("checkbox", { name: "Ouvrir Kanade sur cette page" });
    await app.waitFor(() => {
      expect((box as HTMLInputElement).checked).toBe(true);
    });
    await app.user.click(box);
    await app.waitFor(() => {
      expect(localStorage.getItem("kanade.opensHome")).toBe("false");
    });
    app.cleanup();
    const again = await renderApp();
    await again.screen.findByRole("grid");
    expect(title(again)).toBe("Toute la musique");
    // The page itself is still there.
    await openPage(again, "Accueil");
    await row(again, "Reprendre");
  });

  it("leaves the wall of covers to open on itself", async () => {
    backend({ layout: "wall" });
    const app = await renderApp();
    await app.screen.findByRole("listbox", { name: /^Albums/ });
    expect(app.screen.queryByRole("region", { name: "Reprendre" })).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: /ouvrir le menu/i }));
    await openPage(app, "Accueil");
    await row(app, "Reprendre");
    expect(app.screen.queryByRole("checkbox", { name: /^Ouvrir Kanade/ })).toBeNull();
  });
});

describe("Accueil with little to offer", () => {
  it("is the welcome while there is no music, and fills as it is scanned", async () => {
    backend({ scenario: "empty" });
    const app = await renderApp();
    const add = await app.screen.findByRole("button", { name: "Ajouter un dossier…" });
    expect(title(app)).toBe("Bienvenue dans Kanade");
    expect(app.screen.queryByRole("region", { name: "Reprendre" })).toBeNull();
    await app.user.click(add);
    await row(app, "Ajoutés récemment");
    expect(title(app)).toBe("Accueil");
  });

  it("says why a folder cannot be added", async () => {
    backend({
      scenario: "empty",
      overrides: { library_add: refuse({ code: "too_broad", root: "C:\\" }) },
    });
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("button", { name: "Ajouter un dossier…" }));
    expect((await app.screen.findByRole("alert")).textContent).not.toBe("");
  });

  it("leaves out a row with nothing in it", async () => {
    backend({
      // Two favourites, on albums of their own; never anything played.
      tracks: (rows) =>
        rows
          .filter((r) => r[1] === 1)
          .map((r, i) => [...r.slice(0, 21), i < 1, ...r.slice(22)] as unknown as TrackRow),
      overrides: { listening_history: () => ({ texts: [""], listens: [], hours: [] }) },
    });
    const app = await renderApp();
    await row(app, "Ajoutés récemment");
    expect(app.screen.queryByRole("region", { name: "Reprendre" })).toBeNull();
    expect(app.screen.queryByRole("region", { name: ROWS[2] })).toBeNull();
    expect(tiles(await row(app, "Favoris au hasard"))).toHaveLength(1);
    // The same one would come again.
    expect(app.screen.queryByRole("button", { name: "En tirer d'autres" })).toBeNull();
  });

  it("says when nothing can be played", async () => {
    backend({ tracks: (rows) => rows.filter((r) => r[1] === 3) });
    const app = await renderApp();
    await app.screen.findByText(/^Aucun album à lire pour l'instant/);
    expect(app.screen.queryByRole("region", { name: "Ajoutés récemment" })).toBeNull();
  });

  it("shows the rest when the listens and the playlists cannot be read", async () => {
    const locked = refuse({ code: "database", message: "locked" });
    backend({ overrides: { listening_history: locked, playlists_get: locked } });
    const app = await renderApp();
    await row(app, "Ajoutés récemment");
    expect(app.screen.queryByRole("region", { name: "Reprendre" })).toBeNull();
  });

  it("says why the tracks cannot be read", async () => {
    backend({ overrides: { tracks_list: refuse({ code: "database", message: "locked" }) } });
    const app = await renderApp();
    expect((await app.screen.findByRole("alert")).textContent).toContain(
      "Impossible de lire les morceaux",
    );
  });
});
