import { useEffect, useMemo, useState } from "react";
import type { PlayOrigin } from "../lib/audio";
import { ALL_MUSIC, cardState, type LibraryView } from "../lib/libraries";
import { useNavigation, type Reveal } from "../lib/navigation";
import {
  filterCount,
  matcher,
  NO_FILTERS,
  readsMarks,
  searchWords,
  warmSearch,
  type Filters,
} from "../lib/search";
import { sortReadsMarks, sortTracks } from "../lib/tracks";
import { useLibraryLayout } from "../lib/useAppearance";
import { useAddLibrary, useLibraries, useLibraryContext, useWatchNews } from "../lib/useLibraries";
import { useListSettings, useMarksMemo, useTracks, useTrackView } from "../lib/useTracks";
import { AlbumsView } from "./AlbumsView";
import { ArtistsView } from "./ArtistsView";
import { FoldersView } from "./FoldersView";
import { GenresView } from "./GenresView";
import { PlayAll } from "./PlayAll";
import { SearchBar } from "./SearchBar";
import { LibraryNav } from "./SideLists";
import { PlayerNotices, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

type Tab = "tracks" | "albums" | "artists" | "genres" | "folders";
const TABS: Tab[] = ["tracks", "albums", "artists", "genres", "folders"];
const TAB_LABELS: Record<Tab, string> = {
  tracks: "Morceaux",
  albums: "Albums",
  artists: "Artistes",
  genres: "Genres",
  folders: "Dossiers",
};
/** The folders' roots before the libraries are read: none. */
const NO_LIBRARIES: readonly LibraryView[] = [];
/** The tab a track is brought forward on (KAN-93). */
const REVEAL_TABS: Record<Reveal["kind"], Tab> = {
  track: "tracks",
  album: "albums",
  artist: "artists",
};

/**
 * The music: « Toute la musique » and each library on the left (in the
 * médiathèque's column, KAN-66, or the page's own in the classic layout);
 * on the right, the tracks, the albums or the artists of the one chosen.
 * The libraries are managed on their own page.
 */
export function TracksPage() {
  const { place, go, searchSlot } = useNavigation();
  const libraryLayout = useLibraryLayout();
  const [tab, setTab] = useState<Tab>(place.reveal ? REVEAL_TABS[place.reveal.kind] : "tracks");
  const { libraries } = useLibraries();
  const { tracks, error, mark, markError, refresh } = useTracks();
  const actions = useTrackActions(refresh);
  const news = useWatchNews();
  const { view, update } = useTrackView();
  const { add, adding, refusal } = useAddLibrary();
  const chosen = place.library;
  const { ignoreArticles, groupFeaturing } = useListSettings();
  /** The track-only artists listed too: kept while the page lives. */
  const [allArtists, setAllArtists] = useState(false);
  /** The search and the filters, the same for the three tabs. */
  const [query, setQuery] = useState("");
  // Opened from a figure of the statistics: its filters (KAN-36).
  const [filters, setFilters] = useState<Filters>(place.filters ?? NO_FILTERS);
  /**
   * A track's album, artist or row brought forward (KAN-93), on its tab,
   * the search cleared so that it is there; until another tab is chosen.
   */
  const [reveal, setReveal] = useState(place.reveal ?? null);
  const [seen, setSeen] = useState(place.reveal);
  /** The tab before, for « Précédent »: brought forward here, not from another page. */
  const [before, setBefore] = useState<Tab | null>(null);
  if (place.reveal !== seen) {
    setSeen(place.reveal);
    setReveal(place.reveal ?? null);
    if (place.reveal) {
      setBefore(before ?? tab);
      setTab(REVEAL_TABS[place.reveal.kind]);
      setQuery("");
      setFilters(NO_FILTERS);
    } else if (reveal !== null && before !== null) {
      // Back from it: the tab it was on.
      setTab(before);
      setBefore(null);
    }
  }
  /** Another tab chosen: what was brought forward is let go. */
  const choose = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    setReveal(null);
    setBefore(null);
  };
  /** What `tab` brings forward. */
  const revealOn = (on: Tab) => (reveal && REVEAL_TABS[reveal.kind] === on ? reveal : null);

  const context = useLibraryContext(libraries);
  // A library removed while shown: back to all of them, once they are read.
  const library = libraries?.find((l) => l.id === chosen) ?? null;
  const libraryId = libraries === null ? chosen : (library?.id ?? null);
  const inLibrary = useMemo(() => {
    const all = tracks ?? [];
    return libraryId === null ? all : all.filter((t) => t.libraryId === libraryId);
  }, [tracks, libraryId]);
  // Each new list is made ready to search, a bit at a time.
  useEffect(() => (tracks ? warmSearch(tracks) : undefined), [tracks]);
  // « Ajoutés récemment » counts from when the list was read.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new list, a new « now »
  const now = useMemo(() => Date.now(), [tracks]);
  const searching = searchWords(query).length > 0 || filterCount(filters) > 0;
  // What the search and the filters leave: the three tabs show it.
  // A heart filters again only with a filter that reads it (KAN-86).
  const found = useMarksMemo(
    () => (searching ? inLibrary.filter(matcher(query, filters, now)) : inLibrary),
    [searching, inLibrary, query, filters, now],
    searching && readsMarks(filters),
  );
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
  const offline = useMemo(
    () => new Set((libraries ?? []).filter((l) => cardState(l) === "offline").map((l) => l.id)),
    [libraries],
  );
  // « Lire » (KAN-77): what the page shows, in the list's order, but the
  // tracks that cannot play; three of them in a row would stop the player.
  const playable = useMemo(
    () => shown.filter((t) => t.status === "present" && !offline.has(t.libraryId)).map((t) => t.id),
    [shown, offline],
  );
  // What is played from here is said to come from the library shown (KAN-96).
  const origin = useMemo<PlayOrigin>(() => ({ kind: "library", id: libraryId }), [libraryId]);
  const state = library ? cardState(library) : null;
  const label = library?.name ?? (libraryId === null ? ALL_MUSIC : "");

  let main;
  if (libraries?.length === 0) {
    main = (
      <div className="empty">
        <p>
          Aucune bibliothèque pour l'instant. Ajoute le dossier où se trouve ta musique : ses
          morceaux s'afficheront ici au fil du scan.
        </p>
        <button className="btn btn-primary" onClick={() => void add()} disabled={adding}>
          Ajouter un dossier…
        </button>
      </div>
    );
  } else if (tracks === null) {
    main = !error && <p className="hint">Chargement…</p>;
  } else if (shown.length === 0 && searching && inLibrary.length > 0) {
    main = (
      <div className="empty">
        <p>Rien ne correspond à cette recherche ni à ces filtres.</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setQuery("");
            setFilters(NO_FILTERS);
          }}
        >
          Tout effacer
        </button>
      </div>
    );
  } else if (shown.length === 0) {
    main = (
      <p className="hint">
        {state === "scanning" || state === "queued"
          ? "Scan en cours : les morceaux arrivent."
          : "Aucun morceau pour l'instant."}
      </p>
    );
  } else if (tab === "albums") {
    main = (
      <AlbumsView
        key={libraryId ?? "all"}
        tracks={found}
        ignoreArticles={ignoreArticles}
        offline={offline}
        label={`Albums : ${label}`}
        reveal={revealOn("albums")}
      />
    );
  } else if (tab === "folders") {
    main = (
      <FoldersView
        key={libraryId ?? "all"}
        tracks={found}
        libraries={libraries ?? NO_LIBRARIES}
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
        key={libraryId ?? "all"}
        tracks={found}
        ignoreArticles={ignoreArticles}
        offline={offline}
        label={`Genres : ${label}`}
        view={view}
        onView={update}
        context={context}
      />
    );
  } else if (tab === "artists") {
    main = (
      <ArtistsView
        key={libraryId ?? "all"}
        tracks={found}
        ignoreArticles={ignoreArticles}
        groupFeaturing={groupFeaturing}
        showAll={allArtists}
        onShowAll={setAllArtists}
        offline={offline}
        label={`Artistes : ${label}`}
        view={view}
        onView={update}
        context={context}
        reveal={revealOn("artists")}
      />
    );
  } else {
    main = (
      <TrackTable
        key={libraryId ?? "all"}
        tracks={shown}
        view={view}
        onView={update}
        context={context}
        offline={offline}
        label={label}
        show={revealOn("tracks")}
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
            query={query}
            onQuery={setQuery}
            filters={filters}
            onFilters={setFilters}
            now={now}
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
