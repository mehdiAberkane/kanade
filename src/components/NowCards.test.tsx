// @vitest-environment jsdom
// What the « En cours » column says under the track playing (KAN-220): what
// comes next, the other tracks of its album, other albums of its artist.
// Tracks made by hand, so that each test knows what plays.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE } from "../lib/appearance";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

const LOVELY = "A Love Supreme";

interface Sample {
  album: string;
  year: number | null;
  titles: string[];
  disc?: number;
  /** One not on the disk. */
  gone?: string;
}

const SAMPLE: Sample[] = [
  { album: "Blue Train", year: 1958, titles: ["Blue Train", "Moment's Notice"] },
  { album: "Giant Steps", year: 1960, titles: ["Giant Steps", "Naima"] },
  {
    album: LOVELY,
    year: 1965,
    titles: ["Acknowledgement", "Resolution", "Pursuance", "Psalm"],
  },
  { album: "Sans date", year: null, titles: ["Inédit", "Autre prise"] },
];

/** The first fake tracks, which the fake player knows, turned into `samples`. */
function written(mock: MockLibraries, samples: Sample[]): TrackRow[] {
  const rows = mock.handle("tracks_list", undefined) as TrackRow[];
  let at = 0;
  return samples.flatMap(({ album, year, titles, disc, gone }) =>
    titles.map((title, i) => {
      const row = rows[at++];
      row[2] = title === gone ? 1 : 0;
      row[4] = `D:\\Musique\\${album}\\${String(disc ?? 1)}-${String(i + 1)}.flac`;
      row[5] = title;
      row[6] = "John Coltrane";
      row[7] = null;
      row[8] = album;
      row[9] = i + 1;
      row[10] = disc ?? null;
      row[11] = year;
      row[13] = "FLAC";
      return row;
    }),
  );
}

/** The fake Rust side, its music by hand. */
function backend(options: { samples?: Sample[]; overrides?: Record<string, Override> } = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries?.dispose();
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  const tracks = written(mock, options.samples ?? SAMPLE);
  /** The track named `title`. */
  const id = (title: string) => tracks.find((row) => row[5] === title)?.[0] ?? 0;
  cacheAppearance(DEFAULT_APPEARANCE);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list") return tracks;
      if (cmd === "track_cover") return new Uint8Array(0);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls, id };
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

/** `title` played from the list of the music, and the column it opens. */
async function playing(app: App, title: string) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  const [cell] = await app.within(grid).findAllByText(title);
  await app.user.dblClick(cell);
  return app.screen.findByRole("complementary", { name: "En cours" });
}

const ownCard = (app: App, column: HTMLElement) =>
  app.within(column).findByRole("region", { name: "Sur cet album" });

/** What a card says, row by row. */
const rowsOf = (app: App, card: HTMLElement) =>
  app
    .within(card)
    .getAllByRole("listitem")
    .map((row) => row.textContent);

/** The cards, each with what it shows: true for open. */
const cards = (app: App) =>
  Object.fromEntries(
    app.screen
      .getAllByRole("button", { expanded: undefined })
      .filter((button) => button.classList.contains("now-card-fold"))
      .map((button) => [
        button.textContent.trim(),
        button.getAttribute("aria-expanded") === "true",
      ]),
  );

const fold = (app: App, title: string) => app.screen.getByRole("button", { name: title });

