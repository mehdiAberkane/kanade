import { useCallback, useEffect, useMemo } from "react";
import { albumAround, albumWith, groupAlbums, type Album } from "../lib/albums";
import {
  albumArtists,
  groupArtists,
  namedArtistKey,
  sortArtists,
  trackArtistKey,
  type Artist,
} from "../lib/artists";
import { useNavigation, type Step } from "../lib/navigation";
import { sortTracks, type Context, type Track, type TrackView } from "../lib/tracks";
import { TOP, type GridPlace } from "./AlbumGrid";
import { AlbumPage } from "./AlbumPage";
import { ArtistList } from "./ArtistList";
import { ArtistPage } from "./ArtistPage";

interface Props {
  tracks: Track[];
  /** The tracks before the search: the artist open keeps what it leaves of theirs. */
  everything: Track[];
  ignoreArticles: boolean;
  /** « A feat. B » under A (Réglages). */
  groupFeaturing: boolean;
  offline: Set<number>;
  /** Name of the list, for screen readers. */
  label: string;
  /** The track table's columns and sort, shared with the « Morceaux » tab. */
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
  /** Over the artist open. */
  trail: Step[];
}

/**
 * The « Artistes » tab: the list, or an artist's page, or an album opened
 * from it, as the place shown says. Each goes back to the one before, where
 * it was left.
 */
export function ArtistsView({
  tracks,
  everything,
  ignoreArticles,
  groupFeaturing,
  offline,
  label,
  view,
  onView,
  context,
  trail,
}: Props) {
  const { place, id, turn, close, amend, kept, keep } = useNavigation();
  const { reveal, group, album: openedAlbum, guests: showAll = false } = place;
  const albums = useMemo(() => groupAlbums(tracks), [tracks]);
  const all = useMemo(() => groupArtists(albums, groupFeaturing), [albums, groupFeaturing]);
  const shown = useMemo(
    () => sortArtists(showAll ? all : albumArtists(all), ignoreArticles),
    [all, showAll, ignoreArticles],
  );
  /**
   * The artist open: by their key, the one named, or the one a track is
   * filed under (KAN-93), « A feat. B » under A.
   */
  const artistKey = useMemo(() => {
    if (group !== undefined || !reveal) return group;
    if (reveal.name !== undefined) return namedArtistKey(reveal.name, groupFeaturing);
    const on = albumWith(groupAlbums(everything), reveal.track);
    return on && trackArtistKey(on.album, on.track, groupFeaturing);
  }, [group, reveal, everything, groupFeaturing]);
  const artist = artistKey === undefined ? undefined : all.find((a) => a.key === artistKey);
  const album = useMemo(
    () =>
      openedAlbum === undefined || !artist
        ? undefined
        : albumAround([...artist.albums, ...artist.appearances], openedAlbum, everything),
    [openedAlbum, artist, everything],
  );
  // What was open left the list (a search, a scan): one step back.
  const lost = (group !== undefined || reveal !== undefined) && !artist;
  const lostAlbum = openedAlbum !== undefined && !album;
  useEffect(() => {
    if (lost) amend({ group: undefined, reveal: undefined, album: undefined });
    else if (lostAlbum) amend({ album: undefined });
  }, [lost, lostAlbum, amend]);

  const tracksOf = useCallback(
    (of: Artist) =>
      sortTracks(of.tracks, view.sort, { ignoreArticles, context }).map((track) => track.id),
    [view.sort, ignoreArticles, context],
  );
  const onMoved = useCallback(
    (at: GridPlace) => {
      keep("artists", at);
    },
    [keep],
  );

  if (artist && album) {
    return (
      <AlbumPage
        key={id}
        album={album}
        offline={offline}
        context={context}
        trail={[
          ...trail,
          {
            name: artist.name,
            go: () => {
              close({ album: undefined });
            },
          },
        ]}
      />
    );
  }
  if (artist) {
    return (
      <ArtistPage
        key={id}
        artist={artist}
        view={view}
        onView={onView}
        context={context}
        ignoreArticles={ignoreArticles}
        offline={offline}
        trail={trail}
        onOpenAlbum={(chosen: Album) => {
          turn({ album: chosen.tracks[0].track.id });
        }}
      />
    );
  }
  return (
    <ArtistList
      key={id}
      artists={shown}
      tracksOf={tracksOf}
      showAll={showAll}
      onShowAll={(guests) => {
        amend({ guests });
      }}
      label={label}
      start={(kept("artists") as GridPlace | undefined) ?? TOP}
      onMoved={onMoved}
      onOpen={(chosen, scrollTop) => {
        onMoved({ key: chosen.key, scrollTop });
        turn({ group: chosen.key });
      }}
    />
  );
}
