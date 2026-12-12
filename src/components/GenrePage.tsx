import { useEffect, useMemo, useRef } from "react";
import { defaultAlbumView, sortAlbums, type Album } from "../lib/albums";
import type { PlayOrigin } from "../lib/audio";
import { genreLine, type Genre } from "../lib/genres";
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
import { AlbumTiles, GroupActions } from "./TrackGroup";
import { TrackTable } from "./TrackTable";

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
  onBack: () => void;
  onOpenAlbum: (album: Album) => void;
}

/**
 * One genre (KAN-111): its albums by artist, then all its tracks in the
 * table of the « Morceaux » tab. « ‹ Genres » or Escape goes back to the
 * list.
 */
export function GenrePage({
  genre,
  view,
  onView,
  context,
  ignoreArticles,
  offline,
  onBack,
  onOpenAlbum,
}: Props) {
  const back = useRef<HTMLButtonElement>(null);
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

  useEffect(() => {
    back.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      // The track menu closes itself on Escape: not the page then.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onBack();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [onBack]);

  return (
    <OriginContext.Provider value={origin}>
      <article className="album-page artist-page" aria-labelledby="genre-heading">
        <button ref={back} type="button" className="btn album-back" onClick={onBack}>
          ‹ Genres
        </button>
        <header className="album-header">
          <Cover album={genre.cover} size={160} large />
          <div>
            <p className="page-kind">Genre</p>
            <h2 id="genre-heading">{genre.name}</h2>
            <p>{genreLine(genre)}</p>
            <p className="hint">
              {formatTotalDuration(sum.durationMs)} · {formatSize(sum.size)}
            </p>
            <GroupActions tracks={tracks} title={genre.name} />
          </div>
        </header>
        <section aria-labelledby="genre-albums">
          <h3 id="genre-albums">Albums</h3>
          <AlbumTiles albums={albums} onOpen={onOpenAlbum} step={ALBUMS_STEP} />
        </section>
        <section className="artist-tracks" aria-labelledby="genre-tracks">
          <h3 id="genre-tracks">Morceaux</h3>
          <TrackTable
            tracks={tracks}
            view={view}
            onView={onView}
            context={context}
            offline={offline}
            label={`Morceaux du genre ${genre.name}`}
          />
        </section>
      </article>
    </OriginContext.Provider>
  );
}
