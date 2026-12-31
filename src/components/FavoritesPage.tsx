import { useEffect, useMemo, useState } from "react";
import type { PlayOrigin } from "../lib/audio";
import { cardState, count } from "../lib/libraries";
import { isSearching, useNavigation } from "../lib/navigation";
import { matcher, NO_FILTERS, readsMarks, warmSearch } from "../lib/search";
import {
  formatSize,
  formatTotalDuration,
  sortReadsMarks,
  sortTracks,
  totals,
  type Track,
} from "../lib/tracks";
import { useLibraryLayout } from "../lib/useAppearance";
import { useLibraries, useLibraryContext } from "../lib/useLibraries";
import { foundText } from "../lib/useMusic";
import { useListSettings, useMarksMemo, useTracks, useTrackView } from "../lib/useTracks";
import { Icon } from "./Icon";
import { PlayAll } from "./PlayAll";
import { SearchBar } from "./SearchBar";
import { PlayerQuestion, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

/** What is played from here comes from the favourites (KAN-96). */
const FAVORITES: PlayOrigin = { kind: "favorites" };

/** The tracks listed: the favourites, and those un-hearted since the page opened. */
interface Kept {
  /** The list they were taken from, and its marks then (KAN-86). */
  from: Track[] | null;
  marks: number;
  ids: ReadonlySet<number>;
}

/**
 * The favourites of every library (KAN-52), in the same list as the music:
 * columns, sort, selection, menu, heart and stars. A heart taken off here
 * keeps its row until the page is left, so that a slip is put back in one
 * click.
 */
export function FavoritesPage() {
  const { place, search, searchSlot } = useNavigation();
  const libraryLayout = useLibraryLayout();
  const { libraries } = useLibraries();
  const { tracks, marks, error, mark, refresh } = useTracks();
  const actions = useTrackActions(refresh);
  const { view, update } = useTrackView();
  const { ignoreArticles } = useListSettings();
  const context = useLibraryContext(libraries);
  // Of the place shown, so that « Précédent » comes back to them (KAN-167).
  const { query = "", filters = NO_FILTERS } = place;
  // The track playing brought forward (KAN-93), on a place without a search.
  const show = place.reveal?.kind === "track" ? place.reveal : null;

  // Each new list, and each heart set, adds its favourites to those listed;
  // none leaves while the page lives (but with its track, gone from the index).
  const [kept, setKept] = useState<Kept>({ from: null, marks: -1, ids: new Set() });
  if (tracks !== kept.from || marks !== kept.marks) {
    // A new set only when one is added: the list stays as it is otherwise.
    let added: Set<number> | null = null;
    for (const t of tracks ?? []) {
      if (!t.favorite || kept.ids.has(t.id)) continue;
      added ??= new Set(kept.ids);
      added.add(t.id);
    }
    setKept({ from: tracks, marks, ids: added ?? kept.ids });
  }
  const listed = useMemo(
    () => (tracks ?? []).filter((t) => kept.ids.has(t.id)),
    [tracks, kept.ids],
  );
  useEffect(() => warmSearch(listed), [listed]);
  // « Ajoutés récemment » counts from when the list was read.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new list, a new « now »
  const now = useMemo(() => Date.now(), [tracks]);
  const searching = isSearching(place);
  const shown = useMarksMemo(
    () => {
      const found = searching ? listed.filter(matcher(query, filters, now)) : listed;
      return sortTracks(found, view.sort, { ignoreArticles, context });
    },
    [searching, listed, query, filters, now, view.sort, ignoreArticles, context],
    (searching && readsMarks(filters)) || sortReadsMarks(view.sort),
  );
  const offline = new Set(
    (libraries ?? []).filter((l) => cardState(l) === "offline").map((l) => l.id),
  );
  // What the heading says: the favourites still hearted.
  const sum = totals(listed.filter((t) => t.favorite));
  const line = [
    count(sum.count, "morceau", "morceaux"),
    formatTotalDuration(sum.durationMs),
    formatSize(sum.size),
  ].join(" · ");

  let main;
  if (tracks === null) {
    main = !error && <p className="hint">Chargement…</p>;
  } else if (listed.length === 0) {
    main = (
      <div className="empty">
        <p>
          Aucun favori pour l'instant. Pour en ajouter un, clique sur le cœur d'un morceau dans la
          liste, ou choisis « Ajouter aux favoris » dans son menu.
        </p>
      </div>
    );
  } else if (shown.length === 0) {
    main = (
      <div className="empty">
        <p>Aucun favori ne correspond à cette recherche ni à ces filtres.</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            search({ query: "", filters: NO_FILTERS });
          }}
        >
          Tout effacer
        </button>
      </div>
    );
  } else {
    main = (
      <TrackTable
        key="favorites"
        tracks={shown}
        view={view}
        onView={update}
        context={context}
        offline={offline}
        label="Favoris"
        show={show}
      />
    );
  }

  const title = (
    <>
      <h1>Favoris</h1>
      {listed.length > 0 && <p className="hint">{line}</p>}
    </>
  );
  return (
    <section className="tracks-main favorites-page" aria-label="Favoris">
      <TrackContexts actions={actions} mark={mark} origin={FAVORITES}>
        <header className="playlist-header">
          {/* In the médiathèque, a large heart and the title larger (KAN-66). */}
          {libraryLayout ? (
            <div className="page-hero">
              <span className="side-thumb side-thumb-all side-thumb-large" aria-hidden="true">
                <Icon name="heart" size={72} />
              </span>
              <div className="page-hero-text">
                <p className="page-kind">Toutes les bibliothèques</p>
                {title}
              </div>
            </div>
          ) : (
            title
          )}
          {listed.length > 0 && (
            <div className="settings-row playlist-actions">
              <PlayAll ids={shown.map((t) => t.id)} />
            </div>
          )}
        </header>
        {/* In the médiathèque, once its place in the top bar is there. */}
        {listed.length > 0 && (!libraryLayout || searchSlot) && (
          <SearchBar
            slot={libraryLayout ? searchSlot : undefined}
            label="Rechercher dans les favoris"
            hint="Dans les favoris : titre, artiste, album…"
            said={searching ? foundText(shown.length, "favori", "favoris") : null}
            tracks={listed}
            query={query}
            onQuery={(typed) => {
              search({ query: typed });
            }}
            filters={filters}
            onFilters={(chosen) => {
              search({ filters: chosen });
            }}
            now={now}
          />
        )}
        {error && (
          <p className="status status-error" role="alert">
            Impossible de lire les morceaux : {error}
          </p>
        )}
        <PlayerQuestion actions={actions} />
        {main}
      </TrackContexts>
      <TrackDialogs actions={actions} />
    </section>
  );
}
