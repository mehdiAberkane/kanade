import { useMemo } from "react";
import { artistLine, type Artist } from "../lib/artists";
import { formatNumber } from "../lib/libraries";
import { CoverList } from "./CoverList";

interface Props {
  /** In the order shown. */
  artists: Artist[];
  /** The track-only artists are listed too. */
  showAll: boolean;
  onShowAll: (showAll: boolean) => void;
  /** Name of the list, for screen readers. */
  label: string;
  /** Where the list was left: the artist focused and the scroll. */
  start: { key: string | null; scrollTop: number };
  onOpen: (artist: Artist, scrollTop: number) => void;
}

export function ArtistList({ artists, showAll, onShowAll, label, start, onOpen }: Props) {
  const entries = useMemo(
    () =>
      artists.map((artist) => ({
        key: artist.key,
        name: artist.name,
        line: artistLine(artist),
        cover: artist.cover,
        apart: artist.various || artist.unknown,
      })),
    [artists],
  );
  const count = artists.length;
  return (
    <CoverList
      entries={entries}
      label={label}
      jumpLabel="Aller à l'artiste"
      count={`${formatNumber(count)} ${count > 1 ? "artistes" : "artiste"}`}
      toolbar={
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
      }
      prefix="artist"
      start={start}
      onOpen={(index, scrollTop) => {
        onOpen(artists[index], scrollTop);
      }}
    />
  );
}
