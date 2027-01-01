import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  columnById,
  columnTracks,
  moveColumn,
  moveTo,
  nextSort,
  releaseColumn,
  resizeColumn,
  statusLine,
  totals,
  withCovers,
  type Context,
  type Selection,
  type Track,
  type TrackView,
} from "../lib/tracks";
import { ColumnsMenu, type ColumnsAt } from "./ColumnsMenu";
import { Icon } from "./Icon";
import { JumpTo } from "./JumpTo";
import { ListExport } from "./ListExport";
import { Marked } from "./Marked";
import { PlayingMark } from "./PlayingMark";
import { TrackMenu } from "./TrackMenu";
import { useFollows } from "../lib/follow";
import { trackStarts } from "../lib/jump";
import { formatNumber } from "../lib/libraries";
import { MAX_RATING, ratingText, useMarks, type Marker } from "../lib/marks";
import { isSearching, useNavigation, type Reveal } from "../lib/navigation";
import { usePlaying } from "../lib/playing";
import { dropBefore, stepBefore } from "../lib/playlists";
import { searchWords } from "../lib/search";
import { useCover } from "../lib/covers";
import { useLibraryLayout, useRowHeight } from "../lib/useAppearance";
import { rowAt, useTrackRows } from "../lib/useTrackRows";
import { DRAG_EDGE, DRAG_START } from "../lib/drag";
import { rowNames } from "./rowNames";

/** Every row has this height: the table draws only the rows on screen. */
const OVERSCAN = 8;
/** jsdom and a hidden window have no height: as many rows as a small screen. */
const FALLBACK_HEIGHT = 600;
const RESIZE_STEP = 16;

/** The columns a search looks in (`haystack`); the path only for its file name. */
const SEARCHED = new Set(["title", "artist", "albumArtist", "composer", "album", "genre"]);

/** How the list is shown (KAN-202). */
const DISPLAYS = [
  { covers: false, label: "Tableau serré", icon: "table" },
  { covers: true, label: "Lignes avec pochette", icon: "covers" },
] as const;

export const FLAGS = { present: null, missing: "introuvable", unreadable: "illisible" } as const;

/** The heart and the stars are centred; numbers to the right. */
function cellClass(column: { id: string; numeric: boolean }): string | undefined {
  if (column.id === "favorite" || column.id === "rating") return "mark-cell";
  return column.numeric ? "num" : undefined;
}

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
  children: ReactNode;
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

export function Heart({ track, mark }: { track: Track; mark: Marker }) {
  return (
    <MarkButton
      label="Favori"
      on={track.favorite}
      onPress={() => {
        mark([track.id], { favorite: !track.favorite });
      }}
    >
      <Icon name="heart" size={16} filled={track.favorite} />
    </MarkButton>
  );
}

/**
 * How many tracks are chosen, read out as the choice grows (KAN-191): the
 * line of the totals says it to the eye alone. One is the row's to say.
 */
