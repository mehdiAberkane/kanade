// The music of the library chosen, and what the search and the filters
// leave of it: what the music's page shows, and the wall of covers (KAN-159).
import { useEffect, useMemo } from "react";
import { ALL_MUSIC, cardState, count } from "./libraries";
import { isSearching, useNavigation, type Place } from "./navigation";
import { matcher, NO_FILTERS, readsMarks, warmSearch } from "./search";
import type { Track } from "./tracks";
import { useLibraries } from "./useLibraries";
import { useMarksMemo } from "./useTracks";

/** « 12 morceaux », or « Aucun résultat ». */
export const foundText = (n: number, one: string, many: string) =>
  n === 0 ? "Aucun résultat" : count(n, one, many);

export function useMusic(place: Place, tracks: Track[] | null) {
  const { libraries } = useLibraries();
  const { search } = useNavigation();
  const { query = "", filters = NO_FILTERS } = place;
  const chosen = place.library;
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
  const searching = isSearching(place);
  // A heart filters again only with a filter that reads it (KAN-86).
  const found = useMarksMemo(
    () => (searching ? inLibrary.filter(matcher(query, filters, now)) : inLibrary),
    [searching, inLibrary, query, filters, now],
    searching && readsMarks(filters),
  );
  const offline = useMemo(
    () => new Set((libraries ?? []).filter((l) => cardState(l) === "offline").map((l) => l.id)),
    [libraries],
  );

  return {
    libraries,
    libraryId,
    /** The library's name, or « Toute la musique ». */
    label: library?.name ?? (libraryId === null ? ALL_MUSIC : ""),
    state: library ? cardState(library) : null,
    /** The libraries whose disk is not there: their tracks are greyed. */
    offline,
    query,
    filters,
    /** How much was found, said in the search field; null when nothing is searched. */
    said: searching ? foundText(found.length, "morceau", "morceaux") : null,
    /** The search and the filters emptied. */
    clear: () => {
      search({ query: "", filters: NO_FILTERS });
    },
    searching,
    now,
    /** The tracks of the library chosen, before the search. */
    inLibrary,
    found,
    /** Kanade has no track at all: the welcome, or the first scan (KAN-193). */
    blank: libraries?.length === 0 || tracks?.length === 0,
    /** Nothing to show: NoMusic says why. */
    nothing: libraries?.length === 0 || tracks === null || found.length === 0,
  };
}

export type Music = ReturnType<typeof useMusic>;
