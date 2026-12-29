import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import {
  clickRow,
  columnById,
  COLUMN_MAX,
  COLUMN_MIN,
  moveTo,
  nextSort,
  NO_SELECTION,
  selectAll,
  statusLine,
  totals,
  type Context,
  type Selection,
  type Track,
  type TrackView,
} from "../lib/tracks";
import { ColumnsMenu } from "./ColumnsMenu";
import { JumpTo } from "./JumpTo";
import { ListExport } from "./ListExport";
import { PlayingMark } from "./PlayingMark";
import { TrackMenu } from "./TrackMenu";
import { useFollows } from "../lib/follow";
import { trackStarts } from "../lib/jump";
import { MAX_RATING, ratingText, useMarks, type Marker } from "../lib/marks";
import { usePlayback } from "../lib/player";
import type { Reveal } from "../lib/navigation";
import { usePlaying } from "../lib/playing";
import { dropBefore, stepBefore } from "../lib/playlists";
import { useCover } from "../lib/covers";
import { useLibraryLayout, useRowHeight } from "../lib/useAppearance";

/** Every row has this height: the table draws only the rows on screen. */
const OVERSCAN = 8;
/** jsdom and a hidden window have no height: as many rows as a small screen. */
const FALLBACK_HEIGHT = 600;
const RESIZE_STEP = 16;
/** A row pressed then moved this far is dragged (a playlist's, KAN-31; the queue's, KAN-114). */
export const DRAG_START = 5;
/** Dragged this near the top or bottom, the list scrolls. */
export const DRAG_EDGE = 32;

const FLAGS = { present: null, missing: "introuvable", unreadable: "illisible" } as const;

/** The heart and the stars are centred; numbers to the right. */
function cellClass(column: { id: string; numeric: boolean }): string | undefined {
  if (column.id === "favorite" || column.id === "rating") return "mark-cell";
  return column.numeric ? "num" : undefined;
}

/** Keys that rate the selected tracks (KAN-32): 0 takes the rating away. */
const RATING_KEY = /^Digit[0-5]$/;

/**
 * The heart and the stars of a row. Clicked with the mouse, they leave the
 * keyboard to the list (the 0 to 5 keys, the menu) and the selection as it
 * is.
 */
function MarkButton({
  label,
  on,
  onPress,
  children,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={on ? "mark on" : "mark"}
      aria-label={label}
      aria-pressed={on}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
      // A heart clicked twice is not a track to play.
      onDoubleClick={(event) => {
        event.stopPropagation();
      }}
    >
      {children}
    </button>
  );
}

function Heart({ track, mark }: { track: Track; mark: Marker }) {
  return (
    <MarkButton
      label="Favori"
      on={track.favorite}
      onPress={() => {
        mark([track.id], { favorite: !track.favorite });
      }}
    >
      ♥
    </MarkButton>
  );
}

/** Five stars; the one of the track's rating, clicked again, takes it away. */
function Stars({ track, mark }: { track: Track; mark: Marker }) {
  return (
    <span className="stars" title={ratingText(track.rating)}>
      {Array.from({ length: MAX_RATING }, (_, i) => i + 1).map((n) => (
        <MarkButton
          key={n}
          label={ratingText(n)}
          on={track.rating >= n}
          onPress={() => {
            mark([track.id], { rating: track.rating === n ? 0 : n });
          }}
        >
          ★
        </MarkButton>
      ))}
    </span>
  );
}

/** A playlist's tracks, in its order (KAN-31): they move and leave it. */
export interface Ordered {
  /** Takes these tracks out of the list. */
  onRemove: (ids: number[]) => void;
  /** Moves these tracks, in their order, before that one, or to the end (null). */
  onMove: (ids: number[], before: number | null) => void;
}

