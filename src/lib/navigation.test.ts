import { describe, expect, it } from "vitest";
import {
  alike,
  amend,
  closeIn,
  goTo,
  MUSIC,
  isSearching,
  isWall,
  KEPT_PLACES,
  placeFrom,
  placeOf,
  returnTo,
  samePlace,
  searchIn,
  startAt,
  step,
  tabOf,
  wallPlace,
  type History,
  type Place,
} from "./navigation";
import { NO_FILTERS } from "./search";

const library = (id: number): Place => placeOf({ page: "tracks", library: id });

describe("the places gone to (KAN-66)", () => {
  it("goes to a place, back and forth, and drops what came after on a new one", () => {
    const health = placeOf({ page: "health" });
    let history = goTo(goTo(startAt(MUSIC), library(1)), health);
    expect(history.places).toEqual([MUSIC, library(1), health]);
    history = step(step(history, -1), -1);
    expect(history.at).toBe(0);
    expect(step(history, -1)).toBe(history);
    history = goTo(step(history, 1), placeOf({ page: "stats" }));
    expect(history.places.map((p) => p.page)).toEqual(["tracks", "tracks", "stats"]);
    expect(step(history, 1)).toBe(history);
  });

  it("adds nothing for the place shown, but for a track brought forward", () => {
    const history = goTo(startAt(MUSIC), library(2));
    expect(goTo(history, library(2))).toBe(history);
    const list = placeOf({ page: "playlists", list: { kind: "playlist", id: 4 } });
    const withList = goTo(history, list);
    expect(goTo(withList, placeOf({ page: "playlists", list: { kind: "playlist", id: 4 } }))).toBe(
      withList,
    );
    expect(samePlace(list, placeOf({ page: "playlists", list: { kind: "folder", id: 4 } }))).toBe(
      false,
    );
    expect(samePlace(list, placeOf({ page: "playlists" }))).toBe(false);
    // Opened from a figure of the statistics: its filters, once.
    const filtered = () =>
      placeOf({ page: "tracks", library: 2, filters: { ...NO_FILTERS, favorite: true } });
    const withFilters = goTo(history, filtered());
    expect(withFilters.places).toHaveLength(3);
    expect(goTo(withFilters, filtered())).toBe(withFilters);
    // No filter is as good as none given.
    expect(goTo(history, { ...library(2), filters: NO_FILTERS })).toBe(history);
    // A track brought forward (KAN-93): each time.
    const shown = () =>
      placeOf({ page: "tracks", library: 2, reveal: { kind: "track", track: 7 } });
    const withTrack = goTo(history, shown());
    expect(withTrack.places).toHaveLength(3);
    expect(goTo(withTrack, shown()).places).toHaveLength(4);
    // Its album or its artist: open already.
    const album = (track: number, name?: string) =>
      placeOf({ page: "tracks", library: 2, reveal: { kind: "album", track, name } });
    const withAlbum = goTo(history, album(7));
    expect(goTo(withAlbum, album(7))).toBe(withAlbum);
    expect(goTo(withAlbum, album(8)).places).toHaveLength(4);
    expect(goTo(withAlbum, album(7, "Air")).places).toHaveLength(4);
  });

  it("keeps a bounded number of places behind", () => {
    let history = startAt(MUSIC);
    for (let i = 1; i <= KEPT_PLACES + 10; i++) history = goTo(history, library(i));
    expect(history.places).toHaveLength(KEPT_PLACES + 1);
    expect(history.at).toBe(KEPT_PLACES);
    expect(history.places[KEPT_PLACES]).toEqual(library(KEPT_PLACES + 10));
  });
});

describe("what is being done on a playlist (KAN-186)", () => {
  const list = placeOf({ page: "playlists", list: { kind: "playlist", id: 4 } });
  const health = placeOf({ page: "health" });

  it("is another place, left with it", () => {
    const naming = goTo(goTo(startAt(MUSIC), list), { ...list, doing: "rename" });
    expect(naming.at).toBe(2);
    // Done, or given up: the playlist itself, as before.
    expect(amend(naming, { doing: undefined })).toMatchObject({ at: 1, places: [MUSIC, list] });
    // Gone elsewhere: « Précédent » shows the playlist, not its name to give.
    const away = goTo(amend(goTo(startAt(MUSIC), list), { doing: "rename" }), health);
    expect(away.places[1].doing).toBeUndefined();
    const ruling = goTo(startAt(MUSIC), placeOf({ page: "playlists", doing: "rule" }));
    const back = step(ruling, -1);
    expect(back.places[1].doing).toBeUndefined();
    expect(returnTo(goTo(ruling, health), "playlists").places[1].doing).toBeUndefined();
  });
});

