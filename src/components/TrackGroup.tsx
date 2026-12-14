// What the page of an artist, a genre (KAN-111) and a folder (KAN-112)
// share: their albums as tiles, a long list shown a part at a time, and what
// can be done with all their tracks.
import { useState, type ReactNode } from "react";
import { albumLine, NO_ALBUM, type Album } from "../lib/albums";
import { formatNumber } from "../lib/libraries";
import type { Track } from "../lib/tracks";
import { useCoverEditing } from "../lib/useCoverEditor";
import { useAnalysing } from "../lib/useLoudness";
import { useLyricsConverting } from "../lib/useLyricsConvert";
import { useSending } from "../lib/useSend";
import { useTagEditing } from "../lib/useTagEditor";
import { Cover } from "./AlbumGrid";
import { MixButton } from "./MixButton";
import { PlayAll } from "./PlayAll";
import { AddToPlaylist } from "./PlaylistChooser";

/**
 * A row of album tiles that open the album; with `step`, that many at
 * first, then as many more at each click (a genre may have thousands).
 */
export function AlbumTiles({
  albums,
  onOpen,
  step,
}: {
  albums: Album[];
  onOpen: (album: Album) => void;
  step?: number;
}) {
  const [shown, setShown] = useState(step ?? albums.length);
  const more = albums.length - shown;
  return (
    <>
      <ul className="album-tiles">
        {albums.slice(0, shown).map((album) => (
          <li key={album.key}>
            <button
              type="button"
              className="album-tile-button"
              onClick={() => {
                onOpen(album);
              }}
            >
              <Cover album={album} size={140} />
              <span className="album-title">{album.title || NO_ALBUM}</span>
              <span className="album-line">{albumLine(album)}</span>
            </button>
          </li>
        ))}
      </ul>
      {step !== undefined && (
        <ShowMore
          more={more}
          step={step}
          words={ALBUMS}
          onMore={() => {
            setShown(shown + step);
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
 * Play, start a mix, add to a playlist, send, analyse, convert the lyrics,
 * lighten the covers, write the ratings; `children`, what only this group
 * can do, beside the playlists.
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
  const converting = useLyricsConverting(tracks);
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
      {converting && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            converting.open({ tracks, title });
          }}
        >
          Convertir les paroles…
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
