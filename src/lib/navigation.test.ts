import { describe, expect, it } from "vitest";
import {
  goTo,
  HOME,
  isWall,
  KEPT_PLACES,
  placeOf,
  samePlace,
  START,
  step,
  wallPlace,
  type Place,
} from "./navigation";
import { NO_FILTERS } from "./search";

const library = (id: number): Place => placeOf({ page: "tracks", library: id });

describe("the places gone to (KAN-66)", () => {
  it("goes to a place, back and forth, and drops what came after on a new one", () => {
    const health = placeOf({ page: "health" });
    let history = goTo(goTo(START, library(1)), health);
    expect(history.places).toEqual([HOME, library(1), health]);
    history = step(step(history, -1), -1);
    expect(history.at).toBe(0);
    expect(step(history, -1)).toBe(history);
    history = goTo(step(history, 1), placeOf({ page: "stats" }));
    expect(history.places.map((p) => p.page)).toEqual(["tracks", "tracks", "stats"]);
    expect(step(history, 1)).toBe(history);
  });

  it("adds nothing for the place shown, unless it opens with filters", () => {
    const history = goTo(START, library(2));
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
    // Opened from a figure of the statistics: its filters, each time.
    const filtered = placeOf({ page: "tracks", library: 2, filters: NO_FILTERS });
    expect(goTo(history, filtered).places).toHaveLength(3);
    // A track brought forward (KAN-93): each time too.
    const shown = placeOf({ page: "tracks", library: 2, reveal: { kind: "track", track: 7 } });
    expect(goTo(history, shown).places).toHaveLength(3);
    expect(samePlace(library(2), shown)).toBe(false);
  });

  it("keeps a bounded number of places behind", () => {
    let history = START;
    for (let i = 1; i <= KEPT_PLACES + 10; i++) history = goTo(history, library(i));
    expect(history.places).toHaveLength(KEPT_PLACES + 1);
    expect(history.at).toBe(KEPT_PLACES);
    expect(history.places[KEPT_PLACES]).toEqual(library(KEPT_PLACES + 10));
  });
});

describe("the wall of covers (KAN-159)", () => {
  const album = placeOf({ page: "tracks", library: 2, reveal: { kind: "album", track: 9 } });
  const listed = placeOf({ page: "tracks", library: 2, listed: true });

  it("is the music, with an album open over it or not", () => {
    expect([HOME, library(2), album].map(isWall)).toEqual([true, true, true]);
    const over = [
      listed,
      placeOf({ page: "health" }),
      placeOf({ page: "tracks", filters: NO_FILTERS }),
      placeOf({ page: "tracks", reveal: { kind: "artist", track: 9 } }),
      placeOf({ page: "tracks", reveal: { kind: "track", track: 9 } }),
    ];
    expect(over.map(isWall)).toEqual(over.map(() => false));
  });

  it("stays behind the pages open over it as it was last", () => {
    expect(wallPlace(START)).toBe(HOME);
    let history = goTo(goTo(goTo(START, library(2)), listed), placeOf({ page: "stats" }));
    expect(wallPlace(history)).toEqual(library(2));
    // Of what is behind only, not of what « Suivant » would bring back.
    history = step(step(step(goTo(START, album), -1), 1), -1);
    expect(wallPlace(history)).toBe(HOME);
    // The oldest places are dropped: with none left, all the music.
    let long = START;
    for (let i = 0; i <= KEPT_PLACES; i++) {
      long = goTo(long, placeOf({ page: i % 2 ? "health" : "stats" }));
    }
    expect(wallPlace(long)).toBe(HOME);
  });

  it("is another place than the music's own page over it", () => {
    expect(samePlace(library(2), listed)).toBe(false);
    expect(samePlace(listed, placeOf({ page: "tracks", library: 2, listed: true }))).toBe(true);
  });
});
