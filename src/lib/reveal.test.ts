// Going to a track (KAN-93): the places its album, its artist or the track
// playing are brought forward on.
import { describe, expect, it } from "vitest";
import { placeOf } from "./navigation";
import { listed, playingPlace, revealPlace } from "./reveal";

const music = (library: number | null) => placeOf({ page: "tracks", library });

describe("the places a track is brought forward on", () => {
  it("keeps the music's library shown when the track is in it, else all the music", () => {
    const album = { kind: "album", track: 7 } as const;
    expect(revealPlace(music(2), album, 2)).toEqual({ page: "tracks", library: 2, reveal: album });
    expect(revealPlace(music(2), album, 3)).toEqual({
      page: "tracks",
      library: null,
      reveal: album,
    });
    expect(revealPlace(music(null), album, 2).library).toBeNull();
    // From another page, or the track's library unknown: all the music.
    expect(revealPlace(placeOf({ page: "stats" }), album, 2).library).toBeNull();
    expect(revealPlace(music(2), album, undefined).library).toBeNull();
  });

  it("shows the track playing in the list its queue comes from, else in the music", () => {
    const reveal = { kind: "track", track: 7 };
    const stats = placeOf({ page: "stats" });
    expect(playingPlace(stats, 7, { kind: "library", id: 2 }, 2)).toEqual({
      page: "tracks",
      library: 2,
      reveal,
    });
    expect(playingPlace(stats, 7, { kind: "favorites" }, 2)).toEqual({ page: "favorites", reveal });
    expect(playingPlace(stats, 7, { kind: "playlist", id: 4 }, 2)).toEqual({
      page: "playlists",
      list: { kind: "playlist", id: 4 },
      reveal,
    });
    // A folder of playlists: the first of them that holds the track.
    const list = (id: number, folder: number | null, tracks: number[]) => ({
      id,
      name: `Liste ${String(id)}`,
      folder,
      tracks,
      changedMs: 0,
      rule: null,
    });
    const lists = [list(1, 3, [7]), list(2, 5, [8]), list(4, 5, [7, 8]), list(6, 5, [7])];
    expect(playingPlace(stats, 7, { kind: "folder", id: 5 }, 2, lists)).toEqual({
      page: "playlists",
      list: { kind: "playlist", id: 4 },
      reveal,
    });
    // None of them now: the music.
    expect(playingPlace(stats, 9, { kind: "folder", id: 5 }, 2, lists)).toEqual({
      page: "tracks",
      library: null,
      reveal: { kind: "track", track: 9 },
    });
    expect(playingPlace(stats, 7, { kind: "folder", id: 5 }, 2).page).toBe("tracks");
    // An album, an artist, files opened from the Explorer: the music.
    expect(playingPlace(stats, 7, { kind: "album", title: "A", artist: "B" }, 2)).toEqual({
      page: "tracks",
      library: null,
      reveal,
    });
    expect(playingPlace(music(2), 7, null, 2)).toEqual({ page: "tracks", library: 2, reveal });
  });

  it("goes to a track of the libraries only", () => {
    expect(listed(3)).toBe(true);
    expect(listed(-3)).toBe(false);
    expect(listed(null)).toBe(false);
    expect(listed(undefined)).toBe(false);
  });
});
