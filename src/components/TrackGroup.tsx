// What the page of an artist, a genre (KAN-111) and a folder (KAN-112)
// share: their albums as tiles, a long list shown a part at a time, and what
// can be done with all their tracks.
import { useState } from "react";
import { albumLine, type Album } from "../lib/albums";
import { albumGroup, groupButton, useGroupPlay, type GroupMenuAsked } from "../lib/groups";
import { formatNumber } from "../lib/libraries";
import { useKeptState } from "../lib/navigation";
import type { Track } from "../lib/tracks";
import { Cover } from "./AlbumGrid";
import { useGroupEntries } from "./groupEntries";
import { GroupActions } from "./GroupHeader";
import { GroupMenu } from "./GroupMenu";
import type { MenuGroup } from "./Menu";
import { TilePlay } from "./TilePlay";

/**
 * A row of album tiles that open the album; with `step`, that many at
 * first, then as many more at each click (a genre may have thousands).
 */
export function AlbumTiles({
  albums,
  onOpen,
  step,
  artist,
}: {
  albums: Album[];
  onOpen: (album: Album) => void;
  step?: number;
  /** On an artist's page: their menus do not go to it. */
  artist?: string;
}) {
  const groups = useGroupPlay();
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);
  const [asked, setAsked] = useKeptState("tiles", step ?? 0);
  const shown = step === undefined ? albums.length : asked;
  const more = albums.length - shown;
  return (
    <>
      <ul className="album-tiles">
        {albums.slice(0, shown).map((album) => {
          const group = albumGroup(album, artist);
          const listeners = groupButton(group, groups?.play, setMenu);
          return (
            <li key={album.key}>
              <button
                type="button"
                className="album-tile-button"
                onClick={() => {
                  onOpen(album);
                }}
                {...listeners}
              >
                <Cover album={album} size={140} />
                <span className="album-title">{group.name}</span>
                <span className="album-line">{albumLine(album)}</span>
              </button>
              <TilePlay group={group} onContextMenu={listeners.onContextMenu} />
            </li>
          );
        })}
      </ul>
      {menu && (
        <GroupMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {step !== undefined && (
        <ShowMore
          more={more}
          step={step}
          words={ALBUMS}
          onMore={() => {
            setAsked(shown + step);
          }}
        />
      )}
    </>
  );
}

/** How « Afficher … de plus » names what it shows. */
export interface MoreWords {
  /** « albums ». */
  many: string;
  /** « derniers albums ». */
  last: string;
  /** « le dernier album ». */
  one: string;
}

const ALBUMS: MoreWords = { many: "albums", last: "derniers albums", one: "le dernier album" };

/** « Afficher 60 albums de plus (70 restants) »; nothing when none is left. */
export function ShowMore({
  more,
  step,
  words,
  onMore,
}: {
  more: number;
  step: number;
  words: MoreWords;
  onMore: () => void;
}) {
  if (more <= 0) return null;
  return (
    <button type="button" className="btn" onClick={onMore}>
      {more > step
        ? `Afficher ${formatNumber(step)} ${words.many} de plus (${formatNumber(more)} restants)`
        : more > 1
          ? `Afficher les ${formatNumber(more)} ${words.last}`
          : `Afficher ${words.one}`}
    </button>
  );
}

/**
 * What can be done with the tracks of an artist, a genre or a folder;
 * `own`, what only this page has.
 */
export function TracksActions({
  tracks,
  name,
  own,
}: {
  tracks: Track[];
  name: string;
  own?: MenuGroup;
}) {
  const entries = useGroupEntries(tracks, name);
  const more = [
    entries.queue,
    ...(own ? [own] : []),
    [entries.writeRatings, entries.lightenCovers],
    entries.send,
    [entries.analyse],
  ];
  return <GroupActions tracks={tracks} name={name} more={more} />;
}
