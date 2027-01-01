// Where the window is (KAN-66): the page, and on it the library or the
// playlist chosen, the tab, the search and what is open (KAN-167). Kept by
// App, so that the médiathèque's column chooses them from any page, and
// « Précédent », « Suivant » go back and forth like a browser's. Pure
// functions here, the context below.
import { createContext, useContext, useState } from "react";
import type { RuleDraft } from "./ruleDraft";
import type { AutoKind } from "./rules";
import { filterCount, NO_FILTERS, searchWords, type Filters } from "./search";
import type { SettingsPlace } from "./settingsSections";

export type Page =
  | "home"
  | "tracks"
  | "favorites"
  | "playlists"
  | "libraries"
  | "health"
  | "duplicates"
  | "stats"
  | "settings";

/** The tabs of the music's page. */
export type Tab = "tracks" | "albums" | "artists" | "genres" | "folders";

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
  /**
   * What is being done on the Listes page (KAN-186): a playlist by rule made,
   * from a draft (KAN-188) or from nothing, or the one shown renamed. Left
   * with its place: « Précédent » never comes back to it.
   */
  doing?: "rule" | "rename" | RuleDraft;
  /** The tab of the music's page; the tracks, or the one of `reveal`, when left out. */
  tab?: Tab;
  /** Where the Réglages page is; its first group when left out. */
  section?: SettingsPlace;
  /** The search of the music's page or of the favourites', and its filters. */
  query?: string;
  filters?: Filters;
  /** The artists of single tracks listed too, on their tab. */
  guests?: boolean;
  /**
   * A track to bring forward there (KAN-93). An album open on its tab is one
   * too: said by a track, it stays the same once its title is corrected.
   */
  reveal?: Reveal;
  /** The artist, the genre or the folder open on its tab, by its key. */
  group?: string;
  /** The album open over that artist or genre, by one of its tracks. */
  album?: number;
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
  /** A number for each place, its own: what is kept with it, its scroll, goes by it. */
  ids: number[];
  /** How many numbers were given: the next one. */
  made: number;
}

/** The music, all of it. */
export const MUSIC: Place = { page: "tracks", library: null, list: null, tab: "tracks" };

/** Places kept behind the one shown, at most. */
export const KEPT_PLACES = 50;

/** The history of a window that opens on `place` (opening.ts). */
export const startAt = (place: Place): History => ({ places: [place], at: 0, ids: [0], made: 1 });

/** The tab a track is brought forward on (KAN-93). */
const REVEAL_TABS: Record<Reveal["kind"], Tab> = {
  track: "tracks",
  album: "albums",
  artist: "artists",
};

/** The tab a place of the music's page shows. */
export const tabOf = ({ tab, reveal }: Place): Tab =>
  tab ?? (reveal ? REVEAL_TABS[reveal.kind] : "tracks");

/** Whether a place has a search or filters. */
export const isSearching = ({ query = "", filters = NO_FILTERS }: Place): boolean =>
  searchWords(query).length > 0 || filterCount(filters) > 0;

const sameList = (a: ChosenList | null, b: ChosenList | null) =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);

/**
 * An album or an artist asked for again is where the window is; a track is
 * brought forward each time.
 */
const sameReveal = (a: Reveal | undefined, b: Reveal | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.kind !== "track" &&
    a.kind === b.kind &&
    a.track === b.track &&
    a.name === b.name);

const sameFilters = (a: Filters = NO_FILTERS, b: Filters = NO_FILTERS) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** The same place, so going there again adds nothing to the history. */
export function samePlace(a: Place, b: Place): boolean {
  return (
    a.page === b.page &&
    a.library === b.library &&
    sameList(a.list, b.list) &&
    a.doing === b.doing &&
    tabOf(a) === tabOf(b) &&
    a.section === b.section &&
    (a.query ?? "") === (b.query ?? "") &&
    sameFilters(a.filters, b.filters) &&
    (a.guests ?? false) === (b.guests ?? false) &&
    sameReveal(a.reveal, b.reveal) &&
    a.group === b.group &&
    a.album === b.album &&
    (a.listed ?? false) === (b.listed ?? false)
  );
}

