// An album's tracks, disc by disc (KAN-166): a small table that answers to
// the same gestures as the music's list (useTrackRows.ts). Its rows are all
// drawn: the page scrolls, not the list.
import { useMemo, useRef } from "react";
import type { CSSProperties } from "react";
import type { AlbumTrack } from "../lib/albums";
import { scrollerOf } from "../lib/follow";
import { useMarks } from "../lib/marks";
import { usePlaying } from "../lib/playing";
import { formatDuration, type Context, type Track } from "../lib/tracks";
import { useLibraryLayout, useRowHeight } from "../lib/useAppearance";
import { useTrackRows } from "../lib/useTrackRows";
import { PlayingMark } from "./PlayingMark";
import { TrackMenu } from "./TrackMenu";
import { ChosenSaid, FLAGS, Heart } from "./TrackTable";
import { rowNames } from "./rowNames";

/** « la piste 3 », « les pistes 3 et 5 », « les pistes 2, 3 et 7 ». */
function missingText(numbers: number[]): string {
  if (numbers.length === 1) return `Il manque la piste ${numbers[0]}.`;
  const last = numbers[numbers.length - 1];
  return `Il manque les pistes ${numbers.slice(0, -1).join(", ")} et ${last}.`;
}

/** Page up and Page down, when what scrolls the page cannot be measured. */
const PAGE_ROWS = 10;

interface Props {
  /** Name of the list, for screen readers. */
  label: string;
  /** The album's tracks, in its order; only the first `limit` are drawn. */
  tracks: AlbumTrack[];
  limit: number;
  /** The numbers missing on each disc. */
  missing: ReadonlyMap<number, number[]>;
  /** The discs are named: the album has several. */
  discs: boolean;
  /** Each track's artist is said: the album's does not say it all. */
  artists: boolean;
  /** Libraries offline: their tracks are greyed. */
  offline: Set<number>;
  context: Context;
}

export function AlbumTracks({
  label,
  tracks,
  limit,
  missing,
  discs,
  artists,
  offline,
  context,
}: Props) {
  const grid = useRef<HTMLDivElement>(null);
  const mark = useMarks();
  const playing = usePlaying();
  const rowHeight = useRowHeight(useLibraryLayout() ? "airy" : "track");
  const all = useMemo(() => tracks.map((t) => t.track), [tracks]);
  const drawn = useMemo(() => all.slice(0, limit), [all, limit]);
  /** The tracks drawn, disc by disc in the album's order, each with its row. */
  const byDisc = useMemo(() => {
    const groups = new Map<number, { track: Track; index: number }[]>();
    tracks.slice(0, limit).forEach(({ track, disc }, index) => {
      const group = groups.get(disc);
      if (group) group.push({ track, index });
      else groups.set(disc, [{ track, index }]);
    });
    return groups;
  }, [tracks, limit]);

  /** The element of a row: every row is drawn. */
  const rowOf = (index: number) =>
    (grid.current as HTMLDivElement).querySelector(
      `[data-index="${String(index)}"]`,
    ) as HTMLElement;

  const { selection, selected, focusIndex, menu, closeMenu, listeners } = useTrackRows({
    tracks: drawn,
    all,
    reveal: (index) => {
      rowOf(index).scrollIntoView({ block: "nearest" });
    },
    page: () => {
      const around = scrollerOf(rowOf(0));
      return around ? Math.max(1, Math.floor(around.clientHeight / rowHeight) - 1) : PAGE_ROWS;
    },
    menuAt: (index) => {
      const row = rowOf(index).getBoundingClientRect();
      return { x: row.left + 24, y: row.bottom };
    },
  });

  const columns = artists ? 5 : 4;
  return (
    <>
      <div
        ref={grid}
        className={artists ? "album-tracks with-artists" : "album-tracks"}
        style={{ "--track-row-height": `${String(rowHeight)}px` } as CSSProperties}
        role="grid"
        aria-label={label}
        aria-colcount={columns}
        aria-multiselectable="true"
        aria-activedescendant={focusIndex >= 0 ? `track-${drawn[focusIndex].id}` : undefined}
        tabIndex={0}
        {...listeners}
      >
        <div className="album-tracks-head" role="rowgroup">
          <div className="track-row" role="row">
            <div className="num" role="columnheader">
              N°
            </div>
            <div role="columnheader">Titre</div>
            {artists && <div role="columnheader">Artiste</div>}
            <div className="mark-cell" role="columnheader">
              Favori
            </div>
            <div className="num" role="columnheader">
              Durée
            </div>
          </div>
        </div>
        {[...byDisc].map(([disc, rows]) => {
          const gaps = missing.get(disc);
          return (
            <div
              key={disc}
              className="album-disc track-body"
              role="rowgroup"
              aria-label={`Disque ${disc}`}
            >
              {discs && (
                <div role="row">
                  <div role="rowheader" aria-colspan={columns}>
                    <h2>Disque {disc}</h2>
                  </div>
                </div>
              )}
              {gaps && (
                <div role="row">
                  <div className="notice" role="gridcell" aria-colspan={columns}>
                    {missingText(gaps)}
                  </div>
                </div>
              )}
              {rows.map(({ track, index }) => {
                const flag = FLAGS[track.status];
                const isSelected = selection.ids.has(track.id);
                // The track the player has, marked (KAN-96).
                const now = track.id === playing.id;
                const classes = ["track-row"];
                if (now) classes.push("current-track");
                if (isSelected) classes.push("selected");
                if (index === focusIndex) classes.push("focused");
                if (flag !== null || offline.has(track.libraryId)) classes.push("dim");
                return (
                  <div
                    key={track.id}
                    id={`track-${track.id}`}
                    className={classes.join(" ")}
                    role="row"
                    aria-selected={isSelected}
                    data-index={index}
                  >
                    <div className="num" role="gridcell">
                      {track.track ?? ""}
                    </div>
                    <div role="gridcell">
                      <span className="cell-text">{track.title}</span>
                      {flag && <span className="badge">{flag}</span>}
                      {/* Drawn before the title (App.css), said after it. */}
                      {now && <PlayingMark playing={playing.playing} />}
                    </div>
                    {artists && (
                      <div role="gridcell">
                        <span className="cell-text hint">
                          {rowNames(track.artist ?? "", "artist")}
                        </span>
                      </div>
                    )}
                    <div className="mark-cell" role="gridcell">
                      <Heart track={track} mark={mark} />
                    </div>
                    <div className="num" role="gridcell">
                      {formatDuration(track.durationMs)}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <ChosenSaid count={selected.length} />
      {menu && (
        <TrackMenu
          x={menu.x}
          y={menu.y}
          tracks={menu.tracks}
          focus={menu.focus}
          root={context.libraryRoots?.get(menu.focus.libraryId)}
          onClose={() => {
            closeMenu();
            // Without bringing the top of a long album on screen.
            grid.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
