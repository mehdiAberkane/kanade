import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from "react";
import {
  albumLine,
  ALBUM_SORTS,
  NO_ALBUM,
  TILE_SIZES,
  type Album,
  type AlbumSortColumn,
  type AlbumView,
  type Tiling,
} from "../lib/albums";
import { useCover } from "../lib/covers";
import { albumGroup, groupKey, useGroupPlay, type GroupMenuAsked } from "../lib/groups";
import { nameStarts } from "../lib/jump";
import { formatNumber } from "../lib/libraries";
import { rowAt } from "../lib/useTrackRows";
import { GroupMenu } from "./GroupMenu";
import { Icon } from "./Icon";
import { JumpTo } from "./JumpTo";
import { Slider } from "./Slider";
import { onPlayButton, TilePlay } from "./TilePlay";
import { isCtrlArrow } from "../lib/combos";

/** The title an album is shown by. */
export const titleOf = (album: Album) => album.title || NO_ALBUM;

/** Space between tiles, in pixels (also in App.css, .album-grid). */
const GAP = 16;
/** Under the cover: the title, the artist, the year and count. */
const TEXT_HEIGHT = 64;
/** Rows drawn above and below the screen. */
const OVERSCAN = 2;
/** jsdom and a hidden window have no size: a small screen's. */
const FALLBACK = { width: 900, height: 600 };

/** Where a grid or a list of names was left: what is focused and the scroll. */
export interface GridPlace {
  key: string | null;
  scrollTop: number;
}

/** At its top, on its first album. */
export const TOP: GridPlace = { key: null, scrollTop: 0 };

/** The tiles of the « Albums » tab: at the size chosen, three lines under each. */
function gridTiling(width: number, tile: number): Tiling {
  const columns = Math.max(1, Math.floor((width + GAP) / (tile + GAP)));
  return { columns, tile, gap: GAP, rowHeight: tile + TEXT_HEIGHT + GAP };
}

interface TilesProps {
  /** In the order shown. */
  albums: Album[];
  /** Name of the grid, for screen readers. */
  label: string;
  /** Albums all in an offline library: greyed. */
  offline: Set<number>;
  start: GridPlace;
  onOpen: (album: Album, scrollTop: number) => void;
  /** How the tiles are laid in this width. */
  tilingOf: (width: number) => Tiling;
  /** What a tile shows, this wide. */
  draw: (album: Album, tile: number) => ReactNode;
  /** Each time the scroll or the album focused changes. */
  onMoved?: (place: GridPlace) => void;
  /** « / » goes to a title: one list at a time takes it. */
  jumps?: boolean;
}

/**
 * The albums as tiles, only those on screen drawn: the grid of the
 * « Albums » tab, or the wall of covers (KAN-159).
 */