describe("the wall of covers (KAN-159)", () => {
  const album = placeOf({ page: "tracks", library: 2, reveal: { kind: "album", track: 9 } });
  const listed = placeOf({ page: "tracks", library: 2, listed: true });

  it("is the music, with an album open over it or not", () => {
    expect([MUSIC, library(2), album].map(isWall)).toEqual([true, true, true]);
    const over = [
      listed,
      placeOf({ page: "health" }),
      placeFrom(startAt(MUSIC), { page: "tracks", filters: NO_FILTERS }, true),
      placeFrom(startAt(MUSIC), { page: "tracks", reveal: { kind: "artist", track: 9 } }, true),
      placeFrom(startAt(MUSIC), { page: "tracks", reveal: { kind: "track", track: 9 } }, true),
    ];
    expect(over.map(isWall)).toEqual(over.map(() => false));
  });

  it("stays behind the pages open over it as it was last", () => {
    expect(wallPlace(startAt(MUSIC))).toBe(MUSIC);
    let history = goTo(goTo(goTo(startAt(MUSIC), library(2)), listed), placeOf({ page: "stats" }));
    expect(wallPlace(history)).toEqual(library(2));
    // Of what is behind only, not of what « Suivant » would bring back.
    history = step(step(step(goTo(startAt(MUSIC), album), -1), 1), -1);
    expect(wallPlace(history)).toBe(MUSIC);
    // The oldest places are dropped: with none left, all the music.
    let long = startAt(MUSIC);
    for (let i = 0; i <= KEPT_PLACES; i++) {
      long = goTo(long, placeOf({ page: i % 2 ? "health" : "stats" }));
    }
    expect(wallPlace(long)).toBe(MUSIC);
  });

  it("is another place than the music's own page over it", () => {
    expect(samePlace(library(2), listed)).toBe(false);
    expect(samePlace(listed, placeOf({ page: "tracks", library: 2, listed: true }))).toBe(true);
  });
});

