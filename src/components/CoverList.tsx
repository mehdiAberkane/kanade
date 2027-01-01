// A long list of names, each with its cover and a line under it: the
// artists (KAN-5) and the genres (KAN-111). Only the rows on screen are
// drawn; the arrows, the pages, Home and End move, Enter or a click opens.
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import type { Album } from "../lib/albums";
import { Cover, type GridPlace } from "./AlbumGrid";
import { groupKey, useGroupPlay, type Group, type GroupMenuAsked } from "../lib/groups";
import { nameStarts } from "../lib/jump";
import { useNavigation } from "../lib/navigation";
import { searchWords } from "../lib/search";
import { useRowHeight } from "../lib/useAppearance";
import { rowAt } from "../lib/useTrackRows";
import { GroupMenu } from "./GroupMenu";
import { JumpTo } from "./JumpTo";
import { Marked } from "./Marked";
import { onPlayButton, TilePlay } from "./TilePlay";
import { isCtrlArrow } from "../lib/combos";

/** Every row has this height: the list draws only the rows on screen. */
const OVERSCAN = 6;
/** jsdom and a hidden window have no height: a small screen's. */
const FALLBACK_HEIGHT = 600;

interface CoverEntry extends Group {
  key: string;
  /** Under the name: « 2 albums · 24 morceaux ». */
  line: string;
  cover: Album;
  /** Set apart (« Artistes divers », « Sans genre »). */
  apart: boolean;
}

interface Props {
  /** In the order shown; one at least. */
  entries: CoverEntry[];
  /** Name of the list, for screen readers. */
  label: string;
  /** What « / » goes to: « Aller à l'artiste » (KAN-115). */
  jumpLabel: string;
  /** Above the list: « 12 artistes », and what goes with it. */
  count: string;
  toolbar?: ReactNode;
  /** The rows' ids: `{prefix}-{index}`. */
  prefix: string;
  /** Where the list was left: the entry focused and the scroll. */
  start: GridPlace;
  onOpen: (index: number, scrollTop: number) => void;
  /** Each time the scroll or the entry focused changes. */
  onMoved: (place: GridPlace) => void;
}

export function CoverList({
  entries,
  label,
  jumpLabel,
  count,
  toolbar,
  prefix,
  start,
  onOpen,
  onMoved,
}: Props) {
  const rowHeight = useRowHeight("artist");
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(start.scrollTop);
  const [height, setHeight] = useState(FALLBACK_HEIGHT);
  const [focus, setFocus] = useState(() =>
    Math.max(
      0,
      entries.findIndex((a) => a.key === start.key),
    ),
  );
  const groups = useGroupPlay();
  /** The words searched on the page, marked in the names (KAN-173). */
  const { query = "" } = useNavigation().place;
  const words = useMemo(() => searchWords(query), [query]);
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);
  const current = Math.min(focus, entries.length - 1);
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(entries.length, Math.ceil((scrollTop + height) / rowHeight) + OVERSCAN);
  const page = Math.max(1, Math.floor(height / rowHeight) - 1);

  // The list's height, followed as the window is resized.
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

  // Back from an entry: where the list was, the keyboard on it unless
  // something has it.
  useEffect(() => {
    // Set: the list is drawn (there is an entry at least).
    const element = scroller.current as HTMLDivElement;
    element.scrollTop = start.scrollTop;
    if (start.key !== null && document.activeElement === document.body) element.focus();
    // Once, as the list comes back.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on mount only, as said
  }, []);

  const { key: focused } = entries[current];
  useEffect(() => {
    onMoved({ key: focused, scrollTop });
  }, [onMoved, focused, scrollTop]);

  function scrollTo(value: number) {
    const element = scroller.current as HTMLDivElement;
    element.scrollTop = Math.max(0, value);
    // As it went: no further than the end of the list.
    setScrollTop(element.scrollTop);
  }

  /** The row `index` focused and on screen, scrolling as little as needed. */
  function moveFocus(index: number) {
    const next = Math.max(0, Math.min(entries.length - 1, index));
    setFocus(next);
    const top = next * rowHeight;
    if (top < scrollTop) scrollTo(top);
    else if (top + rowHeight > scrollTop + height) scrollTo(top + rowHeight - height);
  }

  function onClick(event: MouseEvent) {
    const index = rowAt(event);
    if (index < 0) return;
    setFocus(index);
    if (onPlayButton(event)) groups?.play(entries[index]);
    else onOpen(index, scrollTop);
  }

  function onContextMenu(event: MouseEvent) {
    const index = rowAt(event);
    if (index < 0) return;
    event.preventDefault();
    setFocus(index);
    setMenu({ x: event.clientX, y: event.clientY, group: entries[index] });
  }

  /** The menu of the entry under the keyboard, under its name. */
  function menuFromKeys() {
    moveFocus(current);
    const element = scroller.current as HTMLDivElement;
    const box = element.getBoundingClientRect();
    setMenu({
      x: box.left + 64,
      y: box.top + (current + 1) * rowHeight - element.scrollTop,
      group: entries[current],
    });
  }

  // The list is drawn for one entry at least.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      PageDown: current + page,
      PageUp: current - page,
      Home: 0,
      End: entries.length - 1,
    };
    if (event.key in moves && !isCtrlArrow(event)) {
      event.preventDefault();
      moveFocus(moves[event.key]);
      return;
    }
    const asked = groupKey(event);
    if (asked === null) return;
    event.preventDefault();
    if (asked === "open") onOpen(current, scrollTop);
    else if (asked === "play") groups?.play(entries[current]);
    else menuFromKeys();
    // Letters are the player's, as in Winamp (KAN-75, PlayerKeys); « / »
    // first, they go to a name (JumpTo).
  }

  return (
    <div className="artist-view">
      <div className="album-toolbar">
        <span className="album-count">{count}</span>
        {toolbar}
      </div>
      {/* The list takes the keyboard; clicks on rows reach it from them. */}
      <div
        ref={scroller}
        // The row its menu is about stays marked.
        className={menu ? "artist-scroll asked" : "artist-scroll"}
        role="listbox"
        aria-label={label}
        aria-activedescendant={
          // Only a row drawn: a reader looks the element up (KAN-89).
          current >= first && current < last ? `${prefix}-${String(current)}` : undefined
        }
        tabIndex={0}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onContextMenu={onContextMenu}
      >
        <div className="artist-body" style={{ height: entries.length * rowHeight }}>
          {entries.slice(first, last).map((entry, k) => {
            const index = first + k;
            return (
              <div
                key={entry.key}
                id={`${prefix}-${String(index)}`}
                role="option"
                aria-selected={index === current}
                aria-setsize={entries.length}
                aria-posinset={index + 1}
                aria-label={`${entry.name}, ${entry.line}`}
                data-index={index}
                className={`artist-row${index === current ? " focused" : ""}${
                  entry.apart ? " apart" : ""
                }`}
                style={{ top: index * rowHeight }}
              >
                <Cover album={entry.cover} size={44} />
                <TilePlay group={entry} />
                <span className="artist-name">
                  <Marked text={entry.name} words={words} />
                </span>
                <span className="artist-line">{entry.line}</span>
              </div>
            );
          })}
        </div>
      </div>
      <JumpTo
        label={jumpLabel}
        count={entries.length}
        at={current}
        starts={(index, wanted) => nameStarts(entries[index].name, wanted)}
        nameOf={(index) => entries[index].name}
        onJump={(index) => {
          setFocus(index);
          // In the middle of the list.
          scrollTo(index * rowHeight - Math.floor((height - rowHeight) / 2));
        }}
        list={scroller}
      />
      {menu && (
        <GroupMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}
