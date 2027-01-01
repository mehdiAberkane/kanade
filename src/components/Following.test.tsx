// @vitest-environment jsdom
// The lists that go to the track playing (KAN-163): the table on its own,
// given what App gives it, then an album's page, then the setting as a user
// meets it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import { groupAlbums } from "../lib/albums";
import { DATA_IMPORTED } from "../lib/backup";
import { FollowContext, goToRow, useFollowSetting } from "../lib/follow";
import { NOTHING_PLAYING, PlayingContext } from "../lib/playing";
import type { Reveal } from "../lib/navigation";
import { defaultView, withCovers, type Context, type Track, type TrackView } from "../lib/tracks";
import { SETTINGS_SAVED } from "../lib/useSettings";
import { AlbumPage } from "./AlbumPage";
import { TrackTable, type Ordered } from "./TrackTable";

const context: Context = { libraryNames: new Map([[1, "Musique"]]) };

function track(id: number): Track {
  return {
    composer: null,
    sampleRate: null,
    bitDepth: null,
    codec: null,
    lossless: null,
    trackGain: null,
    albumGain: null,
    plays: 0,
    playedMs: null,
    skips: 0,
    id,
    libraryId: 1,
    status: "present",
    statusSinceMs: null,
    path: `D:\\Musique\\Disque\\Titre ${String(id)}.flac`,
    title: `Titre ${String(id)}`,
    artist: "A",
    albumArtist: "A",
    album: "Disque",
    track: id,
    disc: null,
    year: null,
    genre: null,
    format: "FLAC",
    durationMs: 60_000,
    bitrateKbps: null,
    size: 1,
    addedMs: null,
    modifiedMs: 0,
    hasCover: false,
    untitled: false,
    favorite: false,
    rating: 0,
  };
}

const many = (count: number, from = 1) => Array.from({ length: count }, (_, i) => track(i + from));

interface Shown {
  tracks?: Track[];
  playing?: number | null;
  follows?: boolean;
  show?: Reveal | null;
  ordered?: Ordered;
  view?: TrackView;
}

const ALL = many(300);

/** The table, 400 pixels high, as App shows it. */
function table({
  tracks = ALL,
  playing = null,
  follows = true,
  show = null,
  ordered,
  view = defaultView(),
}: Shown = {}) {
  return (
    <PlayingContext.Provider value={{ ...NOTHING_PLAYING, id: playing }}>
      <FollowContext.Provider value={follows}>
        <TrackTable
          tracks={tracks}
          view={view}
          onView={() => undefined}
          context={context}
          offline={new Set()}
          label="Musique"
          show={show}
          ordered={ordered}
        />
      </FollowContext.Provider>
    </PlayingContext.Provider>
  );
}

/** jsdom measures nothing: the list is taken for a screenful, 600 pixels. */
const TALL = 600;
const grid = () => screen.getByRole("grid", { name: "Musique" });
const rowHeight = () =>
  Number.parseFloat(
    (grid().closest(".track-table") as HTMLElement).style.getPropertyValue("--track-row-height"),
  );
/** Where the list is with the row at `index` in its middle. */
const middle = (index: number) => index * rowHeight() - Math.floor((TALL - 2 * rowHeight()) / 2);
const scrollTo = (top: number) => {
  grid().scrollTop = top;
  fireEvent.scroll(grid());
};

let libraries: MockLibraries | undefined;

afterEach(async () => {
  cleanup();
  libraries?.dispose();
  libraries = undefined;
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
});

