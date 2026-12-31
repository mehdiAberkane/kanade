// @vitest-environment jsdom
// What the built-in player plays, marked (KAN-96), as a user meets it: the
// track it has in the lists and in an album's tracks, the list its queue
// was played from in the columns, and « Depuis » in the « En cours » column
// and the queue. The fake backend plays the fake tracks.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { PlayerState } from "../lib/audio";
import { cacheAppearance, DEFAULT_APPEARANCE, type Layout } from "../lib/appearance";

let libraries: MockLibraries | undefined;

/** The fake Rust side, the appearance in `layout`; `refused`, a command that fails. */
function backend(layout: Layout = "library", refused = { cmd: "" }) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  const appearance = { ...DEFAULT_APPEARANCE, layout };
  // As the window's storage keeps it: the layout from the first render.
  cacheAppearance(appearance);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "appearance_get") return appearance;
      if (cmd === refused.cmd) {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- as Tauri rejects: a plain object
        return Promise.reject({ code: "database", message: "gone" });
      }
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  /** Where each play said its tracks come from. */
  const origins = () =>
    calls.filter((c) => c.cmd === "audio_add").map((c) => (c.args as { origin: unknown }).origin);
  /** What the player has, and where it is in its track. */
  const player = () => mock.handle("audio_state", {}) as PlayerState;
  return { origins, player, mock };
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

const side = (app: App, name: string) => app.within(app.screen.getByRole("navigation", { name }));

/** A column's list, once read. */
const sideRead = async (app: App, name: string) =>
  app.within(await app.screen.findByRole("navigation", { name }));

const column = (app: App) =>
  app.within(app.screen.getByRole("complementary", { name: "En cours" }));

const bar = (app: App) => app.within(app.screen.getByRole("region", { name: "Lecteur" }));

/** The rows of a list, once drawn. */
async function rows(app: App, name: string) {
  const grid = await app.screen.findByRole("grid", { name });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

/** The rows the player's track is marked on. */
const marked = () => [...document.querySelectorAll(".track-row.current-track")];

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
});

