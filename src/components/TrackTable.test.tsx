// @vitest-environment jsdom
// The table and the column chooser on their own, with what the page never
// gives them in the ordinary course: an empty list, a list that changes
// under the focus, a column this version does not know.
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Reveal } from "../lib/navigation";
import { askJump } from "../lib/jump";
import { defaultView, type Context, type Track, type TrackView } from "../lib/tracks";
import { ColumnsMenu, type ColumnsAt } from "./ColumnsMenu";
import { TrackTable } from "./TrackTable";
import { openSubMenu } from "../dev/testMenus";

const context: Context = { libraryNames: new Map([[1, "Musique"]]) };

function track(id: number, title: string): Track {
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
    path: `D:\\Musique\\${title}.flac`,
    title,
    artist: null,
    albumArtist: null,
    album: null,
    track: null,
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

function table(tracks: Track[], view: TrackView = defaultView(), show: Reveal | null = null) {
  return (
    <TrackTable
      tracks={tracks}
      view={view}
      onView={() => undefined}
      context={context}
      offline={new Set()}
      label="Musique"
      show={show}
    />
  );
}

const many = (count: number) =>
  Array.from({ length: count }, (_, i) => track(i + 1, `Titre ${String(i + 1)}`));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TrackTable", () => {
  it("draws an empty list, and the keys do nothing on it", async () => {
    render(table([]));
    const grid = screen.getByRole("grid", { name: "Musique" });
    expect(within(grid).getAllByRole("row")).toHaveLength(1);
    grid.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(grid.getAttribute("aria-activedescendant")).toBeNull();
    expect(screen.getByText("0 morceau · 0:00 · 0 octets")).toBeTruthy();
  });

  it("loses the focus when its track leaves the list", async () => {
    const { rerender } = render(table([track(1, "A"), track(2, "B")]));
    const grid = screen.getByRole("grid");
    grid.focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(grid.getAttribute("aria-activedescendant")).toBe("track-2");
    rerender(table([track(1, "A")]));
    expect(grid.getAttribute("aria-activedescendant")).toBeNull();
  });

  it("leaves out a column this version does not know", () => {
    const view: TrackView = {
      columns: [
        { id: "title", width: 200, visible: true },
        { id: "mood", width: 80, visible: true },
      ],
      sort: null,
    };
    render(table([track(1, "A")], view));
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Titre"]);
  });

  it("plays nothing outside the music's page, which gives the player", async () => {
    render(table([track(1, "A")]));
    const grid = screen.getByRole("grid");
    await userEvent.dblClick(screen.getAllByRole("row")[1]);
    grid.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("scrolls no further than its header asks, lower than a row (KAN-168)", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(20);
    render(table(many(100)));
    const grid = screen.getByRole("grid", { name: "Musique" });
    const { height } = (screen.getAllByRole("row")[1].parentElement as HTMLElement).style;
    grid.focus();
    await userEvent.keyboard("{End}");
    // 600 pixels high in jsdom: the last row at its foot.
    expect(grid.scrollTop).toBe(Number.parseInt(height, 10) - (600 - 20));
  });

  it("brings a track forward once it is listed, in the middle of the list (KAN-93)", () => {
    const show: Reveal = { kind: "track", track: 150 };
    const { rerender } = render(table(many(100), defaultView(), show));
    const grid = screen.getByRole("grid", { name: "Musique" });
    // Not listed yet: nothing chosen, nothing moved.
    expect(screen.queryAllByRole("row", { selected: true })).toHaveLength(0);
    expect(grid.scrollTop).toBe(0);
    // Listed now, the list 400 pixels high: in the middle of it, chosen,
    // the grid focused.
    Object.defineProperty(grid, "clientHeight", { value: 400, configurable: true });
    rerender(table(many(200), defaultView(), show));
    const height = Number.parseFloat(
      (grid.closest(".track-table") as HTMLElement).style.getPropertyValue("--track-row-height"),
    );
    expect(grid.scrollTop).toBe(149 * height - Math.floor((400 - 2 * height) / 2));
    expect(screen.getAllByRole("row", { selected: true }).map((r) => r.id)).toEqual(["track-150"]);
    expect(document.activeElement).toBe(grid);
    // Once: a new list leaves the user's scrolling alone.
    grid.scrollTop = 0;
    rerender(table(many(201), defaultView(), show));
    expect(grid.scrollTop).toBe(0);
    // Another, the list's height not measured: the screenful jsdom is given.
    Object.defineProperty(grid, "clientHeight", { value: 0, configurable: true });
    rerender(table(many(201), defaultView(), { kind: "track", track: 120 }));
    expect(grid.scrollTop).toBe(119 * height - Math.floor((600 - 2 * height) / 2));
    expect(screen.getAllByRole("row", { selected: true }).map((r) => r.id)).toEqual(["track-120"]);
  });

  it("draws the rows on screen after two jumps to the end of the list (KAN-115)", async () => {
    render(table(many(200)));
    const grid = screen.getByRole("grid");
    const height = Number.parseFloat(
      (grid.closest(".track-table") as HTMLElement).style.getPropertyValue("--track-row-height"),
    );
    // As a browser does: no further than the end, and a scroll said only
    // when it moved. 400 pixels high, the header of one row in them.
    const end = 201 * height - 400;
    let top = 0;
    Object.defineProperty(grid, "clientHeight", { value: 400 });
    Object.defineProperty(grid, "scrollTop", {
      get: () => top,
      set: (value: number) => {
        const next = Math.min(end, value);
        if (next === top) return;
        top = next;
        act(() => {
          grid.dispatchEvent(new Event("scroll"));
        });
      },
    });
    act(askJump);
    await userEvent.keyboard("titre 199");
    await userEvent.keyboard("{Backspace}{Backspace}{Backspace}200");
    expect(screen.getAllByRole("row", { selected: true }).map((r) => r.id)).toEqual(["track-200"]);
    // The first row on screen is drawn, with the ones kept above it.
    const drawn = screen.getAllByRole("row").slice(1);
    expect(Number(drawn[0].dataset.index)).toBe(Math.floor(end / height) - 8);
  });

  it("opens the box of « / » on a list that has rows (KAN-115)", () => {
    const { rerender } = render(table([]));
    act(askJump);
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(table([track(1, "A")]));
    act(askJump);
    expect(screen.getByRole("textbox", { name: "Aller au titre" })).toBe(document.activeElement);
  });

  it("opens the menu on the focused track even once unselected", async () => {
    render(table([track(1, "A"), track(2, "B")]));
    const grid = screen.getByRole("grid");
    grid.focus();
    await userEvent.keyboard("{ArrowDown}{Control>} {/Control}{ContextMenu}");
    expect(screen.queryAllByRole("row", { selected: true })).toHaveLength(0);
    const file = await openSubMenu({ screen, user: userEvent }, "Fichier");
    expect(file.textContent).toContain("Copier le chemin");
  });
});

describe("ColumnsMenu", () => {
  it("moves a column down, and names an unknown one by its id", async () => {
    const changes: TrackView[] = [];
    const view: TrackView = {
      columns: [
        { id: "title", width: 200, visible: true },
        { id: "mood", width: 80, visible: false },
      ],
      sort: null,
    };
    function Menu() {
      const [at, setAt] = useState<ColumnsAt>(null);
      return (
        <ColumnsMenu
          view={view}
          onView={(next) => {
            changes.push(next);
          }}
          at={at}
          onAt={setAt}
          sorts
        />
      );
    }
    render(<Menu />);
    await userEvent.click(screen.getByRole("button", { name: "Colonnes" }));
    expect(screen.getByRole("checkbox", { name: "mood" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Descendre Titre" }));
    expect(changes[0].columns.map((c) => c.id)).toEqual(["mood", "title"]);
    // Of the keys, only Échap closes it.
    await userEvent.keyboard("a");
    expect(screen.queryByRole("checkbox", { name: "mood" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("checkbox", { name: "mood" })).toBeNull();
  });
});
