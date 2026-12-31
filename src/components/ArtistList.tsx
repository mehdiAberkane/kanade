import { useMemo } from "react";
import { artistLine, type Artist } from "../lib/artists";
import { lazily } from "../lib/groups";
import { formatNumber } from "../lib/libraries";
import type { GridPlace } from "./AlbumGrid";
import { CoverList } from "./CoverList";
import { SettingBox } from "./SettingBox";

interface Props {
  /** In the order shown. */
  artists: Artist[];
  /** An artist's tracks, in the order they play on their page. */
  tracksOf: (artist: Artist) => number[];
  /** The track-only artists are listed too. */
  showAll: boolean;
  onShowAll: (showAll: boolean) => void;
  /** Name of the list, for screen readers. */
  label: string;
  /** Where the list was left: the artist focused and the scroll. */
  start: GridPlace;
  onMoved: (place: GridPlace) => void;
  onOpen: (artist: Artist, scrollTop: number) => void;
}

export function ArtistList({
  artists,
  tracksOf,
  showAll,
  onShowAll,
  label,
  start,
  onMoved,
  onOpen,
}: Props) {
  const entries = useMemo(
    () =>
      artists.map((artist) => ({
        key: artist.key,
        name: artist.name,
        line: artistLine(artist),
        cover: artist.cover,
        apart: artist.various || artist.unknown,
        origin: { kind: "artist" as const, name: artist.name },
        tracks: lazily(() => tracksOf(artist)),
      })),
    [artists, tracksOf],
  );
  const count = artists.length;
  return (
    <CoverList
      entries={entries}
      label={label}
      jumpLabel="Aller à l'artiste"
      count={`${formatNumber(count)} ${count > 1 ? "artistes" : "artiste"}`}
      toolbar={
        <>
          <label>
            <input
              type="checkbox"
              checked={showAll}
              onChange={(event) => {
                onShowAll(event.target.checked);
              }}
            />{" "}
            Aussi les artistes des seuls morceaux (invités, compilations)
          </label>
          <SettingBox
            name="groupFeaturing"
            title="« feat. », « ft. » et « featuring » seulement : « Simon & Garfunkel » reste un seul nom."
          >
            Ranger « A feat. B » sous A
          </SettingBox>
        </>
      }
      prefix="artist"
      start={start}
      onMoved={onMoved}
      onOpen={(index, scrollTop) => {
        onOpen(artists[index], scrollTop);
      }}
    />
  );
}
