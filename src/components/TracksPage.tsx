import { useMemo, useState } from "react";
import type { Artist } from "../lib/artists";
import type { PlayOrigin } from "../lib/audio";
import { tabOf, useNavigation, type Step, type Tab } from "../lib/navigation";
import { searchWords } from "../lib/search";
import { sortReadsMarks, sortTracks } from "../lib/tracks";
import { useLibraryLayout } from "../lib/useAppearance";
import { useAddLibrary, useLibraryContext, useWatchNews } from "../lib/useLibraries";
import { useMusic } from "../lib/useMusic";
import { useListSettings, useMarksMemo, useTracks, useTrackView } from "../lib/useTracks";
import { AlbumsView } from "./AlbumsView";
import { ArtistsView } from "./ArtistsView";
import { FoldersView } from "./FoldersView";
import { FoundGroups } from "./FoundGroups";
import { GenresView } from "./GenresView";
import { NoMusic } from "./NoMusic";
import { PlayAll } from "./PlayAll";
import { SearchBar } from "./SearchBar";
import { LibraryNav } from "./SideLists";
import { TabPanel, Tabs } from "./Tabs";
import { PlayerQuestion, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

const TABS: { id: Tab; label: string }[] = [
  { id: "tracks", label: "Morceaux" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artistes" },
  { id: "genres", label: "Genres" },
  { id: "folders", label: "Dossiers" },
];

/** A tab with nothing open on it, nor brought forward. */
const CLOSED = { reveal: undefined, group: undefined, album: undefined };

/**
 * The music: « Toute la musique » and each library on the left (in the
 * médiathèque's column, KAN-66, or the page's own in the classic layout);
 * on the right, the tracks, the albums or the artists of the one chosen.
 * The tab, the search and what is open are of the place shown (KAN-167),
 * so « Précédent » comes back to them. An album, an artist, a genre or a
 * folder open takes the whole page (KAN-169): its own head, a trail over it.
 * The libraries are managed on their own page.
 */
export function TracksPage() {
  const { place, go, turn, close, search, searchSlot } = useNavigation();
  const libraryLayout = useLibraryLayout();
  const tab = tabOf(place);
  const { tracks, error, mark, refresh } = useTracks();
  /** The search and the filters, the same for every tab. */
  const music = useMusic(place, tracks);
  const { libraries, libraryId, label, state, offline, inLibrary, found, searching } = music;
  const actions = useTrackActions(refresh);
  useWatchNews();
  const { view, update } = useTrackView();
  const { add, adding, refusal } = useAddLibrary();
  const { ignoreArticles, groupFeaturing } = useListSettings();
  /** Another tab chosen: what was open or brought forward is let go. */
  const choose = (next: Tab) => {
    turn({ tab: next, ...CLOSED });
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
  /** An album, an artist, a genre or a folder is open, in the place of the title and the tabs. */
  const opened =
    !music.nothing &&
    (place.group !== undefined || (place.reveal !== undefined && place.reveal.kind !== "track"));
  /** The title and the tabs, over what they show: not over the welcome either (KAN-193). */
  const headed = !opened && !music.blank;
  /** Over it: the music, then the tab it was opened from. */
  const trail = [
    { id: "tracks", name: label } as const,
    ...TABS.filter((t) => t.id === tab).map((t) => ({ id: t.id, name: t.label })),
  ].map<Step>(({ id, name }) => ({
    name,
    go: () => {
      close({ tab: id, ...CLOSED });
    },
  }));
  /** Words are searched, and nothing is open: the artists and albums they find. */
  const named = !music.nothing && !opened && searchWords(music.query).length > 0;
  const tracksOf = (artist: Artist) =>
    sortTracks(artist.tracks, view.sort, { ignoreArticles, context }).map((t) => t.id);
  /** Where the list of tracks puts its totals, beside the title, and its tools, beside the tabs. */
  const [totals, setTotals] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  // What is played from here is said to come from the library shown (KAN-96).
  const origin = useMemo<PlayOrigin>(() => ({ kind: "library", id: libraryId }), [libraryId]);

  const play = inLibrary.length > 0 && (
    <PlayAll ids={playable} label={searching ? "Lire les morceaux trouvés" : `Lire « ${label} »`} />
  );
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
        trail={trail}
      />
    );
  } else if (tab === "folders") {
    main = (
      <FoldersView
        tracks={found}
        libraries={libraries}
        single={libraryId !== null}
        label={label}
        trail={trail}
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
        trail={trail}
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
        trail={trail}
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
        bar={{ tools, totals }}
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
        {/* In the médiathèque, once its place in the top bar is there. */}
        {tracks !== null && !music.blank && (!libraryLayout || searchSlot) && (
          <SearchBar
            slot={libraryLayout ? searchSlot : undefined}
            library={libraryId}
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
            said={music.said}
          />
        )}
        <TrackContexts actions={actions} mark={mark} origin={origin}>
          {headed && libraryLayout && (
            <div className="music-head">
              {play}
              <h1 className="page-title">{label}</h1>
              <div ref={setTotals} className="list-totals" />
            </div>
          )}
          {headed && (
            <div className="view-bar">
              {!libraryLayout && (
                <>
                  <h1 className="sr-only">Musique</h1>
                  {play}
                </>
              )}
              <Tabs name="view" label="Affichage" tabs={TABS} current={tab} onChoose={choose} />
              {!libraryLayout && <div ref={setTotals} className="list-totals" />}
              <div ref={setTools} className="list-tools" />
            </div>
          )}
          {error && (
            <p className="status status-error" role="alert">
              Impossible de lire les morceaux : {error}
            </p>
          )}
          <PlayerQuestion actions={actions} />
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
          <TabPanel name="view" tab={tab} className="view-panel" alone={!headed}>
            {/* Not over a page opened from the results, nor those the tab lists. */}
            {named && (
              <FoundGroups
                music={music}
                kinds={{ artists: tab !== "artists", albums: tab !== "albums" }}
                groupFeaturing={groupFeaturing}
                tracksOf={tracksOf}
              />
            )}
            {main}
          </TabPanel>
        </TrackContexts>
        <TrackDialogs actions={actions} />
      </section>
    </div>
  );
}
