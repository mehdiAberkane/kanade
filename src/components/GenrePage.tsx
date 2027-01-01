import { useMemo, useRef } from "react";
import { coverOf, defaultAlbumView, sortAlbums, type Album } from "../lib/albums";
import type { PlayOrigin } from "../lib/audio";
import { genreLine, type Genre } from "../lib/genres";
import { useOpenedPage } from "../lib/keptScroll";
import type { Step } from "../lib/navigation";
import { OriginContext } from "../lib/player";
import {
  formatSize,
  formatTotalDuration,
  sortTracks,
  totals,
  type Context,
  type TrackView,
} from "../lib/tracks";
import { Cover } from "./AlbumGrid";
import { GroupHeader } from "./GroupHeader";
import { AlbumTiles, TracksActions } from "./TrackGroup";
import { TrackTable } from "./TrackTable";
import { Trail } from "./Trail";

/** Album tiles drawn at first, then at each « Afficher … de plus ». */
const ALBUMS_STEP = 60;

interface Props {
  genre: Genre;
  /** The list's columns and sort, shared with the « Morceaux » tab. */
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
  ignoreArticles: boolean;
  offline: Set<number>;
  /** Over it: the list, the last one, that Escape goes back to. */
  trail: Step[];
  onOpenAlbum: (album: Album) => void;
}

/**
 * One genre (KAN-111): its albums by artist, then all its tracks in the
 * table of the « Morceaux » tab.
 */
export function GenrePage({
  genre,
  view,
  onView,
  context,
  ignoreArticles,
  offline,
  trail,
  onOpenAlbum,
}: Props) {
  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const tracks = useMemo(
    () => sortTracks(genre.tracks, view.sort, { ignoreArticles, context }),
    [genre.tracks, view.sort, ignoreArticles, context],
  );
  const albums = useMemo(
    () => sortAlbums(genre.albums, defaultAlbumView().sort, ignoreArticles),
    [genre.albums, ignoreArticles],
  );
  const sum = totals(genre.tracks);
  // What is played from here comes from the genre.
  const origin = useMemo<PlayOrigin>(() => ({ kind: "genre", name: genre.name }), [genre.name]);

  useOpenedPage(page, heading, trail);

  return (
    <OriginContext.Provider value={origin}>
      <Trail steps={trail} name={genre.name} />
      <article ref={page} className="album-page artist-page" aria-labelledby="genre-heading">
        <GroupHeader
          picture={<Cover album={genre.cover} size="var(--picture)" large />}
          tint={coverOf(genre.cover)}
          heading={
            <h1 id="genre-heading" ref={heading} tabIndex={-1}>
              {genre.name}
            </h1>
          }
          actions={<TracksActions tracks={tracks} name={genre.name} />}
        >
          <p>{genreLine(genre)}</p>
          <p className="hint">
            {formatTotalDuration(sum.durationMs)} · {formatSize(sum.size)}
          </p>
        </GroupHeader>
        <section aria-labelledby="genre-albums">
          <h2 id="genre-albums">Albums</h2>
          <AlbumTiles albums={albums} onOpen={onOpenAlbum} step={ALBUMS_STEP} />
        </section>
        <section className="artist-tracks" aria-labelledby="genre-tracks">
          <h2 id="genre-tracks">Morceaux</h2>
          <TrackTable
            tracks={tracks}
            view={view}
            onView={onView}
            context={context}
            offline={offline}
            label={`Morceaux du genre ${genre.name}`}
            told
          />
        </section>
      </article>
    </OriginContext.Provider>
  );
}