interface Props {
  /** In the order shown. */
  tracks: Track[];
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
  /** Tracks of an offline library: greyed. */
  offline: Set<number>;
  /** Name of the list, for screen readers. */
  label: string;
  /** A playlist: in its own order, not sorted by a column. */
  ordered?: Ordered;
  /**
   * A playlist by rule or an automatic one (KAN-57): in its own order too,
   * but its tracks neither move nor leave it by hand.
   */
  fixedOrder?: boolean;
  /**
   * A track to bring forward (KAN-93): selected, in the middle of the
   * screen, the list taking the keyboard. Once for each one given.
   */
  show?: Reveal | null;
}

export function TrackTable({
  tracks,
  view,
  onView,
  context,
  offline,
  label,
  ordered,
  fixedOrder = false,
  show = null,
}: Props) {
  /** In the playlist's order: no column sorts it. */
  const inOrder = ordered !== undefined || fixedOrder;
  // The médiathèque's rows are airier, a playlist's have their covers (KAN-66).
  const libraryLayout = useLibraryLayout();
  const covered = libraryLayout && inOrder;
  const rowHeight = useRowHeight(covered ? "covered" : libraryLayout ? "airy" : "track");
  const mark = useMarks();
  const playback = usePlayback();
  /** The track the player has, marked wherever it is listed (KAN-96). */
  const playing = usePlaying();
  /** Whether the list goes to it by itself (KAN-163). */
  const follows = useFollows();
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(FALLBACK_HEIGHT);
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    focus: Track;
    tracks: Track[];
  } | null>(null);
  /** Where dragged rows would go: before the row at this index. */
  const [dropAt, setDropAt] = useState<number | null>(null);
  /** A drag just ended: the click it makes is not a selection. */
  const dragged = useRef(false);

  const columns = view.columns
    .filter((c) => c.visible)
    .flatMap((c) => {
      const def = columnById(c.id);
      return def ? [{ ...def, width: c.width }] : [];
    });
  const template = columns.map((c) => `${c.width}px`).join(" ");
  const width = columns.reduce((sum, c) => sum + c.width, 0);

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(tracks.length, Math.ceil((scrollTop + height) / rowHeight) + OVERSCAN);
  const page = Math.max(1, Math.floor(height / rowHeight) - 1);

  // The viewport's height, followed as the window is resized.
  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setHeight(element.clientHeight || FALLBACK_HEIGHT);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const indexOf = useMemo(() => new Map(tracks.map((t, i) => [t.id, i])), [tracks]);
  /** The last track brought forward: each one once. */
  const shown = useRef<Reveal | null>(null);

  /** The row at `index` seen whole: under the header, over the foot of the list. */
  function onScreen(index: number, from: number, tall: number): boolean {
    const top = index * rowHeight - from;
    return top >= 0 && top <= tall - 2 * rowHeight;
  }

  // The list changes under the user (a scan adds tracks): the first row on
  // screen stays where it is; or the track the list went to, while it is on
  // screen (KAN-163): a page just opened is sorted again as its sort is read.
  // At its top, a list without that track stays there.
  const anchor = useRef<{ id: number; index: number } | null>(null);
  /**
   * The tracks of a playlist moved by the user (Alt+↑/↓, a drag): the next
   * list brings them on screen. Any other new list (a scan, a heart, the
   * playlists read again) leaves the view where it is (KAN-89).
   */
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (moved.current) {
      moved.current = false;
      if (focusIndex >= 0) {
        reveal(focusIndex);
        return;
      }
    }
    const kept = anchor.current;
    const index = kept ? tracks.findIndex((t) => t.id === kept.id) : -1;
    if (kept && index >= 0 && index !== kept.index) {
      scrollTo(scrollTop + (index - kept.index) * rowHeight);
    }
    // On a new list only: a scroll of the user's is not undone. The anchor
    // itself follows every render, in the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new list only, as said
  }, [tracks]);
  useLayoutEffect(() => {
    const gone = [shown.current?.track, follows ? playing.id : null]
      .map((id) => indexOf.get(id ?? Number.NaN))
      .find((index) => index !== undefined && onScreen(index, scrollTop, height));
    const top = gone ?? (scrollTop > 0 ? Math.floor(scrollTop / rowHeight) : tracks.length);
    anchor.current = top < tracks.length ? { id: tracks[top].id, index: top } : null;
  });

  function scrollTo(value: number) {
    // The grid is always drawn: its element is there once mounted.
    const element = scroller.current as HTMLDivElement;
    element.scrollTop = Math.max(0, value);
    // As it went: no further than the end of the list, where nothing
    // scrolled says nothing (onScroll).
    setScrollTop(element.scrollTop);
  }

  /** The row at `index` on screen, scrolling as little as needed. */
  function reveal(index: number) {
    const rowTop = index * rowHeight;
    const visible = height - rowHeight; // under the header
    if (rowTop < scrollTop) scrollTo(rowTop);
    else if (rowTop + rowHeight > scrollTop + visible) scrollTo(rowTop + rowHeight - visible);
  }

  /** The row at `index` in the middle of the list. */
  function center(index: number) {
    // A list just drawn has not had its height measured yet: read it.
    const seen = (scroller.current as HTMLDivElement).clientHeight || height;
    scrollTo(index * rowHeight - Math.floor((seen - 2 * rowHeight) / 2));
  }

  // The focused track may have left the list (a scan removed it): no focus.
  const focusIndex = indexOf.get(selection.focus ?? Number.NaN) ?? -1;
  const selected = useMemo(
    () => tracks.filter((t) => selection.ids.has(t.id)),
    [tracks, selection.ids],
  );

  /**
   * The track of the player the list last went to by itself (KAN-163): each
   * one once, as it comes or as the list is opened. The user scrolls as they
   * like in between.
   */
  const followed = useRef<number | null>(null);
  // At every render, as most have nothing to do: one that could not be gone
  // to (not in this list, a row being dragged, a menu open) waits for the
  // next. Before the one below: a track asked for wins.
  useLayoutEffect(() => {
    if (playing.id === followed.current) return;
    if (playing.id === null) {
      followed.current = null;
      return;
    }
    const index = indexOf.get(playing.id);
    if (!follows || index === undefined || menu !== null || dropAt !== null) return;
    const element = scroller.current as HTMLDivElement;
    // Folded in Modules (KAN-157): nothing scrolls out of sight. Unfolded,
    // the list is measured, so drawn again.
    if (element.closest("[hidden]")) return;
    followed.current = playing.id;
    if (!onScreen(index, element.scrollTop, element.clientHeight || height)) center(index);
  });

  useLayoutEffect(() => {
    if (show === null || shown.current === show) return;
    const index = indexOf.get(show.track);
    // Not listed (yet): looked for again in the next list.
    if (index === undefined) return;
    shown.current = show;
    setSelection({ ids: new Set([show.track]), anchor: show.track, focus: show.track });
    center(index);
    (scroller.current as HTMLDivElement).focus({ preventScroll: true });
    // Once per track given: the list's height changing later moves nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [show, indexOf]);

  /** A new selection, its row `index` brought on screen. */
  function select(next: Selection, index: number) {
    setSelection(next);
    reveal(index);
  }

  /** The row under the mouse, if any. */
  function rowAt(event: MouseEvent): number {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
    return row ? Number(row.dataset.index) : -1;
  }

  function onClick(event: MouseEvent) {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    const index = rowAt(event);
    if (index < 0) return;
    const modifiers = { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey };
    select(clickRow(selection, tracks, tracks[index].id, modifiers), index);
  }

  /** The menu, about `focus` and the tracks selected as it opens. */
  function openMenu(x: number, y: number, focus: Track, next: Selection) {
    const chosen = tracks.filter((t) => next.ids.has(t.id));
    setMenu({ x, y, focus, tracks: chosen.length > 0 ? chosen : [focus] });
  }

  /** The tracks to play: the selection, else the one with the focus. */
  function toPlay(): number[] {
    if (selected.length > 0) return selected.map((t) => t.id);
    return focusIndex >= 0 ? [tracks[focusIndex].id] : [];
  }

  /**
   * A row double-clicked: Kanade's own player plays the list from it, as an
   * album plays on; another player plays it alone (its first click has made
   * it the selection). Enter plays a selection of several.
   */
  function onDoubleClick(event: MouseEvent) {
    const index = rowAt(event);
    if (index >= 0) playRow(index);
  }

  function playRow(index: number) {
    if (!playback) return;
    if (playback.builtin) {
      playback.playFrom(
        tracks.map((t) => t.id),
        index,
      );
    } else {
      playback.play([tracks[index].id], false);
    }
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

  /** In a playlist: Delete takes the tracks out, Alt+↑ or ↓ moves them one step. */
  function onOrderKey(event: KeyboardEvent<HTMLDivElement>, list: Ordered): boolean {
    // The selection, else the focused row.
    const ids = toPlay();
    if (ids.length === 0) return false;
    if (event.key === "Delete") {
      list.onRemove(ids);
      return true;
    }
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!event.altKey || step === undefined) return false;
    const before = stepBefore(
      tracks.map((t) => t.id),
      new Set(ids),
      step as -1 | 1,
    );
    if (before !== undefined) moveTracks(list, ids, before);
    return true;
  }

  function moveTracks(list: Ordered, ids: number[], before: number | null) {
    moved.current = true;
    list.onMove(ids, before);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Keys pressed on a header button or a column edge are theirs.
    if (event.target !== event.currentTarget || tracks.length === 0) return;
    if (ordered && onOrderKey(event, ordered)) {
      event.preventDefault();
      return;
    }
    const clamp = (index: number) => Math.max(0, Math.min(tracks.length - 1, index));
    const moves: Record<string, number> = {
      ArrowDown: focusIndex + 1,
      ArrowUp: focusIndex - 1,
      PageDown: focusIndex + page,
      PageUp: focusIndex - page,
      Home: 0,
      End: tracks.length - 1,
    };
    const here = clamp(focusIndex);
    if (event.key in moves) {
      event.preventDefault();
      const index = clamp(moves[event.key]);
      select(moveTo(selection, tracks, index, event.shiftKey), index);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      setSelection(selectAll(tracks, selection));
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      let next = selection;
      if (focusIndex < 0) {
        next = moveTo(selection, tracks, here, false);
        select(next, here);
      }
      const box = event.currentTarget.getBoundingClientRect();
      openMenu(box.left + 24, box.top + rowHeight * (here + 2) - scrollTop, tracks[here], next);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const ids = toPlay();
      if (ids.length === 1) playRow(tracks.findIndex((t) => t.id === ids[0]));
      else if (ids.length > 1) playback?.play(ids, false);
    } else if (event.key === " ") {
      event.preventDefault();
      select(
        clickRow(selection, tracks, tracks[here].id, { ctrl: event.ctrlKey, shift: false }),
        here,
      );
    } else if (RATING_KEY.test(event.code) && !event.ctrlKey && !event.altKey && !event.metaKey) {
      // 0 to 5 of the main keys rate the selection, else the track with
      // the focus; those of the keypad are the player's (KAN-75). By their
      // place: on an AZERTY keyboard, without Shift.
      event.preventDefault();
      const rated = selected.length > 0 ? selected : focusIndex >= 0 ? [tracks[focusIndex]] : [];
      if (rated.length > 0)
        mark(
          rated.map((t) => t.id),
          { rating: Number(event.code.slice(-1)) },
        );
    }
    // Letters are the player's, as in Winamp (KAN-75, PlayerKeys); « / »
    // first, they go to a title (JumpTo).
  }

  /** Where rows dragged to `clientY` over `body` would go: before the row at this index. */
  function dropIndex(clientY: number, body: HTMLElement): number {
    const top = body.getBoundingClientRect().top;
    return Math.max(0, Math.min(tracks.length, Math.round((clientY - top) / rowHeight)));
  }

  /**
   * A row of a playlist pressed: moved far enough, it is dragged, with the
   * rest of the selection if it is in it, and dropped between two rows.
   * Pointer events, not HTML drag and drop: Tauri takes the drops of the
   * window for folders (DropZone).
   */
  function onPointerDown(event: PointerEvent<HTMLDivElement>, list: Ordered) {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey) return;
    // A heart or a star is pressed, not dragged.
    if ((event.target as HTMLElement).closest("button")) return;
    const index = rowAt(event);
    if (index < 0) return;
    const pressed = tracks[index].id;
    const ids = selection.ids.has(pressed)
      ? tracks.filter((t) => selection.ids.has(t.id)).map((t) => t.id)
      : [pressed];
    const startY = event.clientY;
    const body = event.currentTarget;
    let moving = false;
    const move = (e: globalThis.PointerEvent) => {
      if (!moving && Math.abs(e.clientY - startY) < DRAG_START) return;
      moving = true;
      setDropAt(dropIndex(e.clientY, body));
      const box = scroller.current?.getBoundingClientRect();
      if (box && box.height > 0 && scroller.current) {
        if (e.clientY < box.top + DRAG_EDGE) scrollTo(scroller.current.scrollTop - rowHeight);
        else if (e.clientY > box.bottom - DRAG_EDGE) {
          scrollTo(scroller.current.scrollTop + rowHeight);
        }
      }
    };
    const up = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDropAt(null);
      if (!moving) return;
      dragged.current = true;
      const order = tracks.map((t) => t.id);
      moveTracks(list, ids, dropBefore(order, new Set(ids), dropIndex(e.clientY, body)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  /** A click on a header; with Maj, its column sorts second (KAN-113). */
  function sortBy(id: string, also: boolean) {
    onView({ ...view, sort: nextSort(view.sort, id, also) });
  }

  function resize(id: string, to: number) {
    const width = Math.round(Math.min(COLUMN_MAX, Math.max(COLUMN_MIN, to)));
    onView({ ...view, columns: view.columns.map((c) => (c.id === id ? { ...c, width } : c)) });
  }

  function startResize(event: PointerEvent, id: string, from: number) {
    event.preventDefault();
    const startX = event.clientX;
    const move = (e: globalThis.PointerEvent) => {
      resize(id, from + e.clientX - startX);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }

  // Not again at each scroll (KAN-86).
  const list = useMemo(() => totals(tracks), [tracks]);
  const rows = tracks.slice(first, last);

  return (
    <div
      className={`track-table${covered ? " track-table-covered" : ""}`}
      style={{ "--track-row-height": `${String(rowHeight)}px` } as CSSProperties}
    >
      <div className="track-toolbar">
        <ListExport tracks={tracks} view={view} context={context} />
        <ColumnsMenu view={view} onView={onView} />
      </div>
      {/* The grid takes the keyboard; clicks on rows reach it from them. */}
      <div
        ref={scroller}
        className="track-scroll"
        role="grid"
        aria-label={label}
        aria-rowcount={tracks.length + 1}
        aria-colcount={columns.length}
        aria-multiselectable="true"
        aria-activedescendant={
          // Only a row drawn: a reader looks the element up (KAN-89).
          focusIndex >= first && focusIndex < last ? `track-${tracks[focusIndex].id}` : undefined
        }
        tabIndex={0}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <div className="track-head" role="rowgroup" style={{ width }}>
          <div
            className="track-row"
            role="row"
            aria-rowindex={1}
            style={{ gridTemplateColumns: template }}
          >
            {columns.map((c) => {
              // A playlist keeps its own order.
              const sorted = !inOrder && view.sort?.column === c.id;
              const then = inOrder || view.sort?.then?.column !== c.id ? null : view.sort.then;
              return (
                <div
                  key={c.id}
                  role="columnheader"
                  className={c.numeric ? "num" : undefined}
                  aria-sort={sorted ? (view.sort?.descending ? "descending" : "ascending") : "none"}
                >
                  <button
                    type="button"
                    className="sort-btn"
                    disabled={inOrder}
                    // aria-sort tells the first column; the second is said here.
                    aria-label={
                      then
                        ? `${c.label}, tri secondaire ${then.descending ? "décroissant" : "croissant"}`
                        : undefined
                    }
                    title="Maj+clic : trier ensuite par cette colonne"
                    onClick={(event) => {
                      sortBy(c.id, event.shiftKey);
                    }}
                  >
                    {c.label}
                    {sorted && (
                      <span aria-hidden="true">{view.sort?.descending ? " ▼" : " ▲"}</span>
                    )}
                    {then && (
                      <span className="sort-then" aria-hidden="true">
                        {then.descending ? " ▼" : " ▲"}
                        <sup>2</sup>
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="col-resize"
                    aria-label={`Largeur de la colonne ${c.label} : ${c.width} pixels`}
                    title="Glisser, ou flèches gauche et droite, pour changer la largeur"
                    onPointerDown={(event) => {
                      startResize(event, c.id, c.width);
                    }}
                    onKeyDown={(event) => {
                      const step = { ArrowLeft: -RESIZE_STEP, ArrowRight: RESIZE_STEP }[event.key];
                      if (step === undefined) return;
                      event.preventDefault();
                      resize(c.id, c.width + step);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
        <div
          className="track-body"
          role="rowgroup"
          style={{ height: tracks.length * rowHeight, width }}
          onPointerDown={
            ordered
              ? (event) => {
                  onPointerDown(event, ordered);
                }
              : undefined
          }
        >
          {dropAt !== null && (
            <div className="drop-line" style={{ top: dropAt * rowHeight - 1 }} aria-hidden="true" />
          )}
          {rows.map((track, k) => {
            const index = first + k;
            const isSelected = selection.ids.has(track.id);
            const flag = FLAGS[track.status];
            const classes = ["track-row"];
            const now = track.id === playing.id;
            if (now) classes.push("current-track");
            if (isSelected) classes.push("selected");
            if (index === focusIndex) classes.push("focused");
            if (flag !== null || offline.has(track.libraryId)) classes.push("dim");
            return (
              <div
                key={track.id}
                id={`track-${track.id}`}
                role="row"
                aria-rowindex={index + 2}
                aria-selected={isSelected}
                data-index={index}
                className={classes.join(" ")}
                style={{ top: index * rowHeight, gridTemplateColumns: template }}
              >
                {columns.map((c) => (
                  <div key={c.id} role="gridcell" className={cellClass(c)}>
                    {c.id === "favorite" ? (
                      <Heart track={track} mark={mark} />
                    ) : c.id === "rating" ? (
                      <Stars track={track} mark={mark} />
                    ) : c.id === "title" && covered ? (
                      // The artist under the title, drawn by the CSS: not
                      // a second text for a search of the page.
                      <span className="cell-title" data-artist={track.artist}>
                        {c.text(track, context)}
                      </span>
                    ) : (
                      c.text(track, context)
                    )}
                    {c.id === "title" && flag && <span className="track-flag">{flag}</span>}
                    {/* Drawn before the title (App.css), said after it. */}
                    {c.id === "title" && now && <PlayingMark playing={playing.playing} />}
                    {c.id === "title" && covered && <RowCover track={track} />}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <JumpTo
        label="Aller au titre"
        count={tracks.length}
        at={focusIndex}
        starts={(index, wanted) => trackStarts(tracks[index], wanted)}
        nameOf={(index) => tracks[index].title}
        onJump={(index) => {
          setSelection(moveTo(selection, tracks, index, false));
          center(index);
        }}
        list={scroller}
      />
      <p className="status-line">
        {statusLine(list, selected.length > 1 ? totals(selected) : null)}
      </p>
      {menu && (
        <TrackMenu
          x={menu.x}
          y={menu.y}
          tracks={menu.tracks}
          focus={menu.focus}
          root={context.libraryRoots?.get(menu.focus.libraryId)}
          onRemove={
            ordered
              ? () => {
                  ordered.onRemove(menu.tracks.map((t) => t.id));
                }
              : undefined
          }
          onClose={() => {
            setMenu(null);
            scroller.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** A row's cover, in a playlist of the médiathèque (KAN-66). */
function RowCover({ track }: { track: Track }) {
  const url = useCover(track.id, track.modifiedMs, "small");
  return url ? (
    <img className="row-cover" src={url} alt="" />
  ) : (
    <span className="row-cover" aria-hidden="true">
      ♪
    </span>
  );
}
