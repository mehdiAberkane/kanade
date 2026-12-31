import { describe, expect, it } from "vitest";
import type { PlayerState, PlayOrigin } from "./audio";
import {
  NOTHING_PLAYING,
  originKey,
  originPlace,
  originText,
  playAllDoes,
  playingFrom,
  playingOf,
  type OriginNames,
} from "./playing";
import type { Playlists } from "./playlists";
import { FLAT_EQUALIZER } from "./equalizer";

const state = (over: Partial<PlayerState>): PlayerState => ({
  current: null,
  playing: false,
  positionMs: 0,
  volume: 1,
  muted: false,
  repeat: "off",
  shuffle: false,
  queueLength: 0,
  queueVersion: 0,
  at: null,
  notice: null,
  leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
  gain: null,
  stopAfter: false,
  origin: null,
  crossfade: { seconds: 2, albumsGapless: true },
  equalizer: FLAT_EQUALIZER,
  sleep: null,
  endless: false,
  alwaysPrevious: false,
  canRefill: false,
  ended: false,
  ...over,
});

const track = {
  id: 7,
  title: "So What",
  artist: null,
  album: null,
  durationMs: 1000,
  hasCover: false,
  skip: null,
};

const LIST: PlayOrigin = { kind: "playlist", id: 3 };

const PLAYLISTS: Playlists = {
  folders: [{ id: 1, name: "Soirées" }],
  playlists: [{ id: 3, name: "Jazz", folder: 1, tracks: [], changedMs: 0, rule: null }],
  auto: [{ kind: "neverPlayed", name: "Jamais écoutés", tracks: [] }],
};

const NAMES: OriginNames = { libraries: [{ id: 2, name: "Musique" }], playlists: PLAYLISTS };
const UNREAD: OriginNames = { libraries: null, playlists: null };

