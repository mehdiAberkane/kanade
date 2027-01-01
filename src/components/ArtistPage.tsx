import { useMemo, useRef } from "react";
import { coverOf, type Album } from "../lib/albums";
import { artistLine, type Artist } from "../lib/artists";
import type { PlayOrigin } from "../lib/audio";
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

interface Props {
  artist: Artist;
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
 * One artist: their albums by year, the albums they also play on, then all
 * their tracks in the table of the « Morceaux » tab.
 */
export function ArtistPage({
  artist,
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
    () => sortTracks(artist.tracks, view.sort, { ignoreArticles, context }),
    [artist.tracks, view.sort, ignoreArticles, context],
  );
  const sum = totals(artist.tracks);
  // What is played from here comes from the artist (KAN-96).
  const origin = useMemo<PlayOrigin>(() => ({ kind: "artist", name: artist.name }), [artist.name]);

  useOpenedPage(page, heading, trail);

  return (
    <OriginContext.Provider value={origin}>
      <Trail steps={trail} name={artist.name} />
      <article ref={page} className="album-page artist-page" aria-labelledby="artist-heading">
        <GroupHeader
          picture={<Cover album={artist.cover} size="var(--picture)" large />}
          tint={coverOf(artist.cover)}
          heading={
            <h1 id="artist-heading" ref={heading} tabIndex={-1}>
              {artist.name}
            </h1>
          }
          actions={<TracksActions tracks={tracks} name={artist.name} />}
        >
          <p>{artistLine(artist)}</p>
          <p className="hint">
            {formatTotalDuration(sum.durationMs)} · {formatSize(sum.size)}
          </p>
        </GroupHeader>
        {artist.albums.length > 0 && (
          <section aria-labelledby="artist-albums">
            <h2 id="artist-albums">Albums</h2>
            <AlbumTiles albums={artist.albums} onOpen={onOpenAlbum} artist={artist.name} />
          </section>
        )}
        {artist.appearances.length > 0 && (
          <section aria-labelledby="artist-appearances">
            <h2 id="artist-appearances">Apparaît aussi sur</h2>
            <AlbumTiles albums={artist.appearances} onOpen={onOpenAlbum} artist={artist.name} />
          </section>
        )}
        <section className="artist-tracks" aria-labelledby="artist-tracks">
          <h2 id="artist-tracks">Morceaux</h2>
          <TrackTable
            tracks={tracks}
            view={view}
            onView={onView}
            context={context}
            offline={offline}
            label={`Morceaux de ${artist.name}`}
            told
          />
        </section>
      </article>
    </OriginContext.Provider>
  );
}
