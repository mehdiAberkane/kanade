import { useCallback, useEffect, useMemo } from "react";
import { albumAround, groupAlbums, sortAlbums, type Album } from "../lib/albums";
import { useNavigation } from "../lib/navigation";
import type { Context, Track } from "../lib/tracks";
import { useAlbumView } from "../lib/useTracks";
import { AlbumGrid, TOP, type GridPlace } from "./AlbumGrid";
import { AlbumPage } from "./AlbumPage";

interface Props {
  tracks: Track[];
  /** The tracks before the search: the album open keeps what it leaves of it. */
  everything: Track[];
  ignoreArticles: boolean;
  offline: Set<number>;
  context: Context;
  /** Name of the grid, for screen readers. */
  label: string;
}

/**
 * The « Albums » tab: the grid of albums, or the page of the one the place
 * shown opens. Back from an album, the grid is where it was left.
 */
export function AlbumsView({ tracks, everything, ignoreArticles, offline, context, label }: Props) {
  const { place, id, turn, close, amend, kept, keep } = useNavigation();
  const { view, update } = useAlbumView();
  const albums = useMemo(() => groupAlbums(tracks), [tracks]);
  const sorted = useMemo(
    () => sortAlbums(albums, view.sort, ignoreArticles),
    [albums, view.sort, ignoreArticles],
  );
  const opened = place.reveal?.track;
  const open = useMemo(
    () => (opened === undefined ? undefined : albumAround(albums, opened, everything)),
    [albums, opened, everything],
  );
  // The album left the list (a search, a scan): the grid.
  const lost = opened !== undefined && !open;
  useEffect(() => {
    if (lost) amend({ reveal: undefined });
  }, [lost, amend]);

  const back = useCallback(() => {
    close({ reveal: undefined });
  }, [close]);
  const onMoved = useCallback(
    (at: GridPlace) => {
      keep("albums", at);
    },
    [keep],
  );

  if (open) {
    return <AlbumPage key={id} album={open} offline={offline} context={context} onBack={back} />;
  }
  return (
    <AlbumGrid
      key={id}
      albums={sorted}
      view={view}
      onView={update}
      label={label}
      offline={offline}
      start={(kept("albums") as GridPlace | undefined) ?? TOP}
      onMoved={onMoved}
      onOpen={(album: Album, scrollTop) => {
        onMoved({ key: album.key, scrollTop });
        turn({ reveal: { kind: "album", track: album.tracks[0].track.id } });
      }}
    />
  );
}
