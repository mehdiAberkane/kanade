import { useMemo, useRef } from "react";
import type { Album } from "../lib/albums";
import { artistLine, type Artist } from "../lib/artists";
import type { PlayOrigin } from "../lib/audio";
import { useOpenedPage } from "../lib/keptScroll";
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

interface Props {
  artist: Artist;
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
 * One artist: their albums by year, the albums they also play on, then all
 * their tracks in the table of the « Morceaux » tab. « ‹ Artistes » or
 * Escape goes back to the list.
 */
export function ArtistPage({
  artist,
  view,
  onView,
  context,
  ignoreArticles,
  offline,
  onBack,
  onOpenAlbum,
}: Props) {
  const page = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const tracks = useMemo(
    () => sortTracks(artist.tracks, view.sort, { ignoreArticles, context }),
    [artist.tracks, view.sort, ignoreArticles, context],
  );
  const sum = totals(artist.tracks);
  // What is played from here comes from the artist (KAN-96).
  const origin = useMemo<PlayOrigin>(() => ({ kind: "artist", name: artist.name }), [artist.name]);

  useOpenedPage(page, back, onBack);

  return (
    <OriginContext.Provider value={origin}>
      <article ref={page} className="album-page artist-page" aria-labelledby="artist-heading">
        <button ref={back} type="button" className="btn album-back" onClick={onBack}>
          ‹ Artistes
        </button>
        <GroupHeader
          kind="Artiste"
          picture={<Cover album={artist.cover} size="var(--picture)" large />}
          heading={<h2 id="artist-heading">{artist.name}</h2>}
          actions={<TracksActions tracks={tracks} name={artist.name} />}
        >
          <p>{artistLine(artist)}</p>
          <p className="hint">
            {formatTotalDuration(sum.durationMs)} · {formatSize(sum.size)}
          </p>
        </GroupHeader>
        {artist.albums.length > 0 && (
          <section aria-labelledby="artist-albums">
            <h3 id="artist-albums">Albums</h3>
            <AlbumTiles albums={artist.albums} onOpen={onOpenAlbum} artist={artist.name} />
          </section>
        )}
        {artist.appearances.length > 0 && (
          <section aria-labelledby="artist-appearances">
            <h3 id="artist-appearances">Apparaît aussi sur</h3>
            <AlbumTiles albums={artist.appearances} onOpen={onOpenAlbum} artist={artist.name} />
          </section>
        )}
        <section className="artist-tracks" aria-labelledby="artist-tracks">
          <h3 id="artist-tracks">Morceaux</h3>
          <TrackTable
            tracks={tracks}
            view={view}
            onView={onView}
            context={context}
            offline={offline}
            label={`Morceaux de ${artist.name}`}
          />
        </section>
      </article>
    </OriginContext.Provider>
  );
}