describe("What plays, marked (KAN-96)", () => {
  it("marks the track playing and the library it comes from, and goes back to it", async () => {
    const { origins } = backend();
    const app = await renderApp();
    const libs = await sideRead(app, "Bibliothèques suivies");
    await app.user.click(await libs.findByRole("button", { name: /^Musique/ }));
    const list = await rows(app, "Musique");
    expect(marked()).toEqual([]);
    await app.user.dblClick(list[1]);
    await app.waitFor(() => {
      expect(marked()).toEqual([list[1]]);
    });
    expect(origins()).toEqual([{ kind: "library", id: expect.any(Number) as number }]);
    // Said after its title, drawn before it.
    expect(app.within(list[1]).getByTitle("En lecture").textContent).toBe("En lecture");
    // The library marked in the médiathèque, all the music not.
    expect(libs.getByRole("button", { name: /^Musique.*En lecture/ })).toBeTruthy();
    expect(libs.getByRole("button", { name: /^Toute la musique/ }).textContent).not.toMatch(
      /En lecture/,
    );

    // Paused: said so, the same track marked.
    await app.user.click(bar(app).getByRole("button", { name: "Pause" }));
    await app.waitFor(() => {
      expect(libs.getByRole("button", { name: /^Musique.*En pause/ })).toBeTruthy();
    });
    expect(app.within(list[1]).getByText("En pause")).toBeTruthy();

    // From another page, « Depuis » goes back to it.
    await app.user.click(side(app, "Pages").getByRole("button", { name: /^Statistiques/ }));
    await app.user.click(column(app).getByRole("button", { name: "la bibliothèque « Musique »" }));
    const again = await rows(app, "Musique");
    expect(marked()).toEqual([again[1]]);
  });

  it("pauses and resumes an album, then an artist, from where they are listed (KAN-174)", async () => {
    const { origins, player } = backend();
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const grid = app.within(await app.screen.findByRole("listbox"));
    const first = (await grid.findAllByTitle(/^Lire « /))[0].title.replace("Lire ", "");
    await app.user.click(grid.getByTitle(`Lire ${first}`));
    await app.user.click(await grid.findByTitle(`Pause ${first}`));
    const resume = await grid.findByTitle(`Reprendre ${first}`);
    expect(player().playing).toBe(false);
    await app.user.click(resume);
    expect(await grid.findByTitle(`Pause ${first}`)).toBeTruthy();
    expect(player().playing).toBe(true);
    expect(origins()).toHaveLength(1);
    // The others still offer to play.
    expect(grid.queryAllByTitle(/^(Pause|Reprendre) « /)).toHaveLength(1);

    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    const list = app.within(await app.screen.findByRole("listbox"));
    expect(list.queryAllByTitle(/^(Pause|Reprendre) « /)).toHaveLength(0);
    app.screen.getByRole("listbox").focus();
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(await list.findByTitle(/^Pause « /)).toBeTruthy();
    expect(origins()[1]).toMatchObject({ kind: "artist" });
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(await list.findByTitle(/^Reprendre « /)).toBeTruthy();
    expect(origins()).toHaveLength(2);
  });

  it("marks the playlist played, says it in the queue, and nothing once emptied", async () => {
    const { origins } = backend();
    const app = await renderApp();
    const lists = await sideRead(app, "Listes de lecture");
    await app.user.click(await lists.findByRole("button", { name: /^Apéro jazz/ }));
    const list = await rows(app, "Liste Apéro jazz");
    await app.user.click(app.screen.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(marked()).toEqual([list[0]]);
    });
    expect(origins()).toEqual([{ kind: "playlist", id: 1 }]);
    expect(lists.getByRole("button", { name: /^Apéro jazz.*En lecture/ })).toBeTruthy();
    // Its folder and the others are not marked.
    expect(lists.getByRole("button", { name: /^Soirées/ }).textContent).not.toMatch(/En lecture/);
    expect(column(app).getByText(/^Depuis/).textContent).toBe("Depuis la liste « Apéro jazz »");
    // The track is marked in the music's list too.
    await app.user.click(
      side(app, "Bibliothèques suivies").getByRole("button", { name: /^Toute/ }),
    );
    await rows(app, "Toute la musique");
    expect(marked()).toHaveLength(1);

    // The queue says it too; its « Depuis » goes there and closes it.
    await app.user.click(bar(app).getByRole("button", { name: "File d'attente" }));
    const queue = app.within(app.screen.getByRole("dialog", { name: "File d'attente" }));
    await app.user.click(queue.getByRole("button", { name: "la liste « Apéro jazz »" }));
    expect(app.screen.queryByRole("dialog", { name: "File d'attente" })).toBeNull();
    await rows(app, "Liste Apéro jazz");

    // Emptied: nothing plays, nothing marked.
    await app.user.click(bar(app).getByRole("button", { name: "File d'attente" }));
    await app.user.click(app.screen.getByRole("button", { name: "Vider la file d'attente" }));
    await app.waitFor(() => {
      expect(marked()).toEqual([]);
    });
    expect(lists.getByRole("button", { name: /^Apéro jazz/ }).textContent).not.toMatch(
      /En lecture/,
    );
  });

  it("says an album's or an artist's name, and marks the album's track", async () => {
    const { origins } = backend();
    const app = await renderApp();
    await rows(app, "Toute la musique");
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    const grid = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click(app.within(grid).getAllByRole("option")[0]);
    const page = app.within(await app.screen.findByRole("article"));
    const title = page.getByRole("heading", { level: 2 }).textContent;
    await app.user.click(page.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(document.querySelectorAll(".album-tracks .current-track")).toHaveLength(1);
    });
    expect(origins()[0]).toMatchObject({ kind: "album", title });
    // Only said: an album is no list to go to.
    const from = column(app).getByText(/^Depuis/);
    expect(from.textContent).toBe(`Depuis l'album « ${title} »`);
    expect(app.within(from).queryByRole("button")).toBeNull();

    // An artist's page.
    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    const artists = await app.screen.findByRole("listbox", { name: /^Artistes/ });
    await app.user.click(app.within(artists).getAllByRole("option")[0]);
    const artist = app.within(await app.screen.findByRole("article"));
    const name = artist.getByRole("heading", { level: 2 }).textContent;
    await app.user.click(artist.getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(column(app).getByText(/^Depuis/).textContent).toBe(`Depuis l'artiste « ${name} »`);
    });
  });

  it("says nothing of a list it does not know: removed since, or not read yet", async () => {
    mockIPC((cmd) => (cmd === "libraries_list" ? [] : null), { shouldMockEvents: true });
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { PlayingFrom } = await import("./PlayingFrom");
    const view = rtl.render(<PlayingFrom origin={{ kind: "playlist", id: 99 }} />);
    expect(view.container.textContent).toBe("");
  });

  it("marks the favourites' page, and in the classic layout its own columns", async () => {
    const { origins } = backend("classic");
    const app = await renderApp();
    const list = await rows(app, "Toute la musique");
    // A favourite first, then its page played.
    await app.user.click(app.within(list[0]).getByRole("button", { name: "Favori" }));
    await app.user.click(app.screen.getByRole("button", { name: /^Favoris/ }));
    await app.screen.findByRole("grid", { name: "Favoris" });
    await app.user.click(await app.screen.findByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(app.screen.getByRole("button", { name: /^Favoris.*En lecture/ })).toBeTruthy();
    });
    expect(origins()).toEqual([{ kind: "favorites" }]);

    // The music's page, its column of libraries: all the music marked.
    await app.user.click(app.screen.getByRole("button", { name: /^Musique/ }));
    const all = await rows(app, "Toute la musique");
    await app.user.dblClick(all[2]);
    await app.waitFor(() => {
      expect(
        side(app, "Bibliothèques suivies").getByRole("button", {
          name: /^Toute la musique.*En lecture/,
        }),
      ).toBeTruthy();
    });
    expect(app.screen.getByRole("button", { name: /^Favoris/ }).textContent).not.toMatch(
      /En lecture/,
    );
    // No « En cours » column: the queue says where it comes from.
    await app.user.click(bar(app).getByRole("button", { name: "File d'attente" }));
    expect(
      app.within(app.screen.getByRole("dialog", { name: "File d'attente" })).getByText(/^Depuis/)
        .textContent,
    ).toBe("Depuis « Toute la musique »");
  });
});

