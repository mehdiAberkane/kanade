// What the page of an artist, a genre (KAN-111) and a folder (KAN-112)
// share: their albums as tiles, a long list shown a part at a time, and what
// can be done with all their tracks.
import { useState, type ReactNode } from "react";
import { albumLine, type Album } from "../lib/albums";
import { albumGroup, groupButton, useGroupPlay, type GroupMenuAsked } from "../lib/groups";
import { formatNumber } from "../lib/libraries";
import { useKeptState } from "../lib/navigation";
import type { Track } from "../lib/tracks";
import { useCoverEditing } from "../lib/useCoverEditor";
import { useAnalysing } from "../lib/useLoudness";
import { useSending } from "../lib/useSend";
import { useTagEditing } from "../lib/useTagEditor";
import { Cover } from "./AlbumGrid";
import { GroupMenu } from "./GroupMenu";
import { MixButton } from "./MixButton";
import { PlayAll } from "./PlayAll";
import { AddToPlaylist } from "./PlaylistChooser";
import { SendToPhoneButton } from "./SendToPhone";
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
 * Play, start a mix, add to a playlist, send, analyse, lighten the covers,
 * write the ratings; `children`, what only this group can do, beside the
 * playlists.
 */
export function GroupActions({
  tracks,
  title,
  children,
}: {
  tracks: Track[];
  title: string;
  children?: ReactNode;
}) {
  const sending = useSending();
  const analysing = useAnalysing();
  const tagging = useTagEditing();
  const covers = useCoverEditing();
  return (
    <div className="settings-row">
      <PlayAll ids={tracks.map((t) => t.id)} />
      <MixButton ids={tracks.map((t) => t.id)} name={title} />
      <AddToPlaylist tracks={tracks.map((t) => t.id)} />
      {children}
      {sending && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            sending.open({ tracks, playlists: [], title });
          }}
        >
          Envoyer vers un dossier…
        </button>
      )}
      <SendToPhoneButton target={() => ({ tracks, title })} />
      {analysing && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            analysing.open({ tracks, title });
          }}
        >
          Analyser le volume…
        </button>
      )}
      {covers && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            covers.lighten(tracks, title);
          }}
        >
          Alléger les pochettes…
        </button>
      )}
      {tagging && tracks.some((t) => t.rating > 0) && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            tagging.rate(tracks);
          }}
        >
          Écrire les notes dans les fichiers…
        </button>
      )}
    </div>
  );
}