describe("what is kept from a place to another (KAN-167)", () => {
  /** The history once these were gone to, one after the other, as chosen by the user. */
  const visit = (...changes: ((h: History) => History)[]) =>
    changes.reduce((h, change) => change(h), startAt(MUSIC));
  const now = (h: History) => h.places[h.at];
  const turn = (change: Partial<Place>) => (h: History) => goTo(h, { ...now(h), ...change });
  const go = (to: Parameters<typeof placeFrom>[1], wall?: boolean) => (h: History) =>
    goTo(h, placeFrom(h, to, wall));
  const search = (query: string) => (h: History) => searchIn(h, { query });
  const back = (h: History) => step(h, -1);

  it("comes back to the albums with their search, by the page's button", () => {
    const left = visit(turn({ tab: "albums" }), search("soleil"), go({ page: "settings" }));
    expect(now(left)).toEqual(placeOf({ page: "settings" }));
    const returned = returnTo(left, "tracks");
    expect(now(returned)).toMatchObject({ page: "tracks", tab: "albums", query: "soleil" });
    // An album open is open again, and « Précédent » goes to the settings.
    const album = { kind: "album", track: 9 } as const;
    const open = visit(
      turn({ tab: "albums" }),
      turn({ reveal: album }),
      go({ page: "settings" }),
      (h) => returnTo(h, "tracks"),
    );
    expect(now(open).reveal).toBe(album);
    expect(now(back(open)).page).toBe("settings");
    // A page not seen yet, at its start.
    expect(now(returnTo(startAt(MUSIC), "health"))).toEqual(placeOf({ page: "health" }));
  });

  it("goes back from an album to its grid, and from a tab to the one before", () => {
    const open = visit(turn({ tab: "albums" }), turn({ reveal: { kind: "album", track: 9 } }));
    expect(now(back(open))).toEqual({ ...MUSIC, tab: "albums" });
    expect(now(back(back(open)))).toBe(MUSIC);
    const artist = visit(turn({ tab: "artists" }), turn({ group: "air" }), turn({ album: 4 }));
    expect(now(back(artist))).toEqual({ ...MUSIC, tab: "artists", group: "air" });
    expect(now(back(back(artist)))).toEqual({ ...MUSIC, tab: "artists" });
  });

  it("closes what is open by a step back, or goes on when it was not opened from there", () => {
    const album = { kind: "album", track: 9 } as const;
    const open = visit(turn({ tab: "albums" }), turn({ reveal: album }));
    const closed = closeIn(open, { reveal: undefined });
    expect(closed.at).toBe(1);
    // « Suivant » opens it again.
    expect(now(step(closed, 1)).reveal).toBe(album);
    // Opened from another page: its grid comes after it.
    const from = visit(go({ page: "stats" }), go({ page: "tracks", reveal: album }));
    const on = closeIn(from, { reveal: undefined });
    expect(on.at).toBe(3);
    expect(tabOf(now(from))).toBe("albums");
    const start = startAt(MUSIC);
    expect(closeIn(start, { reveal: undefined })).toBe(start);
  });

  it("makes one place of a search, however it is typed, and none of one emptied", () => {
    const typed = visit(turn({ tab: "albums" }), search("s"), search("sol"), search("soleil"));
    expect(typed.places.map((p) => p.query)).toEqual([undefined, undefined, "soleil"]);
    expect(isSearching(now(typed))).toBe(true);
    // Its number does not change as it is typed: what it keeps stays its own.
    expect(typed.ids).toEqual([0, 1, 2]);
    const emptied = search("")(typed);
    expect(emptied).toMatchObject({ at: 1, ids: [0, 1] });
    expect(now(emptied)).toEqual({ ...MUSIC, tab: "albums" });
    // Emptied twice (« Tout effacer »: the search, then the filters).
    expect(searchIn(emptied, { filters: NO_FILTERS })).toBe(emptied);
    // Spaces are no search yet.
    const spaces = visit(search("  "));
    expect(spaces.places).toHaveLength(1);
    expect(isSearching(now(spaces))).toBe(false);
    // The first place, or one come to with its search: changed where it is.
    const figure = visit(go({ page: "stats" }), go({ page: "tracks", query: "a", tab: "tracks" }));
    expect(now(search("")(figure)).query).toBe("");
    expect(search("")(figure).places).toHaveLength(3);
  });

  it("drops the numbers of the places dropped, and gives none twice", () => {
    const gone = visit(go({ page: "stats" }), back, go({ page: "health" }));
    expect(gone).toMatchObject({ ids: [0, 2], made: 3 });
    let long = startAt(MUSIC);
    for (let i = 1; i <= KEPT_PLACES + 2; i++) long = goTo(long, library(i));
    expect(long.ids).toHaveLength(KEPT_PLACES + 1);
    expect(long.ids[0]).toBe(2);
    expect(amend(long, { query: "a" }).ids).toBe(long.ids);
  });

  it("keeps the tab and the search from a library to another, with nothing open", () => {
    const open = visit(
      turn({ tab: "artists", guests: true }),
      search("air"),
      turn({ group: "air" }),
    );
    expect(now(go({ page: "tracks", library: 2 })(open))).toEqual({
      ...library(2),
      tab: "artists",
      guests: true,
      query: "air",
      filters: undefined,
    });
    // From another page as well.
    const away = go({ page: "tracks", library: 2 })(go({ page: "health" })(open));
    expect(now(away)).toMatchObject({ library: 2, tab: "artists", query: "air" });
    // What names its tab starts afresh; a track brought forward, without a
    // search that could hide it; a figure, with its own filters.
    expect(placeFrom(open, MUSIC)).toEqual(MUSIC);
    const track = { kind: "track", track: 9 } as const;
    expect(placeFrom(open, { page: "tracks", reveal: track })).toEqual(
      placeOf({ page: "tracks", reveal: track }),
    );
    const filters = { ...NO_FILTERS, favorite: true };
    expect(placeFrom(open, { page: "tracks", filters })).toEqual(
      placeOf({ page: "tracks", filters }),
    );
    // The favourites have their own search.
    expect(placeFrom(open, { page: "favorites" })).toEqual(placeOf({ page: "favorites" }));
  });

  it("keeps the wall's search and that of the lists over it apart (KAN-159)", () => {
    const wall = visit(search("soleil"));
    const lists = go({ page: "tracks", listed: true }, true)(wall);
    expect(now(lists)).toEqual(placeOf({ page: "tracks", listed: true }));
    const typed = searchIn(turn({ tab: "artists" })(lists), { query: "air" });
    expect(now(go({ page: "tracks", library: 2 }, true)(typed)).query).toBe("soleil");
    expect(now(go({ page: "tracks", library: 2, listed: true }, true)(typed))).toMatchObject({
      tab: "artists",
      query: "air",
    });
    // « Musique » over the wall: the lists as they were left, else at their
    // start, in the wall's library.
    const away = go({ page: "stats" }, true)(typed);
    expect(now(returnTo(away, "tracks", true))).toBe(now(typed));
    const fresh = visit(go({ page: "tracks", library: 2 }, true));
    expect(now(returnTo(fresh, "tracks", true))).toEqual(
      placeOf({ page: "tracks", library: 2, listed: true }),
    );
    expect(now(returnTo(fresh, "stats", true))).toEqual(placeOf({ page: "stats" }));
  });

  it("finds the places like the one shown, the last left first", () => {
    const again = visit(
      turn({ tab: "albums" }),
      go({ page: "stats" }),
      (h) => returnTo(h, "tracks"),
      go({ page: "health" }),
      turn({ page: "tracks", tab: "albums" }),
    );
    expect(alike(again)).toEqual([5, 3, 1]);
    // Returned to by its page's button; chosen anew the last time.
    expect(alike(again, true)).toEqual([5]);
    expect(alike(step(step(again, -1), -1), true)).toEqual([3, 1]);
  });
});
