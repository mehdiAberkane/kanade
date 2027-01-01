// What a list of tracks answers to, whatever draws its rows: the table of
// the music's page (TrackTable) and an album's page (AlbumTracks, KAN-166).
// A click selects, a double click or Enter plays, a right click opens the
// menu, the arrows move, 0 to 5 rate, F makes favourites, Suppr asks for the
// bin, a drag carries to a playlist or to the queue. A row is an element that
// says its place, `data-index`; Ctrl and a click on the name of its artist or its
// album opens that page (KAN-217).
import { useEffect, useMemo, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { isMenuKey } from "./groups";
import { useMarks } from "./marks";
import { usePlayback } from "./player";
import { clickRow, moveTo, NO_SELECTION, selectAll, type Selection, type Track } from "./tracks";
import { comboOf, isCtrlArrow } from "./combos";
import { useBinning, withFile } from "./useBinning";
import { useKeys } from "./useKeys";
import { useGoTo } from "./reveal";
import { carry, takerAt, type Taker } from "./carry";
import { followDrag, scrollAtEdge } from "./drag";
import { messageOf } from "./libraries";
import { say } from "./notices";
import { addedText } from "./playlists";
import { usePlaylists } from "./usePlaylists";

/** Keys that rate the selected tracks (KAN-32): 0 takes the rating away. */
const RATING_KEY = /^Digit[0-5]$/;

/** The menu of the list, once asked for. */
export interface RowMenu {
  x: number;
  y: number;
  /** The track it opened on. */
  focus: Track;
  /** The tracks selected as it opened, in the list's order. */
  tracks: Track[];
}

interface Rows {
  /** The tracks drawn, in the order shown. */
  tracks: Track[];
  /**
   * What a double click plays on from its row; `tracks` unless only the
   * first of them are drawn.
   */
  all?: Track[];
  /** Brings the row at `index` on screen, scrolling as little as needed. */
  reveal: (index: number) => void;
  /** How many rows a page is, for Page up and Page down. */
  page: () => number;
  /** The rows selected as the list opens: those it was left with. */
  start?: Selection;
  /** Where the menu opens from the keyboard, on the row at `index`. */
  menuAt: (index: number) => { x: number; y: number };
  /** A playlist by hand: rows dragged over it change places. */
  order?: {
    over: (y: number, x: number) => void;
    drop: (ids: number[], y: number, x: number) => void;
    /** Let go, given up, or gone over what takes them. */
    end: () => void;
  };
}

/** The row under the mouse, if any. */
export function rowAt(event: MouseEvent): number {
  const row = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
  return row ? Number(row.dataset.index) : -1;
}

/** The artist or the album under the mouse (`rowNames`), if any. */
function wayOf(event: MouseEvent): { kind: "album" | "artist"; name?: string } | null {
  const named = (event.target as HTMLElement).closest<HTMLElement>("[data-go]");
  if (!named) return null;
  // One artist among those of the track; its album is the track's own.
  return named.dataset.go === "artist"
    ? { kind: "artist", name: named.dataset.name }
    : { kind: "album" };
}

/** Says on the page that Ctrl is held: the name under the mouse is then a link. */
function useCtrlShown() {
  useEffect(() => {
    const page = document.documentElement;
    const show = (event: globalThis.KeyboardEvent) => {
      page.toggleAttribute("data-ctrl", event.ctrlKey || event.metaKey);
    };
    const hide = () => {
      page.removeAttribute("data-ctrl");
    };
    window.addEventListener("keydown", show);
    window.addEventListener("keyup", show);
    // Let go in another window: its keyup never comes.
    window.addEventListener("blur", hide);
    return () => {
      hide();
      window.removeEventListener("keydown", show);
      window.removeEventListener("keyup", show);
      window.removeEventListener("blur", hide);
    };
  }, []);
}

export function useTrackRows({
  tracks,
  all = tracks,
  reveal,
  page,
  start = NO_SELECTION,
  menuAt,
  order,
}: Rows) {
  const mark = useMarks();
  const playback = usePlayback();
  const goTo = useGoTo();
  const binning = useBinning();
  const edit = usePlaylists()?.edit;
  const { map } = useKeys();
  const isFavoriteKey = (event: KeyboardEvent) => {
    const combo = comboOf(event);
    return combo !== null && map.favorite.includes(combo);
  };
  useCtrlShown();
  const [selection, setSelection] = useState<Selection>(start);
  const [menu, setMenu] = useState<RowMenu | null>(null);
  const indexOf = useMemo(() => new Map(tracks.map((t, i) => [t.id, i])), [tracks]);
  // The focused track may have left the list (a scan removed it): no focus.
  const focusIndex = indexOf.get(selection.focus ?? Number.NaN) ?? -1;
  const selected = useMemo(
    () => tracks.filter((t) => selection.ids.has(t.id)),
    [tracks, selection.ids],
  );

  /** A new selection, its row `index` brought on screen. */
  function select(next: Selection, index: number) {
    setSelection(next);
    reveal(index);
  }

  /** The menu, about `focus` and the tracks selected as it opens. */
  function openMenu(x: number, y: number, focus: Track, next: Selection) {
    const chosen = tracks.filter((t) => next.ids.has(t.id));
    setMenu({ x, y, focus, tracks: chosen.length > 0 ? chosen : [focus] });
  }

  /** The tracks a key is about: the selection, else the one with the focus. */
  function chosen(): number[] {
    if (selected.length > 0) return selected.map((t) => t.id);
    return focusIndex >= 0 ? [tracks[focusIndex].id] : [];
  }

  /** The tracks themselves, for what asks about them. */
  const chosenTracks = () =>
    selected.length > 0 ? selected : tracks.slice(focusIndex, focusIndex + 1);

  /**
   * A row double-clicked: Kanade's own player plays the list from it, as an
   * album plays on; another player plays it alone (its first click has made
   * it the selection). Enter plays a selection of several.
   */
  function playRow(index: number) {
    if (!playback) return;
    if (playback.builtin) {
      playback.playFrom(
        all.map((t) => t.id),
        index,
      );
    } else {
      playback.play([tracks[index].id], false);
    }
  }

  function onClick(event: MouseEvent) {
    const index = rowAt(event);
    if (index < 0) return;
    // Ctrl and a click on a name: its page, the rows chosen left as they are.
    const way = event.ctrlKey || event.metaKey ? wayOf(event) : null;
    if (way) {
      goTo.open(way.kind, tracks[index].id, way.name);
      return;
    }
    const modifiers = { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey };
    select(clickRow(selection, tracks, tracks[index].id, modifiers), index);
  }

  function onDoubleClick(event: MouseEvent) {
    const index = rowAt(event);
    if (index >= 0) playRow(index);
  }

  function onContextMenu(event: MouseEvent) {
    const index = rowAt(event);
    if (index < 0) return;
    event.preventDefault();
    const track = tracks[index];
    let next = selection;
    if (!selection.ids.has(track.id)) {
      next = clickRow(selection, tracks, track.id, { ctrl: false, shift: false });
      select(next, index);
    }
    openMenu(event.clientX, event.clientY, track, next);
  }

  /** Tracks let go over a playlist, or over the queue: added to it. */
  async function give(ids: number[], taker: Taker) {
    if (taker.kind === "queue") {
      playback?.play(ids, true);
      return;
    }
    try {
      const outcome = await edit?.({ kind: "add", id: taker.id, tracks: ids });
      if (outcome) say({ text: addedText(taker.name, outcome), gesture: outcome.gesture });
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  /**
   * A row pressed: moved far enough, it is dragged (KAN-184), with the rest
   * of the selection if it is in it, to a playlist of the left column or to
   * the queue; in a playlist by hand, between two rows too.
   */
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.ctrlKey || event.shiftKey || event.metaKey) return;
    // A heart or a star is pressed, not dragged.
    if ((event.target as HTMLElement).closest("button")) return;
    const index = rowAt(event);
    if (index < 0) return;
    const pressed = tracks[index].id;
    const ids = selection.ids.has(pressed) ? selected.map((t) => t.id) : [pressed];
    followDrag(event, {
      over: (under, y, x) => {
        const found = takerAt(under);
        // The column scrolls to the playlists further down.
        const column = under?.closest<HTMLElement>("[data-takes-within]");
        if (column) scrollAtEdge(column, y);
        carry({
          tracks: ids.length,
          x,
          y,
          taker: found?.taker ?? null,
          box: found?.element.getBoundingClientRect() ?? null,
        });
        if (found) order?.end();
        else order?.over(y, x);
      },
      drop: (under, y, x) => {
        const found = takerAt(under);
        if (found) void give(ids, found.taker);
        else order?.drop(ids, y, x);
      },
      end: () => {
        carry(null);
        order?.end();
      },
    });
  }

  function onKeyDown(event: KeyboardEvent) {
    // Keys pressed on a header button or a column edge are theirs.
    if (event.target !== event.currentTarget || tracks.length === 0) return;
    const clamp = (index: number) => Math.max(0, Math.min(tracks.length - 1, index));
    const moves: Record<string, () => number> = {
      ArrowDown: () => focusIndex + 1,
      ArrowUp: () => focusIndex - 1,
      PageDown: () => focusIndex + page(),
      PageUp: () => focusIndex - page(),
      Home: () => 0,
      End: () => tracks.length - 1,
    };
    const here = clamp(focusIndex);
    if (event.key in moves && !isCtrlArrow(event)) {
      event.preventDefault();
      const index = clamp(moves[event.key]());
      select(moveTo(selection, tracks, index, event.shiftKey), index);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      setSelection(selectAll(tracks, selection));
    } else if (isMenuKey(event)) {
      event.preventDefault();
      let next = selection;
      if (focusIndex < 0) {
        next = moveTo(selection, tracks, here, false);
        select(next, here);
      }
      const { x, y } = menuAt(here);
      openMenu(x, y, tracks[here], next);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const ids = chosen();
      if (ids.length === 0) return;
      if (event.ctrlKey || event.metaKey) {
        // Next; with Shift, at the end of the queue (KAN-182).
        if (playback?.builtin) playback.playNext(ids);
      } else if (event.shiftKey) {
        if (playback?.enqueue) playback.play(ids, true);
      } else if (ids.length === 1) playRow(tracks.findIndex((t) => t.id === ids[0]));
      else playback?.play(ids, false);
    } else if (event.key === " " && (event.ctrlKey || event.metaKey)) {
      // As in the Explorer; Space alone is the player's pause (KAN-180).
      event.preventDefault();
      select(clickRow(selection, tracks, tracks[here].id, { ctrl: true, shift: false }), here);
    } else if (RATING_KEY.test(event.code) && !event.ctrlKey && !event.altKey && !event.metaKey) {
      // 0 to 5 of the main keys rate the selection, else the track with
      // the focus; those of the keypad are the player's (KAN-75). By their
      // place: on an AZERTY keyboard, without Shift.
      event.preventDefault();
      const ids = chosen();
      if (ids.length > 0) mark(ids, { rating: Number(event.code.slice(-1)) });
    } else if (event.key === "Delete") {
      // To the bin, once asked (KAN-182). In a playlist by hand, the table
      // takes them out of it first.
      const files = withFile(chosenTracks());
      if (files.length === 0) return;
      event.preventDefault();
      if (!event.repeat) binning?.open(files);
    } else if (isFavoriteKey(event)) {
      const about = chosenTracks();
      if (about.length === 0) return;
      event.preventDefault();
      if (event.repeat) return;
      mark(
        about.map((t) => t.id),
        { favorite: !about.every((t) => t.favorite) },
      );
    }
    // Letters are the player's, as in Winamp (KAN-75, PlayerKeys); « / »
    // first, they go to a title (JumpTo).
  }

  return {
    selection,
    setSelection,
    /** The tracks selected, in the list's order. */
    selected,
    /** The row the keyboard is on; -1 for none. */
    focusIndex,
    /** Each track's row, by its id. */
    indexOf,
    chosen,
    menu,
    closeMenu: () => {
      setMenu(null);
    },
    /** What the element that holds the rows listens to; it takes the keyboard. */
    listeners: { onClick, onDoubleClick, onContextMenu, onKeyDown, onPointerDown },
  };
}
