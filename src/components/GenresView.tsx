import { useCallback, useEffect, useMemo } from "react";
import { albumAround, groupAlbums, type Album } from "../lib/albums";
import { genreLine, groupGenres, sortGenres } from "../lib/genres";
import { lazily } from "../lib/groups";
import { formatNumber } from "../lib/libraries";
import { useNavigation, type Step } from "../lib/navigation";
import { sortTracks, type Context, type Track, type TrackView } from "../lib/tracks";
import { TOP, type GridPlace } from "./AlbumGrid";
import { AlbumPage } from "./AlbumPage";
import { CoverList } from "./CoverList";
import { GenrePage } from "./GenrePage";

interface Props {
  tracks: Track[];
  /** The tracks before the search: the album open keeps what it leaves of it. */
  everything: Track[];
  ignoreArticles: boolean;
  offline: Set<number>;
  /** Name of the list, for screen readers. */
  label: string;
  /** The track table's columns and sort, shared with the « Morceaux » tab. */
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
  /** Over the genre open. */
  trail: Step[];
}

/**
 * The « Genres » tab (KAN-111): the list, or a genre's page, or an album
 * opened from it, as the place shown says. Each goes back to the one
 * before, where it was left.
 */
export function GenresView({
  tracks,
  everything,
  ignoreArticles,
  offline,
  label,
  view,
  onView,
  context,
  trail,
}: Props) {
  const { place, id, turn, close, amend, kept, keep } = useNavigation();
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
        origin: { kind: "genre" as const, name: genre.name },
        // As its page plays them.
        tracks: lazily(() =>
          sortTracks(genre.tracks, view.sort, { ignoreArticles, context }).map((t) => t.id),
        ),
      })),
    [genres, view.sort, ignoreArticles, context],
  );
  const { group, album: openedAlbum } = place;
  const genre = group === undefined ? undefined : genres.find((g) => g.key === group);
  const album = useMemo(
    () =>
      openedAlbum === undefined || !genre
        ? undefined
        : albumAround(genre.albums, openedAlbum, everything),
    [openedAlbum, genre, everything],
  );
  // What was open left the list (a search, a scan): one step back.
  const lost = group !== undefined && !genre;
  const lostAlbum = openedAlbum !== undefined && !album;
  useEffect(() => {
    if (lost) amend({ group: undefined, album: undefined });
    else if (lostAlbum) amend({ album: undefined });
  }, [lost, lostAlbum, amend]);

  const onMoved = useCallback(
    (at: GridPlace) => {
      keep("genres", at);
    },
    [keep],
  );

  if (genre && album) {
    return (
      <AlbumPage
        key={id}
        album={album}
        offline={offline}
        context={context}
        trail={[
          ...trail,
          {
            name: genre.name,
            go: () => {
              close({ album: undefined });
            },
          },
        ]}
      />
    );
  }
  if (genre) {
    return (
      <GenrePage
        key={id}
        genre={genre}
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
  const count = genres.length;
  return (
    <CoverList
      key={id}
      entries={entries}
      label={label}
      jumpLabel="Aller au genre"
      count={`${formatNumber(count)} ${count > 1 ? "genres" : "genre"}`}
      prefix="genre"
      start={(kept("genres") as GridPlace | undefined) ?? TOP}
      onMoved={onMoved}
      onOpen={(index, scrollTop) => {
        const { key } = genres[index];
        onMoved({ key, scrollTop });
        turn({ group: key });
      }}
    />
  );
}
