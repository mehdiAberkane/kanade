import { useMemo } from "react";
import type { PlayOrigin } from "../lib/audio";
import { tabOf, useNavigation, type Tab } from "../lib/navigation";
import { sortReadsMarks, sortTracks } from "../lib/tracks";
import { useLibraryLayout } from "../lib/useAppearance";
import { useAddLibrary, useLibraryContext, useWatchNews } from "../lib/useLibraries";
import { useMusic } from "../lib/useMusic";
import { useListSettings, useMarksMemo, useTracks, useTrackView } from "../lib/useTracks";
import { AlbumsView } from "./AlbumsView";
import { ArtistsView } from "./ArtistsView";
import { FoldersView } from "./FoldersView";
import { GenresView } from "./GenresView";
import { NoMusic } from "./NoMusic";
import { PlayAll } from "./PlayAll";
import { SearchBar } from "./SearchBar";
import { LibraryNav } from "./SideLists";
import { PlayerNotices, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

const TABS: Tab[] = ["tracks", "albums", "artists", "genres", "folders"];
const TAB_LABELS: Record<Tab, string> = {
  tracks: "Morceaux",
  albums: "Albums",
  artists: "Artistes",
  genres: "Genres",
  folders: "Dossiers",
};

/**
 * The music: « Toute la musique » and each library on the left (in the
 * médiathèque's column, KAN-66, or the page's own in the classic layout);
 * on the right, the tracks, the albums or the artists of the one chosen.
 * The tab, the search and what is open are of the place shown (KAN-167),
 * so « Précédent » comes back to them. The libraries are managed on their
 * own page.
 */
export function TracksPage() {
  const { place, go, turn, search, searchSlot } = useNavigation();
  const libraryLayout = useLibraryLayout();
  const tab = tabOf(place);
  const { tracks, error, mark, markError, refresh } = useTracks();
  /** The search and the filters, the same for every tab. */
  const music = useMusic(place, tracks);
  const { libraries, libraryId, label, state, offline, inLibrary, found, searching } = music;
  const actions = useTrackActions(refresh);
  const news = useWatchNews();
  const { view, update } = useTrackView();
  const { add, adding, refusal } = useAddLibrary();
  const { ignoreArticles, groupFeaturing } = useListSettings();
  /** Another tab chosen: what was open or brought forward is let go. */
  const choose = (next: Tab) => {
    turn({ tab: next, reveal: undefined, group: undefined, album: undefined });
  };

  const context = useLibraryContext(libraries);
  // The albums and artists group them in their own order; the list sorts them.
  const shown = useMarksMemo(
    () => sortTracks(found, view.sort, { ignoreArticles, context }),
    [found, view.sort, ignoreArticles, context],
    sortReadsMarks(view.sort),
  );
  const counts = useMemo(() => {
    const byLibrary = new Map<number, number>();
    for (const t of tracks ?? []) byLibrary.set(t.libraryId, (byLibrary.get(t.libraryId) ?? 0) + 1);
    return byLibrary;
  }, [tracks]);
  // « Lire » (KAN-77): what the page shows, in the list's order, but the
  // tracks that cannot play; three of them in a row would stop the player.
  const playable = useMemo(
    () => shown.filter((t) => t.status === "present" && !offline.has(t.libraryId)).map((t) => t.id),
    [shown, offline],
  );
  // What is played from here is said to come from the library shown (KAN-96).
  const origin = useMemo<PlayOrigin>(() => ({ kind: "library", id: libraryId }), [libraryId]);

  let main;
  if (music.nothing) {
    main = (
      <NoMusic
        music={music}
        reading={tracks === null}
        failed={error !== null}
        onAdd={() => void add()}
        adding={adding}
      />
    );
  } else if (tab === "albums") {
    main = (
      <AlbumsView
        tracks={found}
        ignoreArticles={ignoreArticles}
        offline={offline}
        context={context}
        label={`Albums : ${label}`}
        everything={inLibrary}
      />
    );
  } else if (tab === "folders") {
    main = (
      <FoldersView
        tracks={found}
        libraries={libraries}
        single={libraryId !== null}
        label={label}
        ignoreArticles={ignoreArticles}
        offline={offline}
        view={view}
        onView={update}
        context={context}
      />
    );
  } else if (tab === "genres") {
    main = (
      <GenresView
        tracks={found}
        ignoreArticles={ignoreArticles}
        offline={offline}
        everything={inLibrary}
        label={`Genres : ${label}`}
        view={view}
        onView={update}
        context={context}
      />
    );
  } else if (tab === "artists") {
    main = (
      <ArtistsView
        tracks={found}
        ignoreArticles={ignoreArticles}
        groupFeaturing={groupFeaturing}
        everything={inLibrary}
        offline={offline}
        label={`Artistes : ${label}`}
        view={view}
        onView={update}
        context={context}
      />
    );
  } else {
    main = (
      <TrackTable
        tracks={shown}
        view={view}
        onView={update}
        context={context}
        offline={offline}
        label={label}
        show={place.reveal?.kind === "track" ? place.reveal : null}
      />
    );
  }

  return (
    <div className={`tracks-page${libraryLayout ? " tracks-page-wide" : ""}`}>
      {/* In the médiathèque, its column lists them (Mediatheque.tsx). */}
      {!libraryLayout && (
        <nav className="side-panel" aria-label="Bibliothèques suivies">
          <LibraryNav
            libraries={libraries ?? []}
            total={tracks?.length ?? 0}
            countOf={(l) => counts.get(l.id) ?? 0}
            current={libraryId}
            onChoose={(id) => {
              go({ page: "tracks", library: id });
            }}
            rich={false}
          />
          <button
            type="button"
            className="btn"
            onClick={() => {
              go({ page: "libraries" });
            }}
          >
            Gérer les bibliothèques…
          </button>
        </nav>
      )}
      <section className="tracks-main" aria-label={label}>
        <h1 className={libraryLayout ? "page-title" : "sr-only"}>
          {libraryLayout ? label : "Musique"}
        </h1>
        {/* In the médiathèque, once its place in the top bar is there. */}
        {tracks !== null && libraries?.length !== 0 && (!libraryLayout || searchSlot) && (
          <SearchBar
            slot={libraryLayout ? searchSlot : undefined}
            tracks={inLibrary}
            query={music.query}
            onQuery={(query) => {
              search({ query });
            }}
            filters={music.filters}
            onFilters={(filters) => {
              search({ filters });
            }}
            now={music.now}
          />
        )}
        <TrackContexts actions={actions} mark={mark} origin={origin}>
          <div className="view-bar">
            {inLibrary.length > 0 && (
              <PlayAll
                ids={playable}
                label={searching ? "Lire les morceaux trouvés" : `Lire « ${label} »`}
              />
            )}
            <div className="view-tabs" role="tablist" aria-label="Affichage">
              {TABS.map((t) => (
                <button
                  key={t}
                  id={`tab-${t}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  aria-controls="view-panel"
                  tabIndex={tab === t ? 0 : -1}
                  onClick={() => {
                    choose(t);
                  }}
                  onKeyDown={(event) => {
                    // Left and right go from one tab to the other.
                    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
                    if (step === undefined) return;
                    event.preventDefault();
                    const next = TABS[(TABS.indexOf(t) + step + TABS.length) % TABS.length];
                    choose(next);
                    document.getElementById(`tab-${next}`)?.focus();
                  }}
                >
                  {TAB_LABELS[t]}
                </button>
              ))}
            </div>
            <p className="watch-news" role="status">
              {news}
            </p>
          </div>
          {error && (
            <p className="status status-error" role="alert">
              Impossible de lire les morceaux : {error}
            </p>
          )}
          <PlayerNotices actions={actions} />
          {markError && (
            <p className="status status-error" role="alert">
              Favori ou note non enregistré : {markError}
            </p>
          )}
          {refusal && (
            <p className="status status-error" role="alert">
              {refusal}
            </p>
          )}
          {state === "offline" && (
            <p className="notice">
              « {label} » est hors ligne : ses morceaux restent, grisés, jusqu'à son retour.
            </p>
          )}
          <div
            className="view-panel"
            id="view-panel"
            role="tabpanel"
            aria-labelledby={`tab-${tab}`}
          >
            {main}
          </div>
        </TrackContexts>
        <TrackDialogs actions={actions} />
      </section>
    </div>
  );
}