/** Whether a new playlist by rule is being made there. */
export function isMaking({ doing }: Place): boolean {
  return doing !== undefined && doing !== "rename";
}

/**
 * In the wall of covers (KAN-159), whether a place is the wall itself: the
 * music, with an album open over it or not. The rest opens over the wall: the
 * other pages, and the music's lists of tracks, of artists…
 */
export function isWall({ page, listed }: Place): boolean {
  return page === "tracks" && !listed;
}

/** The last place like this, the one shown included. */
function lastPlace({ places, at }: History, like: (place: Place) => boolean): Place | undefined {
  return places
    .slice(0, at + 1)
    .reverse()
    .find(like);
}

/** What the wall shows behind a page open over it: as it was left. */
export function wallPlace(history: History): Place {
  return lastPlace(history, isWall) ?? MUSIC;
}

/** `history`, what was being done on the place shown given up. */
function settle(history: History): History {
  const { places, at } = history;
  if (!places[at].doing) return history;
  const settled = { ...places[at], doing: undefined };
  return { ...history, places: places.map((place, i) => (i === at ? settled : place)) };
}

/** `history` once `next` is gone to: the places after the one shown are dropped. */
export function goTo(before: History, next: Place): History {
  if (samePlace(before.places[before.at], next)) return before;
  const history = settle(before);
  const then = <T>(all: T[], last: T) =>
    [...all.slice(0, history.at + 1), last].slice(-(KEPT_PLACES + 1));
  const places = then(history.places, next);
  return {
    places,
    at: places.length - 1,
    ids: then(history.ids, history.made),
    made: history.made + 1,
  };
}

/**
 * The place shown changed where it is, with nothing added behind it. When it
 * comes to the place behind it (a search emptied), that one is shown again,
 * as it was left.
 */
export function amend(history: History, change: Partial<Place>): History {
  const { places, ids, at } = history;
  const next = { ...places[at], ...change };
  if (samePlace(places[at], next)) return history;
  if (at > 0 && samePlace(places[at - 1], next)) {
    const others = <T>(all: T[]) => all.filter((_, i) => i !== at);
    return { ...history, places: others(places), ids: others(ids), at: at - 1 };
  }
  return { ...history, places: places.map((place, i) => (i === at ? next : place)) };
}

/**
 * The search of the place shown changed: a search that begins is a place of
 * its own, « Précédent » leaves it; what is typed next changes that one.
 */
export function searchIn(history: History, change: Partial<Place>): History {
  const now = history.places[history.at];
  const next = { ...now, ...change };
  return !isSearching(now) && isSearching(next) ? goTo(history, next) : amend(history, change);
}

/**
 * What is open closed: one place back when it was opened from there, so
 * that « Précédent » does not open it again.
 */
export function closeIn(history: History, change: Partial<Place>): History {
  const { places, at } = history;
  const next = { ...places[at], ...change };
  return at > 0 && samePlace(places[at - 1], next) ? step(history, -1) : goTo(history, next);
}

/** One place back (-1) or forward (1), when there is one. */
export function step(history: History, by: -1 | 1): History {
  const at = history.at + by;
  return at < 0 || at >= history.places.length ? history : { ...settle(history), at };
}

/** Where to go: a page, and what it shows (nothing chosen when left out). */
export type Destination = Partial<Place> & { page: Page };

export const placeOf = (to: Destination): Place => ({ library: null, list: null, ...to });

/**
 * Where `to` leads from `history` (KAN-167): the music's page, and the
 * favourites', keep their tab and their search from a library to another
 * and from one visit to the next, with nothing open. Not what comes with its
 * own: a figure's filters, a track that a search could hide, `MUSIC`.
 * On the wall of covers, the wall and the lists open over it each keep theirs.
 */
