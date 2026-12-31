import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { groupAlbums, type Album } from "../lib/albums";
import { genreLine, groupGenres, sortGenres } from "../lib/genres";
import { formatNumber } from "../lib/libraries";
import type { Context, Track, TrackView } from "../lib/tracks";
import { AlbumPage } from "./AlbumPage";
import { CoverList } from "./CoverList";
import { GenrePage } from "./GenrePage";

interface Props {
  tracks: Track[];
  ignoreArticles: boolean;
  offline: Set<number>;
  /** Name of the list, for screen readers. */
  label: string;
  /** The track table's columns and sort, shared with the « Morceaux » tab. */
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
}

/**
 * The « Genres » tab (KAN-111): the list, a genre's page, or an album
 * opened from it. Each goes back to the one before, where it was left.
 */
export function GenresView({
  tracks,
  ignoreArticles,
  offline,
  label,
  view,
  onView,
  context,
}: Props) {
  const albums = useMemo(() => groupAlbums(tracks), [tracks]);
  const genres = useMemo(() => sortGenres(groupGenres(albums)), [albums]);
  const entries = useMemo(
    () =>
      genres.map((genre) => ({
        key: genre.key,
        name: genre.name,
        line: genreLine(genre),
        cover: genre.cover,
        apart: genre.none,
      })),
    [genres],
  );
  const [genreKey, setGenreKey] = useState<string | null>(null);
  const [albumKey, setAlbumKey] = useState<string | null>(null);
  const position = useRef<{ key: string | null; scrollTop: number }>({
    key: null,
    scrollTop: 0,
  });

  const genre = genreKey === null ? undefined : genres.find((g) => g.key === genreKey);
  const album =
    albumKey === null || !genre ? undefined : genre.albums.find((a) => a.key === albumKey);
  // What was open left the library (a scan changed it): one step back.
  useEffect(() => {
    if (genreKey !== null && !genre) setGenreKey(null);
    if (albumKey !== null && !album) setAlbumKey(null);
  }, [genreKey, genre, albumKey, album]);

  const toList = useCallback(() => {
    setGenreKey(null);
  }, []);
  const toGenre = useCallback(() => {
    setAlbumKey(null);
  }, []);
  const onOpenAlbum = useCallback((chosen: Album) => {
    setAlbumKey(chosen.key);
  }, []);

  if (genre && album) {
    return (
      <AlbumPage
        album={album}
        offline={offline}
        context={context}
        onBack={toGenre}
        backLabel={genre.name}
      />
    );
  }
  if (genre) {
    return (
      <GenrePage
        genre={genre}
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
  const count = genres.length;
  return (
    <CoverList
      entries={entries}
      label={label}
      jumpLabel="Aller au genre"
      count={`${formatNumber(count)} ${count > 1 ? "genres" : "genre"}`}
      prefix="genre"
      start={position.current}
      onOpen={(index, scrollTop) => {
        position.current = { key: genres[index].key, scrollTop };
        setGenreKey(genres[index].key);
      }}
    />
  );
}
