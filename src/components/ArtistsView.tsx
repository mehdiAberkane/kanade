import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { albumWith, groupAlbums, type Album } from "../lib/albums";
import {
  albumArtists,
  groupArtists,
  namedArtistKey,
  sortArtists,
  trackArtistKey,
  type Artist,
} from "../lib/artists";
import type { Reveal } from "../lib/navigation";
import type { Context, Track, TrackView } from "../lib/tracks";
import { AlbumPage } from "./AlbumPage";
import { ArtistList } from "./ArtistList";
import { ArtistPage } from "./ArtistPage";

interface Props {
  tracks: Track[];
  ignoreArticles: boolean;
  /** « A feat. B » under A (Réglages). */
  groupFeaturing: boolean;
  /** The track-only artists are listed too; kept while the page lives. */
  showAll: boolean;
  onShowAll: (showAll: boolean) => void;
  offline: Set<number>;
  /** Name of the list, for screen readers. */
  label: string;
  /** The track table's columns and sort, shared with the « Morceaux » tab. */
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
  /** A track whose artist to open (KAN-93), once for each one given. */
  reveal?: Reveal | null;
}

/**
 * The « Artistes » tab: the list, an artist's page, or an album opened from
 * it. Each goes back to the one before, where it was left.
 */
export function ArtistsView({
  tracks,
  ignoreArticles,
  groupFeaturing,
  showAll,
  onShowAll,
  offline,
  label,
  view,
  onView,
  context,
  reveal = null,
}: Props) {
  const albums = useMemo(() => groupAlbums(tracks), [tracks]);
  const all = useMemo(() => groupArtists(albums, groupFeaturing), [albums, groupFeaturing]);
  const shown = useMemo(
    () => sortArtists(showAll ? all : albumArtists(all), ignoreArticles),
    [all, showAll, ignoreArticles],
  );
  /** The artist a track is filed under, « A feat. B » under A; or the one named. */
  const keyOf = (asked: Reveal | null) => {
    if (asked?.name !== undefined) return namedArtistKey(asked.name, groupFeaturing);
    const on = asked === null ? undefined : albumWith(albums, asked.track);
    return on ? trackArtistKey(on.album, on.track, groupFeaturing) : null;
  };
  const [artistKey, setArtistKey] = useState(() => keyOf(reveal));
  const [albumKey, setAlbumKey] = useState<string | null>(null);
  const [seen, setSeen] = useState(reveal);
  /** What was open before an artist was brought forward here, for « Précédent ». */
  const [before, setBefore] = useState<{ artist: string | null; album: string | null } | null>(
    null,
  );
  if (reveal !== seen) {
    setSeen(reveal);
    if (reveal) {
      setBefore(before ?? { artist: artistKey, album: albumKey });
      setArtistKey(keyOf(reveal));
      setAlbumKey(null);
    } else if (before) {
      setArtistKey(before.artist);
      setAlbumKey(before.album);
      setBefore(null);
    }
  }
  const position = useRef<{ key: string | null; scrollTop: number }>({
    key: null,
    scrollTop: 0,
  });

  const artist = artistKey === null ? undefined : all.find((a) => a.key === artistKey);
  const album =
    albumKey === null || !artist
      ? undefined
      : [...artist.albums, ...artist.appearances].find((a) => a.key === albumKey);
  // What was open left the library (a scan changed it): one step back.
  useEffect(() => {
    if (artistKey !== null && !artist) setArtistKey(null);
    if (albumKey !== null && !album) setAlbumKey(null);
  }, [artistKey, artist, albumKey, album]);

  const toList = useCallback(() => {
    setArtistKey(null);
  }, []);
  const toArtist = useCallback(() => {
    setAlbumKey(null);
  }, []);
  const onOpen = useCallback((chosen: Artist, scrollTop: number) => {
    position.current = { key: chosen.key, scrollTop };
    setArtistKey(chosen.key);
  }, []);
  const onOpenAlbum = useCallback((chosen: Album) => {
    setAlbumKey(chosen.key);
  }, []);

  if (artist && album) {
    return (
      <AlbumPage
        album={album}
        offline={offline}
        context={context}
        onBack={toArtist}
        backLabel={artist.name}
      />
    );
  }
  if (artist) {
    return (
      <ArtistPage
        artist={artist}
        view={view}
        onView={onView}
        context={context}
        ignoreArticles={ignoreArticles}
        offline={offline}
        onBack={toList}
        onOpenAlbum={onOpenAlbum}
      />
    );
  }
  return (
    <ArtistList
      artists={shown}
      showAll={showAll}
      onShowAll={onShowAll}
      label={label}
      start={position.current}
      onOpen={onOpen}
    />
  );
}