export function placeFrom(history: History, to: Destination, wall = false): Place {
  const next = placeOf(to);
  if (to.filters || (to.reveal && to.reveal.kind !== "album")) {
    // On the wall, neither is the wall itself.
    return wall && to.page === "tracks" ? { ...next, listed: true } : next;
  }
  if (to.reveal || to.tab) return next;
  const left = lastPlace(
    history,
    (place) => place.page === to.page && (!wall || isWall(place) === isWall(next)),
  );
  if (!left) return next;
  const { query, filters, guests } = left;
  return { ...next, tab: tabOf(left), query, filters, guests };
}

/** `history` once back on `page`, as it was left; at its start when it was not seen. */
export function returnTo(history: History, page: Page, wall = false): History {
  const left = lastPlace(history, (place) => place.page === page && !(wall && isWall(place)));
  if (left) return goTo(history, left);
  const listed = wall && page === "tracks";
  return goTo(
    history,
    placeOf(listed ? { page, library: wallPlace(history).library, listed } : { page }),
  );
}

/**
 * The numbers of the places like the one shown, itself first, then the last
 * ones left. With `returned`, only those it is a return to: by « Précédent »,
 * or by its page's button, not chosen anew.
 */
export function alike({ places, ids, at }: History, returned = false): number[] {
  const like = (place: Place) => (returned ? place === places[at] : samePlace(place, places[at]));
  return ids.filter((_, i) => i <= at && like(places[i])).reverse();
}

export interface Navigation {
  place: Place;
  /** The number of the place shown: what is drawn for it is drawn anew for another. */
  id: number;
  go: (to: Destination) => void;
  /** A page by its button: as it was left (returnTo); at its start from itself. */
  open: (page: Page) => void;
  /** Another place, the one shown but for this: another tab, an album opened. */
  turn: (change: Partial<Place>) => void;
  /** What is open closed (closeIn). */
  close: (change: Partial<Place>) => void;
  /** The search or the filters changed (searchIn). */
  search: (change: Partial<Place>) => void;
  /** The place shown changed where it is (amend). */
  amend: (change: Partial<Place>) => void;
  /**
   * What was kept under this name with the place shown, else with the last
   * one like it; with `returned`, only as `alike` says.
   */
  kept: (name: string, returned?: boolean) => unknown;
  /** Keeps something with the place shown: a scroll, how much was drawn. */
  keep: (name: string, value: unknown) => void;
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

/** What is over the page shown (Trail.tsx): its name, and how to go back to it. */
export interface Step {
  name: string;
  go: () => void;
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

/** ↓ or Enter in the search field (KAN-173): the list of the page takes the keyboard. */
export const LIST_KEY = "kanade:list";

/**
 * To the list of the page; without one (folders, an empty page), to the
 * first thing of the tab.
 */
export function goToList() {
  if (!window.dispatchEvent(new Event(LIST_KEY, { cancelable: true }))) return;
  const [list, button] = [":is([role=grid], .folder-row)", "button"].map((what) =>
    document.querySelector<HTMLElement>(`.view-panel ${what}`),
  );
  (list ?? button)?.focus();
}

/** Outside App (a component tested alone): the music, and nowhere to go. */
export const OUTSIDE: Navigation = {
  place: MUSIC,
  id: 0,
  go: () => undefined,
  open: () => undefined,
  turn: () => undefined,
  close: () => undefined,
  search: () => undefined,
  amend: () => undefined,
  kept: () => undefined,
  keep: () => undefined,
  back: () => undefined,
  forward: () => undefined,
  canBack: false,
  canForward: false,
  askSearch: () => undefined,
  searchAsked: 0,
  takeSearch: () => false,
  searchSlot: null,
};

export const NavigationContext = createContext(OUTSIDE);

export function useNavigation(): Navigation {
  return useContext(NavigationContext);
}

/** A state found again when its place is gone back to: how much of a list is drawn. */
export function useKeptState<T>(name: string, initial: T): [T, (value: T) => void] {
  const { kept, keep } = useNavigation();
  const [value, setValue] = useState(() => (kept(name) as T | undefined) ?? initial);
  return [
    value,
    (next) => {
      setValue(next);
      keep(name, next);
    },
  ];
}
