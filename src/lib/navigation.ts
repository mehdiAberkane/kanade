// Where the window is (KAN-66): the page, and on it the library or the
// playlist chosen. Kept by App, so that the médiathèque's column chooses
// them from any page, and « Précédent », « Suivant » go back and forth like
// a browser's. Pure functions here, the context below.
import { createContext, useContext } from "react";
import type { AutoKind } from "./rules";
import type { Filters } from "./search";

export type Page =
  | "tracks"
  | "favorites"
  | "playlists"
  | "libraries"
  | "health"
  | "duplicates"
  | "stats"
  | "appearance"
  | "settings";

/** A playlist, a folder of them or an automatic playlist (KAN-57), on the Listes page. */
export type ChosenList =
  | { kind: "playlist"; id: number }
  | { kind: "folder"; id: number }
  | { kind: "auto"; id: AutoKind };

/**
 * A track brought forward on the page gone to (KAN-93): its album or its
 * artist opened on the music's page, or its row selected in the list.
 */
export interface Reveal {
  kind: "album" | "artist" | "track";
  track: number;
  /** For an artist: this one of the album's (KAN-166), not the track's own. */
  name?: string;
}

export interface Place {
  page: Page;
  /** The library the music's page shows; null for all of them. */
  library: number | null;
  /** The playlist or folder the Listes page shows; null for the first playlist. */
  list: ChosenList | null;
  /** Opened from a figure of the statistics: its filters (KAN-36). */
  filters?: Filters;
  /** A track to bring forward there (KAN-93). */
  reveal?: Reveal;
  /**
   * The music's page itself, its lists and its tabs, asked for on the wall of
   * covers (KAN-159), which is there in its place. The other layouts have
   * no use for it.
   */
  listed?: boolean;
}

export interface History {
  places: Place[];
  /** The place shown, in `places`. */
  at: number;
}

/** The music, all of it: where Kanade opens, and the « Accueil » button. */
export const HOME: Place = { page: "tracks", library: null, list: null };

/** Places kept behind the one shown, at most. */
export const KEPT_PLACES = 50;

export const START: History = { places: [HOME], at: 0 };

const sameList = (a: ChosenList | null, b: ChosenList | null) =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);

/** The same place, so going there again adds nothing to the history. */
export function samePlace(a: Place, b: Place): boolean {
  return (
    a.page === b.page &&
    a.library === b.library &&
    sameList(a.list, b.list) &&
    a.filters === undefined &&
    b.filters === undefined &&
    a.reveal === undefined &&
    b.reveal === undefined &&
    a.listed === b.listed
  );
}

/**
 * In the wall of covers (KAN-159), whether a place is the wall itself: the
 * music, with an album open over it or not. The rest opens over the wall: the
 * other pages, and the music's lists of tracks, of artists…
 */
export function isWall({ page, listed, filters, reveal }: Place): boolean {
  return (
    page === "tracks" &&
    !listed &&
    filters === undefined &&
    (reveal === undefined || reveal.kind === "album")
  );
}

/** What the wall shows behind a page open over it: as it was left. */
export function wallPlace({ places, at }: History): Place {
  return (
    places
      .slice(0, at + 1)
      .reverse()
      .find(isWall) ?? HOME
  );
}

/** `history` once `next` is gone to: the places after the one shown are dropped. */
export function goTo(history: History, next: Place): History {
  const current = history.places[history.at];
  if (samePlace(current, next)) return history;
  const places = [...history.places.slice(0, history.at + 1), next].slice(-(KEPT_PLACES + 1));
  return { places, at: places.length - 1 };
}

/** One place back (-1) or forward (1), when there is one. */
export function step(history: History, by: -1 | 1): History {
  const at = history.at + by;
  return at < 0 || at >= history.places.length ? history : { ...history, at };
}

/** Where to go: a page, and what it shows (nothing chosen when left out). */
export type Destination = Partial<Place> & { page: Page };

export const placeOf = (to: Destination): Place => ({ library: null, list: null, ...to });

export interface Navigation {
  place: Place;
  go: (to: Destination) => void;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
  /** « Rechercher » of the top bar: the music's search field takes the focus. */
  askSearch: () => void;
  /** How many times it was asked: the search field looks again when it changes. */
  searchAsked: number;
  /** Whether an ask is still to answer; true once per ask. */
  takeSearch: () => boolean;
  /** Where the music's search field goes in the médiathèque's top bar. */
  searchSlot: HTMLElement | null;
}

/**
 * J, Ctrl+F and Ctrl+Alt+J (KAN-75): said to the search field of the page,
 * which takes it (`preventDefault`).
 */
export const SEARCH_KEY = "kanade:search";

/** The search of the page when it has one, else the music's. */
export function goToSearch(navigation: Navigation) {
  const taken = !window.dispatchEvent(new Event(SEARCH_KEY, { cancelable: true }));
  if (!taken) navigation.askSearch();
}

/** Outside App (a component tested alone): the music, and nowhere to go. */
export const NavigationContext = createContext<Navigation>({
  place: HOME,
  go: () => undefined,
  back: () => undefined,
  forward: () => undefined,
  canBack: false,
  canForward: false,
  askSearch: () => undefined,
  searchAsked: 0,
  takeSearch: () => false,
  searchSlot: null,
});

export function useNavigation(): Navigation {
  return useContext(NavigationContext);
}