describe("A list with no player nor playlist around it", () => {
  const press = (key: string, held: KeyboardEventInit = {}) =>
    fireEvent.keyDown(grid(), { key, ...held });

  it("keeps its rows for itself, whatever the key or the place they are let go on", () => {
    render(table());
    const row = screen.getAllByRole("row")[1];
    fireEvent.click(row);
    for (const held of [{}, { ctrlKey: true }, { shiftKey: true }]) press("Enter", held);
    fireEvent.click(screen.getAllByRole("row")[2], { shiftKey: true });
    press("Enter");

    const under = document.createElement("div");
    document.elementFromPoint = () => under;
    for (const taker of ["queue", "3"]) {
      under.dataset.takes = taker;
      const at = (type: string, on: EventTarget, clientX: number) => {
        act(() => {
          on.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }));
        });
      };
      at("pointerdown", row, 300);
      at("pointermove", window, 50);
      at("pointerup", window, 50);
    }
    Reflect.deleteProperty(document, "elementFromPoint");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("row", { selected: true })).toHaveLength(2);
  });

  it("has an empty line under the title of a track without an artist, beside the covers", () => {
    render(
      table({ tracks: [{ ...track(1), artist: null }], view: withCovers(defaultView(), true) }),
    );
    const title = screen.getByText("Titre 1").closest(".cell-title");
    expect(title?.querySelector(".cell-artist")?.textContent).toBe("");
  });
});