describe("what the lists mark of the player (KAN-96)", () => {
  it("takes the track, whether it plays, and the queue's origin", () => {
    expect(playingOf(state({ origin: LIST }))).toBe(NOTHING_PLAYING);
    expect(playingOf(state({ current: track, playing: true, origin: LIST }))).toEqual({
      id: 7,
      playing: true,
      origin: LIST,
      ended: false,
    });
  });

  it("tells the same list from another", () => {
    expect(originKey(null)).toBe("");
    expect(originKey({ kind: "favorites" })).toBe("favorites");
    expect(originKey({ kind: "library", id: null })).toBe("library:null");
    expect(originKey({ kind: "auto", id: "top" })).toBe("auto:top");
    expect(originKey({ kind: "artist", name: "Nina" })).toBe("artist:Nina");
    expect(originKey({ kind: "genre", name: "Jazz" })).toBe("genre:Jazz");
    expect(originKey({ kind: "directory", name: "Blue" })).toBe("directory:Blue");
    expect(originKey({ kind: "mix", name: "Blue" })).toBe("mix:Blue");
    // An album by its title and artist: one without artist is another one.
    const album = (artist: string | null): PlayOrigin => ({ kind: "album", title: "Blue", artist });
    expect(originKey(album("Joni"))).toBe(originKey(album("Joni")));
    expect(originKey(album(null))).not.toBe(originKey(album("")));
    expect(originKey({ kind: "folder", id: 3 })).not.toBe(originKey(LIST));
  });

  it("says whether the queue plays from a list, and how", () => {
    const paused = { id: 7, playing: false, origin: LIST, ended: false };
    expect(playingFrom(NOTHING_PLAYING, LIST)).toBeNull();
    expect(playingFrom(paused, { kind: "playlist", id: 4 })).toBeNull();
    expect(playingFrom(paused, { kind: "playlist", id: 3 })).toBe("paused");
    expect(playingFrom({ ...paused, playing: true }, LIST)).toBe("playing");
  });

  it("says what « Lire » of a list does (KAN-124)", () => {
    const playing = { id: 7, playing: true, origin: LIST, ended: false };
    expect(playAllDoes(playing, LIST, [5, 7])).toBe("pause");
    expect(playAllDoes({ ...playing, playing: false }, LIST, [5, 7])).toBe("resume");
    // Nothing plays, or from elsewhere.
    expect(playAllDoes(NOTHING_PLAYING, LIST, [7])).toBe("play");
    expect(playAllDoes(playing, { kind: "playlist", id: 4 }, [7])).toBe("play");
    expect(playAllDoes(playing, null, [7])).toBe("play");
    // A search that leaves the track out, or another folder of the same name.
    expect(playAllDoes(playing, LIST, [5, 6])).toBe("play");
    const cd1: PlayOrigin = { kind: "directory", name: "CD1" };
    expect(playAllDoes({ ...playing, origin: cd1 }, { ...cd1 }, [1, 2])).toBe("play");
    expect(playAllDoes({ ...playing, origin: cd1 }, { ...cd1 }, [6, 7])).toBe("pause");
    // The queue ended: the list again, not its last track alone.
    expect(playAllDoes({ ...playing, playing: false, ended: true }, LIST, [5, 7])).toBe("play");
  });

  it("names the list, once known", () => {
    const said = (origin: PlayOrigin, names = NAMES) => originText(origin, names);
    expect(said({ kind: "library", id: null }, UNREAD)).toBe("« Toute la musique »");
    expect(said({ kind: "library", id: 2 })).toBe("la bibliothèque « Musique »");
    expect(said({ kind: "favorites" }, UNREAD)).toBe("les favoris");
    expect(said(LIST)).toBe("la liste « Jazz »");
    expect(said({ kind: "folder", id: 1 })).toBe("le dossier de listes « Soirées »");
    expect(said({ kind: "auto", id: "neverPlayed" })).toBe("la liste « Jamais écoutés »");
    expect(said({ kind: "album", title: "Blue", artist: null }, UNREAD)).toBe("l'album « Blue »");
    expect(said({ kind: "artist", name: "Nina" }, UNREAD)).toBe("l'artiste « Nina »");
    expect(said({ kind: "genre", name: "Jazz" }, UNREAD)).toBe("le genre « Jazz »");
    expect(said({ kind: "directory", name: "Blue" }, UNREAD)).toBe("le dossier « Blue »");
    expect(said({ kind: "mix", name: "Blue" }, UNREAD)).toBe("le mix de « Blue »");
    // Removed since, or not read yet: nothing to say.
    for (const gone of [
      { kind: "library", id: 9 },
      { kind: "playlist", id: 9 },
      { kind: "folder", id: 9 },
      { kind: "auto", id: "top" },
    ] satisfies PlayOrigin[]) {
      expect(said(gone)).toBeNull();
      expect(said(gone, UNREAD)).toBeNull();
    }
  });

  it("goes to the list's page; an album, an artist, a genre or a folder has none", () => {
    expect(originPlace({ kind: "library", id: 2 })).toEqual({ page: "tracks", library: 2 });
    expect(originPlace({ kind: "favorites" })).toEqual({ page: "favorites" });
    expect(originPlace(LIST)).toEqual({ page: "playlists", list: LIST });
    expect(originPlace({ kind: "folder", id: 1 })).toEqual({
      page: "playlists",
      list: { kind: "folder", id: 1 },
    });
    expect(originPlace({ kind: "auto", id: "top" })).toEqual({
      page: "playlists",
      list: { kind: "auto", id: "top" },
    });
    expect(originPlace({ kind: "album", title: "Blue", artist: null })).toBeNull();
    expect(originPlace({ kind: "artist", name: "Nina" })).toBeNull();
    expect(originPlace({ kind: "genre", name: "Jazz" })).toBeNull();
    expect(originPlace({ kind: "directory", name: "Blue" })).toBeNull();
    expect(originPlace({ kind: "mix", name: "Blue" })).toBeNull();
  });
});
