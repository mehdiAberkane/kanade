// Going to a track (KAN-93): its album or its artist on the music's page,
// or the track playing in the list its queue was played from. The page
// gone to finds them among the tracks it shows (`Place.reveal`): nothing is
// read again.
import { useContext } from "react";
import type { PlayOrigin } from "./audio";
import { useNavigation, type Destination, type Place, type Reveal } from "./navigation";
import { originPlace, usePlaying } from "./playing";
import type { Playlist } from "./playlists";
import { usePlaylists } from "./usePlaylists";
import { TracksContext, trackIndex } from "./useTracks";

/**
 * The music's page with `reveal` brought forward: in the library shown
 * when the track is in it, else in all the music.
 */
export function revealPlace(
  place: Place,
  reveal: Reveal,
  libraryId: number | undefined,
): Destination {
  const kept = place.page === "tracks" && place.library !== null && place.library === libraryId;
  return { page: "tracks", library: kept ? place.library : null, reveal };
}

/**
 * « Montrer le morceau en cours »: the track selected in the list its
 * queue plays from, else in the music (an album, an artist, files opened
 * from the Explorer). A folder of playlists lists them, not their tracks:
 * the first of its playlists that holds the track.
 */
export function playingPlace(
  place: Place,
  track: number,
  origin: PlayOrigin | null,
  libraryId: number | undefined,
  lists: readonly Playlist[] = [],
): Destination {
  const reveal: Reveal = { kind: "track", track };
  if (origin?.kind === "folder") {
    const holding = lists.find((p) => p.folder === origin.id && p.tracks.includes(track));
    return holding
      ? { page: "playlists", list: { kind: "playlist", id: holding.id }, reveal }
      : revealPlace(place, reveal, libraryId);
  }
  const from = origin === null ? null : originPlace(origin);
  return from ? { ...from, reveal } : revealPlace(place, reveal, libraryId);
}

/** A track of the libraries: one played in passing (KAN-74) is nowhere to go. */
export function listed(id: number | null | undefined): id is number {
  return typeof id === "number" && id > 0;
}

export interface GoTo {
  /** Its album, or its artist, on the music's page; or, by `name`, one of its album's. */
  open: (kind: "album" | "artist", track: number, name?: string) => void;
  /** The track playing, where its queue comes from; null without one. */
  showPlaying: (() => void) | null;
}

/** The ways to a track, from the menu, the player's bar and its keys. */
export function useGoTo(): GoTo {
  const { place, go } = useNavigation();
  // Only looked at: the page gone to reads the tracks when it shows them.
  const tracks = useContext(TracksContext)?.tracks;
  const { id, origin } = usePlaying();
  const lists = usePlaylists()?.playlists?.playlists;
  const libraryOf = (track: number) =>
    tracks ? trackIndex(tracks).get(track)?.libraryId : undefined;
  return {
    open: (kind, track, name) => {
      const reveal = name === undefined ? { kind, track } : { kind, track, name };
      go(revealPlace(place, reveal, libraryOf(track)));
    },
    showPlaying: listed(id)
      ? () => {
          go(playingPlace(place, id, origin, libraryOf(id), lists));
        }
      : null,
  };
}
