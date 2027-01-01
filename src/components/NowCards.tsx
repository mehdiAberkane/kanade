import {
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { groupAlbums, type Album } from "../lib/albums";
import { groupArtists } from "../lib/artists";
import type { Playable, PlayerState } from "../lib/audio";
import { albumGroup, type GroupMenuAsked } from "../lib/groups";
import { aboutTrack, layOut, useCardFolds, type NowCard as Card } from "../lib/nowCards";
import { PlayerContext, type Playback } from "../lib/player";
import { jumpTo } from "../lib/queue";
import { useGoTo } from "../lib/reveal";
import type { Track } from "../lib/tracks";
import { useGiveBack } from "../lib/useGiveBack";
import { useLibraries } from "../lib/useLibraries";
import { TracksContext, useListSettings, type TrackStore } from "../lib/useTracks";
import { Cover } from "./AlbumGrid";
import { NEXT, NextCard, NowCard, useComing, type Folding } from "./Coming";
import { CoverTile } from "./CoverTile";
import { GroupMenu } from "./GroupMenu";
import { PlayingMark } from "./PlayingMark";
import { PlayerQuestion, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackMenu } from "./TrackMenu";

/**
 * The albums of `tracks`, grouped once what plays is shown: 200 ms on 50,000
 * tracks, kept for every page. Those before stay until then.
 */
function useAlbums(tracks: Track[] | null, featuring: boolean): Album[] | null {
  const [albums, setAlbums] = useState<Album[] | null>(null);
  useEffect(() => {
    if (!tracks) return;
    const timer = setTimeout(() => {
      const grouped = groupAlbums(tracks);
      groupArtists(grouped, featuring);
      setAlbums(grouped);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [tracks, featuring]);
  return albums;
}

/**
 * What the « En cours » column shows: the track playing (`children`, drawn
 * with the width its cover has), « Ensuite », then, once a page read the
 * tracks, « Sur cet album » and « Du même artiste » (KAN-220).
 */
export function NowCards({
  state,
  current,
  children,
}: {
  state: PlayerState;
  current: Playable;
  children: (cover: string | undefined) => ReactNode;
}) {
  const coming = useComing(state, NEXT);
  const store = useContext(TracksContext) as TrackStore;
  const { groupFeaturing } = useListSettings();
  const albums = useAlbums(store.tracks, groupFeaturing);
  const { album, others } = useMemo(
    () => aboutTrack(albums ?? [], current.id, groupFeaturing),
    [albums, current.id, groupFeaturing],
  );
  const [folds, turn] = useCardFolds();
  const held = {
    next: coming.length,
    album: album ? album.tracks.length : 0,
    artist: others.length,
  };
  const box = useRef<HTMLDivElement>(null);
  const { space, full } = useSpace(box, `${String(current.id)}|${Object.values(held).join()}`);
  const { cover, open, next } = layOut(space, full, held, folds);
  const folding = (card: Card): Folding => ({
    open: open.includes(card),
    turn: () => {
      turn(card, !open.includes(card));
    },
  });

  return (
    <>
      {children(cover === null ? undefined : `${String(cover)}rem`)}
      <div className="now-cards" ref={box}>
        {coming.length > 0 && (
          <NextCard state={state} coming={coming.slice(0, next)} folding={folding("next")} />
        )}
        {(album ?? others.length > 0) && (
          <About
            store={store}
            state={state}
            current={current}
            album={album}
            others={others}
            folding={folding}
          />
        )}
      </div>
    </>
  );
}

const UNKNOWN = { space: null, full: 0 };
/** None without a style sheet (the tests). */
const px = (value: string) => parseFloat(value) || 0;

/**
 * The height the column has for its cover and for what its cards hold, and
 * the width of its cover at most, in rem; unknown until it is laid out.
 * `shown`: what changes them besides the window.
 */
function useSpace(
  box: RefObject<HTMLDivElement | null>,
  shown: string,
): { space: number | null; full: number } {
  const [measured, setMeasured] = useState<{ space: number | null; full: number }>(UNKNOWN);
  useLayoutEffect(() => {
    // Set: the cards are drawn in their column.
    const cards = box.current as HTMLDivElement;
    const column = cards.parentElement as HTMLElement;
    const measure = () => {
      if (column.clientHeight === 0) return;
      const sides = getComputedStyle(column);
      const above =
        cards.getBoundingClientRect().top -
        column.getBoundingClientRect().top -
        column.clientTop +
        column.scrollTop;
      const { offsetHeight: cover } = column.querySelector(".now-column-frame") as HTMLElement;
      const drawn = [...cards.children] as HTMLElement[];
      const gaps = Math.max(drawn.length - 1, 0) * px(getComputedStyle(cards).rowGap);
      let space = column.clientHeight - px(sides.paddingBottom) - (above - cover) - gaps;
      for (const card of drawn) {
        // All but what it holds, when it is open.
        const held = card.querySelector<HTMLElement>(":scope > .now-card-head + *");
        space -= card.offsetHeight - (held?.offsetHeight ?? 0);
      }
      const width = column.clientWidth - px(sides.paddingLeft) - px(sides.paddingRight);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const inRem = (px: number) => Math.round((px / rem) * 100) / 100;
      setMeasured((before) => {
        const now = { space: inRem(space), full: inRem(width) };
        return now.space === before.space && now.full === before.full ? before : now;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const element of [column, ...column.children]) observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [box, shown]);
  return measured;
}

/** « Sur cet album » and « Du même artiste »: what they play, their menus and windows. */
function About({
  store,
  state,
  current,
  album,
  others,
  folding,
}: {
  store: TrackStore;
  state: PlayerState;
  current: Playable;
  album: Album | null;
  others: Album[];
  folding: (card: Card) => Folding;
}) {
  const actions = useTrackActions(store.refresh);
  const goTo = useGoTo();
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);
  const [row, setRow] = useState<RowAsked | null>(null);
  return (
    <TrackContexts actions={actions} mark={store.mark} origin={null}>
      {album && (
        <NowCard title="Sur cet album" folding={folding("album")}>
          <AlbumRows album={album} state={state} current={current} onMenu={setRow} />
        </NowCard>
      )}
      {others.length > 0 && (
        <NowCard title="Du même artiste" folding={folding("artist")}>
          <ul className="album-tiles">
            {others.map((other) => (
              <CoverTile
                key={other.key}
                group={albumGroup(other)}
                picture={<Cover album={other} size="var(--tile)" />}
                line={other.year === null ? "" : String(other.year)}
                onOpen={() => {
                  goTo.open("album", other.tracks[0].track.id);
                }}
                onMenu={setMenu}
              />
            ))}
          </ul>
        </NowCard>
      )}
      {menu && (
        <GroupMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {row && (
        <RowMenu
          {...row}
          onClose={() => {
            setRow(null);
          }}
        />
      )}
      <PlayerQuestion actions={actions} />
      <TrackDialogs actions={actions} />
    </TrackContexts>
  );
}

/** The menu of a track of the album, asked for at a place of the window. */
interface RowAsked {
  x: number;
  y: number;
  track: Track;
}

function RowMenu({ x, y, track, onClose }: RowAsked & { onClose: () => void }) {
  const { libraries } = useLibraries();
  return (
    <TrackMenu
      x={x}
      y={y}
      tracks={[track]}
      focus={track}
      root={libraries?.find((library) => library.id === track.libraryId)?.root}
      // The keyboard goes back to the row.
      onClose={useGiveBack(onClose)}
    />
  );
}

/** The album's tracks, the one playing in view and marked. */
function AlbumRows({
  album,
  state,
  current,
  onMenu,
}: {
  album: Album;
  state: PlayerState;
  current: Playable;
  onMenu: (row: RowAsked) => void;
}) {
  const { playFrom } = useContext(PlayerContext) as Playback;
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const rows = list.current as HTMLOListElement;
    const row = rows.querySelector('[aria-current="true"]') as HTMLElement;
    // In the middle of its card, which starts at a whole row: nothing else scrolls.
    const above = Math.round((rows.clientHeight / row.offsetHeight - 1) / 2);
    rows.scrollTop = row.offsetTop - rows.offsetTop - above * row.offsetHeight;
  }, [current.id, album]);

  /** In the queue, where the music goes on from there; else the album, from that track. */
  const play = async (id: number, index: number) => {
    const queue = await invoke<number[]>("audio_queue_ids").catch((): number[] => []);
    const after = queue.indexOf(id, state.at as number);
    const position = after < 0 ? queue.indexOf(id) : after;
    if (position >= 0) jumpTo({ position, id });
    else playFrom(albumGroup(album).tracks(), index, albumGroup(album).origin);
  };

  return (
    <ol className="now-album" ref={list}>
      {album.tracks.map(({ track, disc }, index) => {
        const playing = track.id === current.id;
        const opens = album.discs > 1 && (index === 0 || disc !== album.tracks[index - 1].disc);
        return (
          <Fragment key={track.id}>
            {opens && <li className="now-disc">Disque {disc}</li>}
            <li
              className={track.status === "present" ? undefined : "dim"}
              aria-current={playing || undefined}
            >
              <button
                type="button"
                className="now-next-play"
                title="Lire ce morceau"
                onClick={() => void play(track.id, index)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onMenu({ x: event.clientX, y: event.clientY, track });
                }}
              >
                <span className="now-album-number">{track.track}</span>
                <span className="now-next-title">{track.title}</span>
                {playing && <PlayingMark playing={state.playing} />}
              </button>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