describe("« Lire » of the list that plays (KAN-124)", () => {
  it("pauses the list playing, resumes it, and still plays another", async () => {
    const { origins, player } = backend();
    const app = await renderApp();
    const lists = await sideRead(app, "Listes de lecture");
    await app.user.click(await lists.findByRole("button", { name: /^Apéro jazz/ }));
    await rows(app, "Liste Apéro jazz");
    const page = app.within(app.screen.getByRole("main"));
    const button = page.getByRole("button", { name: "Lire" });
    await app.user.click(button);
    // The same button, so that the keyboard stays on it.
    await page.findByRole("button", { name: "Pause" });
    expect(button.getAttribute("aria-label")).toBe("Pause");
    expect(button.className).toBe("play-big pauses");

    // Further in the list: paused, then resumed there.
    await app.user.click(bar(app).getByRole("button", { name: "Suivant" }));
    await app.user.click(button);
    await page.findByRole("button", { name: "Reprendre" });
    expect(button.className).toBe("play-big");
    const paused = player();
    expect(paused).toMatchObject({ playing: false, at: 1 });
    await app.user.click(button);
    await page.findByRole("button", { name: "Pause" });
    expect(player()).toMatchObject({ playing: true, at: 1 });
    expect(player().queueVersion).toBe(paused.queueVersion);
    expect(origins()).toHaveLength(1);

    // It follows the player's bar, and its keys.
    await app.user.click(bar(app).getByRole("button", { name: "Pause" }));
    await page.findByRole("button", { name: "Reprendre" });
    await app.user.keyboard("c");
    await page.findByRole("button", { name: "Pause" });

    // Another list, with the same tracks: it plays, and the first one is
    // « Lire » again.
    await app.user.click(lists.getByRole("button", { name: /^Ajouts récents/ }));
    await app.screen.findByRole("heading", { level: 1, name: "Ajouts récents" });
    await app.user.click(page.getByRole("button", { name: "Lire" }));
    await page.findByRole("button", { name: "Pause" });
    expect(origins()).toHaveLength(2);
    await app.user.click(lists.getByRole("button", { name: /^Apéro jazz/ }));
    expect(await page.findByRole("button", { name: "Lire" })).toBeTruthy();
  });

  it("plays what a search found, unless it holds the track playing", async () => {
    const { origins, player } = backend();
    const app = await renderApp();
    const list = await rows(app, "Toute la musique");
    await app.user.dblClick(list[0]);
    const page = app.within(app.screen.getByRole("main"));
    await page.findByRole("button", { name: "Pause" });
    const title = player().current?.title ?? "";
    const search = app.screen.getByRole("searchbox", { name: /^Rechercher/ });
    // The fake titles end with a number: another one's leaves it out.
    const other = app.within(list[2]).getAllByRole("gridcell")[0].firstChild?.textContent ?? "";
    expect(other).not.toBe(title);
    await app.user.type(search, `"${other}"`);
    const found = await page.findByRole("button", { name: "Lire les morceaux trouvés" });
    await app.user.click(found);
    await page.findByRole("button", { name: "Pause" });
    expect(origins()).toHaveLength(2);
  });

  it("says its word in the classic layout, and a failure where plays are said", async () => {
    const refused = { cmd: "" };
    const { mock } = backend("classic", refused);
    const app = await renderApp();
    const list = await rows(app, "Toute la musique");
    const page = app.within(app.screen.getByRole("main"));
    expect(page.getByRole("button", { name: "Lire « Toute la musique »" }).textContent).toBe(
      "Lire",
    );
    await app.user.dblClick(list[0]);
    const button = await page.findByRole("button", { name: "Pause" });
    expect(button.textContent).toBe("Pause");
    await app.user.click(button);
    await app.waitFor(() => {
      expect(button.textContent).toBe("Reprendre");
    });
    refused.cmd = "audio_control";
    await app.user.click(button);
    expect(await app.screen.findByText(/gone/)).toBeTruthy();
    expect(button.textContent).toBe("Reprendre");
    app.cleanup();

    // Another player chosen: what it plays is not known.
    mock.handle("player_set", { id: null });
    const again = await renderApp();
    await rows(again, "Toute la musique");
    expect(
      again.screen.getByRole("button", { name: "Lire « Toute la musique »" }).textContent,
    ).toBe("Lire");
  });
});