export function AlbumTiles(props: TilesProps) {
  const { albums, label, offline, start, onOpen, tilingOf, draw, onMoved, jumps = true } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(start.scrollTop);
  const [measured, setMeasured] = useState<typeof FALLBACK | null>(null);
  const [focus, setFocus] = useState(() =>
    Math.max(
      0,
      albums.findIndex((a) => a.key === start.key),
    ),
  );

  const groups = useGroupPlay();
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);

  const size = measured ?? FALLBACK;
  const { columns, tile, gap, rowHeight } = tilingOf(size.width);
  const rows = Math.ceil(albums.length / columns);
  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const lastRow = Math.min(rows, Math.ceil((scrollTop + size.height) / rowHeight) + OVERSCAN);
  const page = Math.max(1, Math.floor(size.height / rowHeight)) * columns;
  const current = Math.min(focus, albums.length - 1);

  // The grid's size, before it is first seen, then followed as the window is
  // resized. Hidden (a block of Modules folded), it keeps the one it had.
  useLayoutEffect(() => {
    // Set: the grid is drawn.
    const element = scroller.current as HTMLDivElement;
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(element);
      const sides = (parseFloat(paddingLeft) || 0) + (parseFloat(paddingRight) || 0);
      const width = element.clientWidth - sides;
      const height = element.clientHeight;
      setMeasured((before) => (width > 0 && height > 0 ? { width, height } : (before ?? FALLBACK)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Other columns or other tiles: the albums at the top of the screen stay
  // there, however far down the list.
  const known = measured !== null;
  const laid = useRef<{ columns: number; rowHeight: number } | null>(null);
  useLayoutEffect(() => {
    const before = laid.current;
    laid.current = known ? { columns, rowHeight } : null;
    if (before === null) return;
    const row = Math.floor(scrollTop / before.rowHeight);
    const into = scrollTop / before.rowHeight - row;
    scrollTo((Math.floor((row * before.columns) / columns) + into) * rowHeight);
    // The scroll is only read: it moves without changing the tiles.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [known, columns, rowHeight]);

  // Back from an album: where the grid was, the keyboard on it unless
  // something has it (the search field, over the wall).
  useEffect(() => {
    // Set: the grid is drawn.
    const element = scroller.current as HTMLDivElement;
    element.scrollTop = start.scrollTop;
    if (start.key !== null && document.activeElement === document.body) element.focus();
    // Once, as the grid comes back.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on mount only, as said
  }, []);

  const { key: focused } = albums[current];
  useEffect(() => {
    onMoved?.({ key: focused, scrollTop });
  }, [onMoved, focused, scrollTop]);

  function scrollTo(value: number) {
    const element = scroller.current as HTMLDivElement;
    element.scrollTop = Math.max(0, value);
    // As it went: no further than the end of the list.
    setScrollTop(element.scrollTop);
  }

  /** The tile `index` focused and on screen, scrolling as little as needed. */
  function moveFocus(index: number) {
    const next = Math.max(0, Math.min(albums.length - 1, index));
    setFocus(next);
    const top = Math.floor(next / columns) * rowHeight;
    // Clear of what floats over its foot, the player on the wall (App.css).
    const { paddingBottom } = getComputedStyle(scroller.current as HTMLDivElement);
    const seen = size.height - (parseFloat(paddingBottom) || 0);
    if (top < scrollTop) scrollTo(top);
    else if (top + rowHeight > scrollTop + seen) scrollTo(top + rowHeight - seen);
  }

  function onClick(event: MouseEvent) {
    const index = rowAt(event);
    if (index < 0) return;
    setFocus(index);
    if (onPlayButton(event)) groups?.play(albumGroup(albums[index]));
    else onOpen(albums[index], scrollTop);
  }

  function onContextMenu(event: MouseEvent) {
    const index = rowAt(event);
    if (index < 0) return;
    event.preventDefault();
    setFocus(index);
    setMenu({ x: event.clientX, y: event.clientY, group: albumGroup(albums[index]) });
  }

  /** The menu of the album under the keyboard, on its cover. */
  function menuFromKeys() {
    moveFocus(current);
    const element = scroller.current as HTMLDivElement;
    const box = element.getBoundingClientRect();
    setMenu({
      x: box.left + (current % columns) * (tile + gap) + tile / 2,
      y: box.top + Math.floor(current / columns) * rowHeight - element.scrollTop + tile / 2,
      group: albumGroup(albums[current]),
    });
  }

  // The grid is drawn for one album at least (the page says when there is none).
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = {
      ArrowRight: current + 1,
      ArrowLeft: current - 1,
      ArrowDown: current + columns,
      ArrowUp: current - columns,
      PageDown: current + page,
      PageUp: current - page,
      Home: 0,
      End: albums.length - 1,
    };
    if (event.key in moves && !isCtrlArrow(event)) {
      event.preventDefault();
      moveFocus(moves[event.key]);
      return;
    }
    const asked = groupKey(event);
    if (asked === null) return;
    event.preventDefault();
    if (asked === "open") onOpen(albums[current], scrollTop);
    else if (asked === "play") groups?.play(albumGroup(albums[current]));
    else menuFromKeys();
    // Letters are the player's, as in Winamp (KAN-75, PlayerKeys); « / »
    // first, they go to a title (JumpTo).
  }

  const shown = albums.slice(firstRow * columns, lastRow * columns);
  const count = albums.length;

  return (
    <>
      {/* The grid takes the keyboard; clicks on tiles reach it from them. */}
      <div
        ref={scroller}
        // The tile its menu is about stays marked.
        className={menu ? "album-scroll asked" : "album-scroll"}
        role="listbox"
        aria-label={label}
        aria-activedescendant={
          // Only a tile drawn: a reader looks the element up (KAN-89).
          current >= firstRow * columns && current < lastRow * columns
            ? `album-${current}`
            : undefined
        }
        tabIndex={0}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onContextMenu={onContextMenu}
      >
        <div className="album-body" style={{ height: rows * rowHeight }}>
          {shown.map((album, k) => {
            const index = firstRow * columns + k;
            const dim = album.tracks.every(
              (t) => t.track.status !== "present" || offline.has(t.track.libraryId),
            );
            return (
              <div
                key={album.key}
                id={`album-${index}`}
                role="option"
                aria-selected={index === current}
                aria-setsize={count}
                aria-posinset={index + 1}
                aria-label={`${titleOf(album)}, ${album.artist}, ${albumLine(album)}`}
                data-index={index}
                className={`album-tile${index === current ? " focused" : ""}${dim ? " dim" : ""}`}
                style={
                  {
                    top: Math.floor(index / columns) * rowHeight,
                    left: (index % columns) * (tile + gap),
                    width: tile,
                    "--cover": `${String(tile)}px`,
                  } as CSSProperties
                }
              >
                {draw(album, tile)}
                {/* Nothing of it can play: no button. */}
                {!dim && <TilePlay group={albumGroup(album)} />}
              </div>
            );
          })}
        </div>
      </div>
      {jumps && (
        <JumpTo
          label="Aller à l'album"
          count={count}
          at={current}
          starts={(index, wanted) => nameStarts(titleOf(albums[index]), wanted)}
          nameOf={(index) => titleOf(albums[index])}
          onJump={(index) => {
            setFocus(index);
            // In the middle of the grid.
            const top = Math.floor(index / columns) * rowHeight;
            scrollTo(top - Math.floor((size.height - rowHeight) / 2));
          }}
          list={scroller}
        />
      )}
      {menu && (
        <GroupMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </>
  );
}

interface ViewProps {
  view: AlbumView;
  onView: (view: AlbumView) => void;
}

/** The order of the albums and the size of their covers. */
export function AlbumViewControls({ view, onView }: ViewProps) {
  return (
    <>
      <label>
        Trier par{" "}
        <select
          value={view.sort.column}
          onChange={(event) => {
            onView({
              ...view,
              sort: { ...view.sort, column: event.target.value as AlbumSortColumn },
            });
          }}
        >
          {ALBUM_SORTS.map((s) => (
            <option key={s.column} value={s.column}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn icon"
        aria-pressed={view.sort.descending}
        title="Ordre inverse"
        onClick={() => {
          onView({ ...view, sort: { ...view.sort, descending: !view.sort.descending } });
        }}
      >
        <Icon name={view.sort.descending ? "descending" : "ascending"} size={16} />
        <span className="sr-only">Ordre décroissant</span>
      </button>
      <label>
        Taille des pochettes{" "}
        <Slider
          min={TILE_SIZES.min}
          max={TILE_SIZES.max}
          step={TILE_SIZES.step}
          value={view.size}
          onChange={(event) => {
            onView({ ...view, size: Number(event.target.value) });
          }}
        />
      </label>
    </>
  );
}

type GridProps = Pick<TilesProps, "albums" | "label" | "offline" | "start" | "onOpen" | "onMoved"> &
  ViewProps;

/** The « Albums » tab: how many there are, their order and size, the tiles. */
export function AlbumGrid({ albums, view, onView, ...rest }: GridProps) {
  const count = albums.length;
  return (
    <div className="album-view">
      <div className="album-toolbar">
        <span className="album-count">
          {formatNumber(count)} {count > 1 ? "albums" : "album"}
        </span>
        <AlbumViewControls view={view} onView={onView} />
      </div>
      <AlbumTiles
        albums={albums}
        {...rest}
        tilingOf={(width) => gridTiling(width, view.size)}
        draw={(album, tile) => (
          <>
            <Cover album={album} size={tile} />
            <span className="album-title">
              {titleOf(album)}
              {album.distinction && (
                <span className="album-distinction"> ({album.distinction})</span>
              )}
            </span>
            <span className="album-artist">{album.artist}</span>
            <span className="album-line">{albumLine(album)}</span>
          </>
        )}
      />
    </div>
  );
}

/** The album's cover, or a tile of its own while it comes or when it has none. */
export function Cover({
  album,
  size,
  large = false,
}: {
  album: Album;
  /** In pixels, or as the styles say it. */
  size: number | string;
  large?: boolean;
}) {
  const track = album.coverTrack;
  const url = useCover(track.id, track.modifiedMs, large ? "large" : "small");
  if (url) {
    return <img className="album-cover" src={url} alt="" style={{ width: size, height: size }} />;
  }
  return (
    <span
      className={`album-cover placeholder${url === undefined ? " loading" : ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Icon name="music" />
    </span>
  );
}