describe("A list and the track playing (KAN-163)", () => {
  it("goes to each new track out of sight, and stays still for one in sight", () => {
    const { rerender } = render(table());
    expect(grid().scrollTop).toBe(0);
    rerender(table({ playing: 201 }));
    expect(grid().scrollTop).toBe(middle(200));
    // The next one is on screen: nothing moves under the mouse.
    rerender(table({ playing: 202 }));
    expect(grid().scrollTop).toBe(middle(200));
    // Looking elsewhere, the user is brought to the next all the same.
    scrollTo(0);
    expect(grid().scrollTop).toBe(0);
    rerender(table({ playing: 203 }));
    expect(grid().scrollTop).toBe(middle(202));
    rerender(table({ playing: 1 }));
    expect(grid().scrollTop).toBe(0);
  });

  it("counts as out of sight a row half under the header, or half over the foot", () => {
    const { rerender } = render(table({ playing: 100 }));
    const seen = Math.floor((TALL - 2 * rowHeight()) / rowHeight());
    scrollTo(50 * rowHeight());
    // Whole at the top, whole at the foot.
    rerender(table({ playing: 51 }));
    rerender(table({ playing: 51 + seen }));
    expect(grid().scrollTop).toBe(50 * rowHeight());
    rerender(table({ playing: 52 + seen }));
    expect(grid().scrollTop).toBe(middle(51 + seen));
    scrollTo(50 * rowHeight() + 1);
    rerender(table({ playing: 51 }));
    expect(grid().scrollTop).toBe(middle(50));
  });

  it("opens where the track is, and leaves the user alone until the next", () => {
    const { rerender } = render(table({ playing: 150 }));
    expect(grid().scrollTop).toBe(middle(149));
    scrollTo(0);
    // The list read again, a heart, a pause: no new track.
    rerender(table({ playing: 150, tracks: [...ALL] }));
    expect(grid().scrollTop).toBe(0);
    // The player emptied, then the same track again.
    rerender(table({ playing: null }));
    expect(grid().scrollTop).toBe(0);
    rerender(table({ playing: 150 }));
    expect(grid().scrollTop).toBe(middle(149));
  });

  it("keeps what is chosen, and where the keyboard is", () => {
    const { rerender } = render(table());
    fireEvent.click(screen.getAllByRole("row")[3]);
    const chosen = () => screen.queryAllByRole("row", { selected: true }).map((r) => r.id);
    expect(chosen()).toEqual(["track-3"]);
    const focused = document.activeElement;
    rerender(table({ playing: 250 }));
    expect(grid().scrollTop).toBe(middle(249));
    expect(document.activeElement).toBe(focused);
    scrollTo(0);
    expect(chosen()).toEqual(["track-3"]);
  });

  it("does not move for a track it does not list, and goes to it once it does", () => {
    const { rerender } = render(table({ tracks: many(100), playing: 40 }));
    const at = grid().scrollTop;
    // A search hides the new one, or it is in another library.
    rerender(table({ tracks: many(100), playing: 250 }));
    expect(grid().scrollTop).toBe(at);
    // The search is cleared.
    rerender(table({ playing: 250 }));
    expect(grid().scrollTop).toBe(middle(249));
  });

  it("stays on the track when the list is sorted again, as a page's sort is read", () => {
    const { rerender } = render(table({ playing: 150 }));
    const reversed = [...ALL].reverse();
    rerender(table({ playing: 150, tracks: reversed }));
    // At the same place on screen, one row lower in the list.
    expect(grid().scrollTop).toBe(middle(150));
    // A list without it stays at its top.
    cleanup();
    const again = render(table({ playing: 999 }));
    again.rerender(table({ playing: 999, tracks: reversed }));
    expect(grid().scrollTop).toBe(0);
  });

  it("lets a track asked for win over the one playing", () => {
    render(table({ playing: 150, show: { kind: "track", track: 20 } }));
    expect(grid().scrollTop).toBe(middle(19));
    expect(screen.getByRole("row", { selected: true }).id).toBe("track-20");
  });

  it("waits while the menu of a row is open", async () => {
    mockIPC(() => null, { shouldMockEvents: true });
    const { rerender } = render(table());
    fireEvent.contextMenu(screen.getAllByRole("row")[2]);
    expect(screen.getByRole("menu")).toBeTruthy();
    rerender(table({ playing: 250 }));
    expect(grid().scrollTop).toBe(0);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    expect(grid().scrollTop).toBe(middle(249));
  });

  it("waits while a row of a playlist is dragged", () => {
    const moves: number[][] = [];
    const ordered: Ordered = {
      onRemove: () => undefined,
      onMove: (ids) => {
        moves.push(ids);
      },
    };
    const { rerender } = render(table({ ordered }));
    document.elementFromPoint = () => null;
    const pointer = (type: string, on: EventTarget, clientY: number) => {
      act(() => {
        on.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientY }));
      });
    };
    pointer("pointerdown", screen.getAllByRole("row")[2], 60);
    pointer("pointermove", window, 120);
    rerender(table({ ordered, playing: 250 }));
    expect(grid().scrollTop).toBe(0);
    pointer("pointerup", window, 120);
    expect(moves).toEqual([[2]]);
    expect(grid().scrollTop).toBe(middle(249));
  });

  it("waits to be unfolded, in Modules (KAN-157)", () => {
    const folded = (hidden: boolean, playing: number | null) => (
      <div hidden={hidden}>{table({ playing })}</div>
    );
    const { rerender, container } = render(folded(true, 250));
    const element = container.querySelector(".track-scroll") as HTMLElement;
    expect(element.scrollTop).toBe(0);
    rerender(folded(false, 250));
    expect(element.scrollTop).toBe(middle(249));
  });

  it("never moves by itself once the setting is off", () => {
    const { rerender } = render(table({ playing: 150, follows: false }));
    expect(grid().scrollTop).toBe(0);
    rerender(table({ playing: 250, follows: false }));
    expect(grid().scrollTop).toBe(0);
  });
});

