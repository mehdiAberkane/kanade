import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { albumWith, groupAlbums, sortAlbums, type Album } from "../lib/albums";
import type { Reveal } from "../lib/navigation";
import type { Context, Track } from "../lib/tracks";
import { useAlbumView } from "../lib/useTracks";
import { AlbumGrid } from "./AlbumGrid";
import { AlbumPage } from "./AlbumPage";

interface Props {
  tracks: Track[];
  ignoreArticles: boolean;
  offline: Set<number>;
  context: Context;
  /** Name of the grid, for screen readers. */
  label: string;
  /** A track whose album to open (KAN-93), once for each one given. */
  reveal?: Reveal | null;
}

/**
 * The « Albums » tab: the grid of albums, or one album's page. Back from
 * an album, the grid is where it was left.
 */
export function AlbumsView({
  tracks,
  ignoreArticles,
  offline,
  context,
  label,
  reveal = null,
}: Props) {
  const { view, update } = useAlbumView();
  const albums = useMemo(() => groupAlbums(tracks), [tracks]);
  const sorted = useMemo(
    () => sortAlbums(albums, view.sort, ignoreArticles),
    [albums, view.sort, ignoreArticles],
  );
  const keyOf = (asked: Reveal | null) =>
    asked === null ? null : (albumWith(albums, asked.track)?.album.key ?? null);
  const [openKey, setOpenKey] = useState(() => keyOf(reveal));
  const [seen, setSeen] = useState(reveal);
  /** What was open before an album was brought forward here, for « Précédent ». */
  const [before, setBefore] = useState<{ key: string | null } | null>(null);
  if (reveal !== seen) {
    setSeen(reveal);
    if (reveal) {
      setBefore(before ?? { key: openKey });
      setOpenKey(keyOf(reveal));
    } else if (before) {
      setOpenKey(before.key);
      setBefore(null);
    }
  }
  const position = useRef<{ key: string | null; scrollTop: number }>({
    key: null,
    scrollTop: 0,
  });

  const open = openKey === null ? undefined : albums.find((a) => a.key === openKey);
  // The album left the list (its tracks moved, a scan changed it): the grid.
  useEffect(() => {
    if (openKey !== null && !open) setOpenKey(null);
  }, [openKey, open]);

  const back = useCallback(() => {
    setOpenKey(null);
  }, []);
  const onOpen = useCallback((album: Album, scrollTop: number) => {
    position.current = { key: album.key, scrollTop };
    setOpenKey(album.key);
  }, []);

  if (open) {
    return <AlbumPage album={open} offline={offline} context={context} onBack={back} />;
  }
  return (
    <AlbumGrid
      albums={sorted}
      view={view}
      onView={update}
      label={label}
      offline={offline}
      start={position.current}
      onOpen={onOpen}
    />
  );
}