export function ChosenSaid({ count: chosen }: { count: number }) {
  return (
    <p className="sr-only" aria-live="polite">
      {chosen > 1 && `${formatNumber(chosen)} morceaux sélectionnés`}
    </p>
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
          <Icon name="star" size={16} filled={track.rating >= n} />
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
  /**
   * Where the page has a place for its tools and its totals (KAN-168), once
   * they are drawn; without it, they are a row of their own over the list.
   */
  bar?: ListBar;
  /** The page's heading says the totals: over the list, only the selection's. */
  told?: boolean;
}

/** Where a list's tools go, and its totals. */
interface ListBar {
  tools: HTMLElement | null;
  totals: HTMLElement | null;
}

/** Where the table of a place was left (KAN-167). */
interface TablePlace {
  scrollTop: number;
  selection: Selection;
  /** The track of the player it last went to. */
  followed: number | null;
}

/** The table of the place shown: another place, another table, where it was left. */
export function TrackTable(props: Props) {
  const { id } = useNavigation();
  return <PlacedTable key={id} {...props} />;
}

function PlacedTable({
  tracks,
  view,
  onView,
  context,
  offline,
  label,
  ordered,
  fixedOrder = false,
  show = null,
  bar,
  told = false,
}: Props) {
  /** In the playlist's order: no column sorts it. */
  const inOrder = ordered !== undefined || fixedOrder;
  // The médiathèque's rows are airier, a playlist's have their covers
  // (KAN-66); every list's, if the user chose them (KAN-202).
  const libraryLayout = useLibraryLayout();
  const always = libraryLayout && inOrder;
  const covered = always || view.covers === true;
  const rowHeight = useRowHeight(covered ? "covered" : libraryLayout ? "airy" : "track");
  const mark = useMarks();
  /** The track the player has, marked wherever it is listed (KAN-96). */
  const playing = usePlaying();
  /** Whether the list goes to it by itself (KAN-163). */
  const follows = useFollows();
  const { place, kept, keep } = useNavigation();
  /** Gone back to: this very place. Chosen anew, only one like it. */
  const [back] = useState(() => kept("table", true) as TablePlace | undefined);
  const [start] = useState(() => back ?? (kept("table") as TablePlace | undefined));
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(start?.scrollTop ?? 0);
  const [height, setHeight] = useState(FALLBACK_HEIGHT);
  /** Where dragged rows would go: before the row at this index. */
  const [dropAt, setDropAt] = useState<number | null>(null);
  /** A drag just ended: the click it makes is not a selection. */
  const dragged = useRef(false);
  /** Where a header dragged would go: before this column, or last (null). */
  const [columnDrop, setColumnDrop] = useState<{ before: string | null } | null>(null);
  /** The same for a header: its click does not sort. */
  const headerDragged = useRef(false);
  /** The panel of the columns: under its button, or where a header was right-clicked. */
  const [columnsAt, setColumnsAt] = useState<ColumnsAt>(null);
  const head = useRef<HTMLDivElement>(null);

  const columns = view.columns
    .filter((c) => c.visible)
    .flatMap((c) => {
      const def = columnById(c.id);
      return def ? [{ ...def, width: c.width, chosen: c.chosen === true }] : [];
    });
  // They share the width of the list (KAN-189): it scrolls under the least they take.
  const { template, least } = columnTracks(columns, covered);
  /** The artist has a column: under the title, they are only drawn (App.css). */
  const artistColumn = columns.some((c) => c.id === "artist");

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(tracks.length, Math.ceil((scrollTop + height) / rowHeight) + OVERSCAN);
  const rows = useTrackRows({
    tracks,
    start: start?.selection,
    reveal,
    page: () => Math.max(1, Math.floor(height / rowHeight) - 1),
    menuAt: (index) => {
      const box = (scroller.current as HTMLDivElement).getBoundingClientRect();
      return { x: box.left + 24, y: box.top + rowHeight * (index + 2) - scrollTop };
    },
  });
  const { selection, setSelection, selected, focusIndex, indexOf, menu, listeners } = rows;

  /** The words searched on the page, marked where the rows have them (KAN-173). */
  const words = useMemo(() => searchWords(place.query ?? ""), [place.query]);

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

  // Where it was left, before anything moves it; once, even when React runs
  // the effects twice, in development.
  const toRestore = useRef(start?.scrollTop ?? 0);
  useLayoutEffect(() => {
    if (toRestore.current > 0) scrollTo(toRestore.current);
    toRestore.current = 0;
  }, []);

  // Rows of another height (the covers, the density, the size of the text):
  // the first one on screen stays there.
  const drawnAt = useRef(rowHeight);
  useLayoutEffect(() => {
    if (drawnAt.current === rowHeight) return;
    scrollTo((scrollTop / drawnAt.current) * rowHeight);
    drawnAt.current = rowHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new height only, as said
  }, [rowHeight]);

  /** The last track brought forward: each one once, not again when gone back to. */
  const shown = useRef<Reveal | null>(back ? show : null);

  /** How high the header is, over the rows. */
  const headHeight = () => head.current?.offsetHeight || rowHeight;

  /** The row at `index` seen whole: under the header, over the foot of the list. */
  function onScreen(index: number, from: number, tall: number): boolean {
    const top = index * rowHeight - from;
    return top >= 0 && top <= tall - headHeight() - rowHeight;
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
    const visible = height - headHeight();
    if (rowTop < scrollTop) scrollTo(rowTop);
    else if (rowTop + rowHeight > scrollTop + visible) scrollTo(rowTop + rowHeight - visible);
  }

  /** The row at `index` in the middle of the list. */
  function center(index: number) {
    // A list just drawn has not had its height measured yet: read it.
    const seen = (scroller.current as HTMLDivElement).clientHeight || height;
    scrollTo(index * rowHeight - Math.floor((seen - headHeight() - rowHeight) / 2));
  }

  /**
   * The track of the player the list last went to by itself (KAN-163): each
   * one once, as it comes or as the list is opened. The user scrolls as they
   * like in between.
   */
  const followed = useRef<number | null>(
    // A search's results start at the first, not at the track playing.
    back?.followed ?? (start === undefined && isSearching(place) ? playing.id : null),
  );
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

  // At every render: what it went to is no state.
  useEffect(() => {
    keep("table", { scrollTop, selection, followed: followed.current } satisfies TablePlace);
  });

  function onClick(event: MouseEvent) {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    listeners.onClick(event);
  }

  /** In a playlist: Delete takes the tracks out, Alt+↑ or ↓ moves them one step. */
  function onOrderKey(event: KeyboardEvent<HTMLDivElement>, list: Ordered): boolean {
    // The selection, else the focused row.
    const ids = rows.chosen();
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
    // In a playlist, its own keys first; those of a header's button are its.
    if (
      ordered &&
      event.target === event.currentTarget &&
      tracks.length > 0 &&
      onOrderKey(event, ordered)
    ) {
      event.preventDefault();
      return;
    }
    listeners.onKeyDown(event);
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

  /** The header's cells, a column each. */
  const headers = () => [...(head.current as HTMLDivElement).children];

  /** How wide each column is on screen: those that share the room say only their part. */
  function seenWidths(): Map<string, number> {
    const cells = headers();
    return new Map(
      columns.map((c, i) => [c.id, cells[i].getBoundingClientRect().width || c.width]),
    );
  }

  function resize(id: string, to: number, seen: Map<string, number>) {
    onView({ ...view, columns: resizeColumn(view.columns, id, to, seen) });
  }

  function startResize(event: PointerEvent, id: string) {
    event.preventDefault();
    // The header under it is not dragged.
    event.stopPropagation();
    const startX = event.clientX;
    const seen = seenWidths();
    const move = (e: globalThis.PointerEvent) => {
      resize(id, (seen.get(id) as number) + e.clientX - startX, seen);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }

  /** A header pressed: moved far enough, its column goes where it is dropped. */
  function startMove(event: PointerEvent, id: string) {
    headerDragged.current = false;
    if (event.button !== 0) return;
    const startX = event.clientX;
    /** The first column whose middle is past the pointer. */
    const target = (x: number) => {
      const at = headers().findIndex((cell) => {
        const { left, width } = cell.getBoundingClientRect();
        return x < left + width / 2;
      });
      return at < 0 ? null : columns[at].id;
    };
    const move = (e: globalThis.PointerEvent) => {
      if (!headerDragged.current && Math.abs(e.clientX - startX) < DRAG_START) return;
      headerDragged.current = true;
      setColumnDrop({ before: target(e.clientX) });
    };
    const up = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setColumnDrop(null);
      if (!headerDragged.current) return;
      onView({ ...view, columns: moveColumn(view.columns, id, target(e.clientX)) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // Not again at each scroll (KAN-86).
  const list = useMemo(() => totals(tracks), [tracks]);
  const drawn = tracks.slice(first, last);

  const several = selected.length > 1;
  const said = statusLine(list, several ? totals(selected) : null);
  const status = (several || !told) && (
    <p className="status-line" title={said}>
      {said}
    </p>
  );
  const tools = (
    <>
      <ListExport tracks={tracks} view={view} context={context} />
      <ColumnsMenu
        view={view}
        onView={onView}
        at={columnsAt}
        onAt={setColumnsAt}
        sorts={!inOrder}
      />
      {!always && (
        <div className="display-choice" role="group" aria-label="Affichage de la liste">
          {DISPLAYS.map(({ covers, label, icon }) => (
            <button
              key={icon}
              type="button"
              className="btn icon"
              aria-label={label}
              title={label}
              aria-pressed={covered === covers}
              onClick={() => {
                onView(withCovers(view, covers));
              }}
            >
              <Icon name={icon} size={16} />
            </button>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div
      className={`track-table${covered ? " track-table-covered" : ""}`}
      style={{ "--track-row-height": `${String(rowHeight)}px` } as CSSProperties}
    >
      {bar ? (
        <>
          {bar.totals && createPortal(status, bar.totals)}
          {bar.tools && createPortal(tools, bar.tools)}
        </>
      ) : (
        <div className="track-toolbar">
          {status}
          <div className="list-tools">{tools}</div>
        </div>
      )}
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
        onDoubleClick={listeners.onDoubleClick}
        onContextMenu={(event) => {
          if ((event.target as Element).closest(".track-head")) {
            event.preventDefault();
            setColumnsAt({ x: event.clientX, y: event.clientY });
          } else listeners.onContextMenu(event);
        }}
      >
        <div className="track-head" role="rowgroup" style={{ minWidth: least }}>
          <div
            ref={head}
            className="track-row"
            role="row"
            aria-rowindex={1}
            style={{ gridTemplateColumns: template }}
          >
            {columns.map((c, i) => {
              const classes = [];
              if (c.numeric) classes.push("num");
              if (columnDrop?.before === c.id) classes.push("drop-before");
              if (columnDrop?.before === null && i === columns.length - 1) {
                classes.push("drop-after");
              }
              // A playlist keeps its own order.
              const sorted = !inOrder && view.sort?.column === c.id;
              const then = inOrder || view.sort?.then?.column !== c.id ? null : view.sort.then;
              return (
                <div
                  key={c.id}
                  role="columnheader"
                  className={classes.join(" ") || undefined}
                  onPointerDown={(event) => {
                    startMove(event, c.id);
                  }}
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
                    title="Maj+clic : trier ensuite par cette colonne. Glisser : la déplacer. Clic droit : choisir les colonnes"
                    onClick={(event) => {
                      if (!headerDragged.current) sortBy(c.id, event.shiftKey);
                    }}
                  >
                    <span className="sort-name">{c.label}</span>
                    {sorted && <SortMark descending={view.sort?.descending} />}
                    {then && (
                      <span className="sort-then" aria-hidden="true">
                        <SortMark descending={then.descending} />
                        <sup>2</sup>
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="col-resize"
                    aria-label={`Largeur de la colonne ${c.label} : ${c.chosen ? `${String(c.width)} pixels` : "automatique"}`}
                    title="Glisser, ou flèches gauche et droite, pour changer la largeur. Double clic : largeur automatique"
                    onPointerDown={(event) => {
                      startResize(event, c.id);
                    }}
                    onDoubleClick={(event) => {
                      // Not a track of the list to play.
                      event.stopPropagation();
                      onView({ ...view, columns: releaseColumn(view.columns, c.id) });
                    }}
                    onKeyDown={(event) => {
                      const step = { ArrowLeft: -RESIZE_STEP, ArrowRight: RESIZE_STEP }[event.key];
                      if (step === undefined) return;
                      event.preventDefault();
                      const seen = seenWidths();
                      resize(c.id, (seen.get(c.id) as number) + step, seen);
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
          style={{ height: tracks.length * rowHeight, minWidth: least }}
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
          {drawn.map((track, k) => {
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
                      // The artist under the title. When they have their own
                      // column, drawn by the CSS: not a second text for a
                      // search of the page.
                      <span
                        className="cell-title"
                        data-artist={artistColumn ? track.artist : undefined}
                      >
                        <Marked text={c.text(track, context)} words={words} />
                        {!artistColumn && (
                          <span className="cell-artist">
                            {rowNames(track.artist ?? "", "artist", words)}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="cell-text">
                        {c.id === "artist" || c.id === "album" ? (
                          rowNames(c.text(track, context), c.id, words)
                        ) : SEARCHED.has(c.id) ? (
                          <Marked text={c.text(track, context)} words={words} />
                        ) : (
                          c.text(track, context)
                        )}
                      </span>
                    )}
                    {c.id === "title" && flag && <span className="badge">{flag}</span>}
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
      <ChosenSaid count={selected.length} />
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
            rows.closeMenu();
            scroller.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** The way a column is sorted, beside its name. */
function SortMark({ descending = false }: { descending?: boolean }) {
  return <Icon name={descending ? "descending" : "ascending"} size={16} />;
}

/** A row's cover (KAN-66, KAN-202). */
function RowCover({ track }: { track: Track }) {
  const url = useCover(track.id, track.modifiedMs, "small");
  return url ? (
    <img className="row-cover" src={url} alt="" />
  ) : (
    <span className="row-cover" aria-hidden="true">
      <Icon name="music" />
    </span>
  );
}