/** What the built-in player was told, last. */
const last = (calls: { cmd: string; args: InvokeArgs | undefined }[], cmd: string) =>
  calls.filter((call) => call.cmd === cmd).pop()?.args;

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("« Sur cet album »", () => {
  it("lists the album of the track playing, this one marked; a click jumps to another", async () => {
    const { calls, id } = backend();
    const app = await renderApp();
    const column = await playing(app, "Resolution");
    const card = await ownCard(app, column);
    expect(rowsOf(app, card)).toEqual([
      "1Acknowledgement",
      "2ResolutionEn lecture",
      "3Pursuance",
      "4Psalm",
    ]);
    const [, current] = app.within(card).getAllByRole("listitem");
    expect(current.getAttribute("aria-current")).toBe("true");

    // In the queue already: the music goes on from there.
    const { ids } = last(calls, "audio_add") as unknown as { ids: number[] };
    const queued = (title: string) => ids.indexOf(id(title));
    await app.user.click(app.within(card).getByRole("button", { name: /Psalm/ }));
    await app.waitFor(() => {
      expect(last(calls, "audio_control")).toEqual({
        control: { action: "jump", position: queued("Psalm"), id: id("Psalm") },
      });
    });
    await app.waitFor(async () => {
      expect(rowsOf(app, await ownCard(app, column))[3]).toBe("4PsalmEn lecture");
    });
    // Before the one playing too.
    await app.user.click(app.within(card).getByRole("button", { name: /Acknowledgement/ }));
    await app.waitFor(() => {
      expect(last(calls, "audio_control")).toEqual({
        control: { action: "jump", position: queued("Acknowledgement"), id: id("Acknowledgement") },
      });
    });
    expect(calls.filter((call) => call.cmd === "audio_add")).toHaveLength(1);
  });

  it("plays the album from the track clicked when the queue does not hold it", async () => {
    const { calls, id } = backend({ overrides: { audio_queue_ids: () => [] } });
    const app = await renderApp();
    const card = await ownCard(app, await playing(app, "Resolution"));
    await app.user.click(app.within(card).getByRole("button", { name: /Pursuance/ }));
    await app.waitFor(() => {
      expect(last(calls, "audio_add")).toMatchObject({
        ids: ["Acknowledgement", "Resolution", "Pursuance", "Psalm"].map(id),
        start: 2,
        origin: { kind: "album", title: LOVELY },
      });
    });
  });

  it("does so when the queue cannot be read", async () => {
    const { calls } = backend({
      overrides: { audio_queue_ids: () => Promise.reject(new Error("closed")) },
    });
    const app = await renderApp();
    const card = await ownCard(app, await playing(app, "Resolution"));
    await app.user.click(app.within(card).getByRole("button", { name: /Psalm/ }));
    await app.waitFor(() => {
      expect(last(calls, "audio_add")).toMatchObject({
        start: 3,
        origin: { kind: "album", title: LOVELY },
      });
    });
  });

  it("says each disc, and greys what is not on the disk", async () => {
    backend({
      samples: [
        { album: "Live", year: 1966, titles: ["Ouverture", "Suite"], disc: 1, gone: "Suite" },
        { album: "Live", year: 1966, titles: ["Rappel"], disc: 2 },
      ],
    });
    const app = await renderApp();
    const card = await ownCard(app, await playing(app, "Ouverture"));
    expect(rowsOf(app, card)).toEqual([
      "Disque 1",
      "1OuvertureEn lecture",
      "2Suite",
      "Disque 2",
      "1Rappel",
    ]);
    expect(app.within(card).getAllByRole("listitem")[2].className).toBe("dim");
  });

  it("opens the menu of a track, and gives the keyboard back to its row", async () => {
    backend();
    const app = await renderApp();
    const card = await ownCard(app, await playing(app, "Resolution"));
    const row = app.within(card).getByRole("button", { name: /Psalm/ });
    row.focus();
    app.fireEvent.contextMenu(row, { clientX: 20, clientY: 30 });
    const menu = await app.screen.findByRole("menu", { name: "Actions sur les morceaux" });
    expect(app.within(menu).getByRole("menuitem", { name: /^Lire ensuite/ })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(row);
  });
});

describe("« Du même artiste »", () => {
  it("shows other albums of the artist, a click opens one, a right click its menu", async () => {
    backend();
    const app = await renderApp();
    const column = await playing(app, "Naima");
    const card = await app.within(column).findByRole("region", { name: "Du même artiste" });
    expect(
      app
        .within(card)
        .getAllByRole("listitem")
        .map((tile) => tile.querySelector(".album-tile-button")?.textContent),
    ).toEqual([
      expect.stringContaining(LOVELY),
      "Sans date",
      expect.stringContaining("Blue Train"),
    ]);

    const tile = app.within(card).getByRole("button", { name: /^Blue Train/ });
    app.fireEvent.contextMenu(tile, { clientX: 20, clientY: 30 });
    expect(await app.screen.findByRole("menu")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();

    await app.user.click(tile);
    expect(await app.screen.findByRole("heading", { level: 1, name: "Blue Train" })).toBeTruthy();
  });

  it("is not there for an artist with one album, nor the album for a track by itself", async () => {
    backend({ samples: [{ album: "Seul", year: 1970, titles: ["Solo"] }] });
    const app = await renderApp();
    await playing(app, "Solo");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(app.screen.queryByRole("region", { name: "Sur cet album" })).toBeNull();
    expect(app.screen.queryByRole("region", { name: "Du même artiste" })).toBeNull();
  });
});

describe("the cards of « En cours »", () => {
  it("fold and unfold with their title, and stay so", async () => {
    backend();
    const app = await renderApp();
    await ownCard(app, await playing(app, "Resolution"));
    expect(cards(app)).toEqual({ Ensuite: true, "Sur cet album": true, "Du même artiste": true });
    await app.user.click(fold(app, "Ensuite"));
    await app.user.click(fold(app, "Du même artiste"));
    const folded = { Ensuite: false, "Sur cet album": true, "Du même artiste": false };
    expect(cards(app)).toEqual(folded);
    expect(app.screen.queryByRole("button", { name: /^Blue Train/ })).toBeNull();

    // As at the next launch.
    app.cleanup();
    const again = await renderApp();
    await ownCard(again, await again.screen.findByRole("complementary", { name: "En cours" }));
    expect(cards(again)).toEqual(folded);
    await again.user.click(fold(again, "Ensuite"));
    expect(cards(again)).toEqual({ ...folded, Ensuite: true });
    await again.user.click(fold(again, "Ensuite"));
    expect(localStorage.getItem("kanade.nowCards")).toBe(
      JSON.stringify({ closed: ["artist", "next"], first: null }),
    );
  });

  it("are all open when what was kept says nothing of them, or cannot be read", async () => {
    const opened = '{"closed":[],"first":"album"}';
    for (const kept of ["null", "{", '{"closed":["autre"],"first":4}', opened]) {
      localStorage.setItem("kanade.nowCards", kept);
      backend();
      const app = await renderApp();
      await ownCard(app, await playing(app, "Resolution"));
      expect(Object.values(cards(app))).toEqual([true, true, true]);
      app.cleanup();
      localStorage.removeItem("kanade.playing");
    }
  });

  it("are « Ensuite » alone until the tracks are read", async () => {
    const { id } = backend({ overrides: { tracks_list: () => new Promise(() => undefined) } });
    const app = await renderApp();
    const { invoke } = await import("@tauri-apps/api/core");
    const ids = ["Resolution", "Psalm"].map(id);
    await app.act(() => invoke("audio_add", { ids, mode: "play", start: 0 }));
    await app.screen.findByRole("region", { name: "Ensuite" });
    expect(cards(app)).toEqual({ Ensuite: true });
  });

  it("fold for the time of the window when its storage refuses", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    backend();
    const app = await renderApp();
    await ownCard(app, await playing(app, "Resolution"));
    await app.user.click(fold(app, "Ensuite"));
    expect(cards(app).Ensuite).toBe(false);
  });

  /** A column `height` high: a title is 38 px, what is over the cover 44, its titles 90. */
  function laidOut(height: () => number) {
    const watched: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(changed: () => void) {
          watched.push(changed);
        }
        observe() {
          // Told by hand.
        }
        unobserve() {
          // Nothing kept.
        }
        disconnect() {
          // Nothing kept.
        }
      },
    );
    const is = (element: HTMLElement, name: string) => element.classList.contains(name);
    const heightOf = (element: HTMLElement): number => {
      if (is(element, "now-column-frame")) return 200;
      if (is(element, "now-card")) return 38 + (element.children.length > 1 ? 100 : 0);
      return is(element, "now-next") || is(element, "now-album") || is(element, "album-tiles")
        ? 100
        : 0;
    };
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return is(this, "now-column") ? height() : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return is(this, "now-column") ? 268 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return heightOf(this);
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, is(this, "now-cards") ? 44 + 200 + 90 : 0, 0, 0);
    });
    return () => {
      for (const changed of watched) changed();
    };
  }

  it("fold by themselves when the room is short, « Ensuite » last, the cover first", async () => {
    let height = 1100;
    const resized = laidOut(() => height);
    document.documentElement.style.fontSize = "16px";
    backend();
    const app = await renderApp();
    const column = await playing(app, "Blue Train");
    await ownCard(app, column);
    const cover = () => (column.querySelector(".now-column-frame") as HTMLElement).style.width;
    const at = (px: number) => {
      height = px;
      app.act(resized);
      return { open: Object.values(cards(app)), cover: cover() };
    };
    const next = () =>
      app.within(app.screen.getByRole("region", { name: "Ensuite" })).getAllByRole("listitem");
    expect(at(1100)).toEqual({ open: [true, true, true], cover: "16.75rem" });
    expect(at(700)).toEqual({ open: [true, true, false], cover: "15.5rem" });
    expect(at(600)).toEqual({ open: [true, false, false], cover: "13.25rem" });
    expect(next()).toHaveLength(3);
    expect(at(480)).toEqual({ open: [true, false, false], cover: "8.5rem" });
    expect(next()).toHaveLength(2);
    expect(at(400)).toEqual({ open: [true, false, false], cover: "6.25rem" });
    expect(next()).toHaveLength(1);
    expect(at(380)).toEqual({ open: [false, false, false], cover: "8.25rem" });
    // Not laid out (the column hidden): as it was.
    expect(at(0).cover).toBe("8.25rem");

    // Unfolded by hand, a card takes the room of the others.
    await app.user.click(fold(app, "Sur cet album"));
    expect(at(480)).toEqual({ open: [false, true, false], cover: "10.5rem" });
    document.documentElement.style.fontSize = "";
  });
});
