import { memo, useCallback, useEffect, useMemo, useRef, type CSSProperties } from "react";
import type { PlayOrigin } from "../lib/audio";
import { albumWith, groupAlbums, sortAlbums, type Album } from "../lib/albums";
import { useCover } from "../lib/covers";
import { useNavigation } from "../lib/navigation";
import { useAddLibrary, useLibraryContext } from "../lib/useLibraries";
import { useMusic } from "../lib/useMusic";
import { useAlbumView, useListSettings, useTracks } from "../lib/useTracks";
import { tileColour, wallTiling } from "../lib/wall";
import { AlbumTiles, titleOf, TOP, type GridPlace } from "./AlbumGrid";
import { AlbumPage } from "./AlbumPage";
import { DatabaseBanner } from "./DatabaseBanner";
import { NoMusic } from "./NoMusic";
import { SearchBar } from "./SearchBar";
import { PlayerNotices, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { WallPanel } from "./WallPanel";

/** A cover edge to edge, its title on it when it is looked at (App.css). */
const WallTile = memo(function WallTile({ album }: { album: Album }) {
  const track = album.coverTrack;
  const url = useCover(track.id, track.modifiedMs, "small");
  const title = titleOf(album);
  if (url === null) {
    return (
      <span
        className="wall-plain"
        style={{ "--tile": tileColour(album.key) } as CSSProperties}
        aria-hidden="true"
      >
        <span className="wall-title">{title}</span>
        <span className="wall-artist">{album.artist}</span>
      </span>
    );
  }
  return (
    <>
      {url && <img className="wall-cover" src={url} alt="" />}
      <span className="wall-caption" aria-hidden="true">
        <span className="wall-title">{title}</span>
        <span className="wall-artist">{album.artist}</span>
      </span>
    </>
  );
});

const drawTile = (album: Album) => <WallTile album={album} />;

/**
 * The wall of covers (KAN-159): the albums over the whole window, in the
 * order of the « Albums » tab. An album chosen opens over it, and so do the
 * other pages (`covered`, App.tsx): the wall stays there, as it was.
 */
export function Wall({ covered }: { covered: boolean }) {
  const { place, go, searchSlot } = useNavigation();
  const { tracks, error, mark, refresh } = useTracks();
  const actions = useTrackActions(refresh);
  const { add, adding, refusal } = useAddLibrary();
  const { view } = useAlbumView();
  const { ignoreArticles } = useListSettings();
  const music = useMusic(place, tracks);
  const context = useLibraryContext(music.libraries);
  const { found, inLibrary, libraryId, label, offline, searching } = music;
  const albums = useMemo(
    () => sortAlbums(groupAlbums(found), view.sort, ignoreArticles),
    [found, view.sort, ignoreArticles],
  );
  const { library, reveal } = place;
  // All of the album, whatever the search left of it on the wall.
  const open = useMemo(
    () => (reveal ? albumWith(groupAlbums(inLibrary), reveal.track)?.album : undefined),
    [inLibrary, reveal],
  );
  const over = covered || open !== undefined;

  const close = useCallback(() => {
    go({ page: "tracks", library });
  }, [go, library]);
  const openAlbum = useCallback(
    (album: Album) => {
      go({
        page: "tracks",
        library,
        reveal: { kind: "album", track: album.tracks[0].track.id },
      });
    },
    [go, library],
  );

  /** Where the wall of each library was left; a search has its own, from the top. */
  const places = useRef(new Map<number | null, GridPlace>());
  const onMoved = useCallback(
    (at: GridPlace) => {
      places.current.set(libraryId, at);
    },
    [libraryId],
  );

  // What was over the wall is gone, and the keyboard with it: on the wall.
  const wall = useRef<HTMLDivElement>(null);
  const wasOver = useRef(over);
  useEffect(() => {
    if (wasOver.current && !over && document.activeElement === document.body) {
      // Set: the wall is always drawn; its tiles are not when it has none.
      const element = wall.current as HTMLDivElement;
      element.querySelector<HTMLElement>(".album-scroll")?.focus();
    }
    wasOver.current = over;
  }, [over]);

  const origin = useMemo<PlayOrigin>(() => ({ kind: "library", id: libraryId }), [libraryId]);
  const { setQuery, setFilters } = music;
  const problems = [error && `Impossible de lire les morceaux : ${error}`, refusal].filter(Boolean);

  return (
    <TrackContexts actions={actions} mark={mark} origin={origin}>
      <div ref={wall} className="wall" role={over ? undefined : "main"} inert={over}>
        <h1 className="sr-only">{label}</h1>
        {music.nothing ? (
          <div className="wall-empty">
            <NoMusic
              music={music}
              reading={tracks === null}
              failed={error !== null}
              onAdd={() => void add()}
              adding={adding}
            />
          </div>
        ) : (
          <div className="album-view">
            <AlbumTiles
              key={`${String(libraryId)} ${String(searching)}`}
              albums={albums}
              label={`Albums : ${label}`}
              offline={offline}
              start={(!searching && places.current.get(libraryId)) || TOP}
              onMoved={searching ? undefined : onMoved}
              onOpen={openAlbum}
              tilingOf={(width) => wallTiling(width, view.size)}
              draw={drawTile}
              jumps={!over}
            />
          </div>
        )}
      </div>
      <div className="wall-notes">
        <DatabaseBanner />
        {searchSlot && tracks !== null && music.libraries?.length !== 0 && (
          <SearchBar
            slot={searchSlot}
            tracks={inLibrary}
            query={music.query}
            // What it finds is on the wall: the album open over it goes.
            onQuery={(query) => {
              setQuery(query);
              close();
            }}
            filters={music.filters}
            onFilters={(filters) => {
              setFilters(filters);
              close();
            }}
            now={music.now}
          />
        )}
        {!covered && (
          <>
            {problems.map((text) => (
              <p key={text} className="status status-error" role="alert">
                {text}
              </p>
            ))}
            {music.state === "offline" && (
              <p className="notice">
                « {label} » est hors ligne : ses morceaux restent, grisés, jusqu'à son retour.
              </p>
            )}
            <PlayerNotices actions={actions} />
          </>
        )}
      </div>
      {open && !covered && (
        <WallPanel label="Album" onClose={close}>
          <main className="wall-album">
            <AlbumPage
              album={open}
              offline={offline}
              context={context}
              onBack={close}
              backLabel="Mur"
            />
          </main>
        </WallPanel>
      )}
      {!covered && <TrackDialogs actions={actions} />}
    </TrackContexts>
  );
}