describe("An album's page and the track playing (KAN-163)", () => {
  /** Each row 30 pixels high, in a page 300 pixels high. */
  function measured() {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(9_000);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const page = document.querySelector(".album-page") as HTMLElement;
      const at = [...document.querySelectorAll(".album-tracks [data-index]")].indexOf(this);
      return at < 0 ? new DOMRect(0, 0, 0, 300) : new DOMRect(0, at * 30 - page.scrollTop, 0, 30);
    });
  }

  function page(count: number, playing: number | null, follows = true) {
    const [album] = groupAlbums(ALL.length === count ? ALL : many(count));
    return (
      <PlayingContext.Provider value={{ ...NOTHING_PLAYING, id: playing }}>
        <FollowContext.Provider value={follows}>
          <style>{".album-page { overflow-y: auto; }"}</style>
          <AlbumPage
            album={album}
            offline={new Set()}
            context={{ libraryNames: new Map() }}
            trail={[]}
          />
        </FollowContext.Provider>
      </PlayingContext.Provider>
    );
  }
  const at = () => screen.getByRole("article").scrollTop;
  const drawn = () => document.querySelectorAll(".album-tracks [data-index]").length;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("goes to each new track out of sight", () => {
    mockIPC(() => null, { shouldMockEvents: true });
    measured();
    const { rerender } = render(page(300, 100));
    expect(at()).toBe(99 * 30 + 15 - 150);
    // In sight: still.
    rerender(page(300, 101));
    expect(at()).toBe(99 * 30 + 15 - 150);
    // Above the middle of the page's first screen: a browser stops at the top.
    rerender(page(300, 3));
    expect(at()).toBe(2 * 30 + 15 - 150);
    // Not one of its tracks, and the setting off.
    rerender(page(300, 999));
    rerender(page(300, 200, false));
    expect(at()).toBe(2 * 30 + 15 - 150);
  });

  it("draws the tracks as far as the one playing, but not thousands of them", () => {
    mockIPC(() => null, { shouldMockEvents: true });
    const { rerender } = render(page(5_600, null));
    expect(drawn()).toBe(500);
    rerender(page(5_600, 501));
    expect(drawn()).toBe(1_000);
    rerender(page(5_600, 5_001));
    expect(drawn()).toBe(500);
  });

  it("goes nowhere when nothing scrolls", () => {
    render(<p>Une ligne</p>);
    const row = screen.getByText("Une ligne");
    goToRow(row);
    expect(document.documentElement.scrollTop).toBe(0);
  });
});

describe("Réglages › Lecture › Morceau en cours (KAN-163)", () => {
  function backend(refused = false) {
    const saved: unknown[] = [];
    libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
    const mock = libraries;
    mockIPC(
      (cmd, args?: InvokeArgs) => {
        if (cmd === "settings_set") saved.push(args);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
        if (cmd === "settings_get" && refused) return Promise.reject({ code: "database" });
        return handleMockCommand(cmd, args, { libraries: mock });
      },
      { shouldMockEvents: true },
    );
    return { saved, mock };
  }

  function Said() {
    return <p>{useFollowSetting() ? "suit" : "ne suit pas"}</p>;
  }

  it("is on at first, and off as soon as it is turned off", async () => {
    const { saved } = backend();
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { default: App } = await import("../App");
    rtl.render(<App />);
    const user = userEvent.setup();
    await openPage({ ...rtl, user }, "Réglages");
    await user.click(rtl.screen.getByRole("button", { name: "Lecture et son" }));
    const box = () =>
      rtl.screen.getByRole<HTMLInputElement>("checkbox", {
        name: "Suivre le morceau en cours dans la liste",
      });
    await rtl.waitFor(() => {
      expect(box().checked).toBe(true);
    });
    await user.click(box());
    expect(box().checked).toBe(false);
    expect(saved).toEqual([
      {
        settings: expect.objectContaining({ followPlaying: false, ignoreArticles: true }) as object,
      },
    ]);
    rtl.cleanup();
  });

  it("is read again once saved, and after a backup was brought in", async () => {
    const { mock } = backend();
    render(<Said />);
    expect(await screen.findByText("suit")).toBeTruthy();
    const settings = mock.handle("settings_get", {}) as object;
    for (const [followPlaying, said, event] of [
      [false, "ne suit pas", SETTINGS_SAVED],
      [true, "suit", DATA_IMPORTED],
    ] as const) {
      mock.handle("settings_set", { settings: { ...settings, followPlaying } });
      act(() => {
        window.dispatchEvent(new Event(event));
      });
      expect(await screen.findByText(said)).toBeTruthy();
    }
  });

  it("moves no list while it cannot be read", async () => {
    backend(true);
    render(<Said />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByText("ne suit pas")).toBeTruthy();
  });
});
