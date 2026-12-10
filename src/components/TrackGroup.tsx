// What the page of an artist and of a genre (KAN-111) share: their albums
// as tiles, and what can be done with all their tracks.
import { useState } from "react";
import { albumLine, NO_ALBUM, type Album } from "../lib/albums";
import { formatNumber } from "../lib/libraries";
import type { Track } from "../lib/tracks";
import { useCoverEditing } from "../lib/useCoverEditor";
import { useAnalysing } from "../lib/useLoudness";
import { useSending } from "../lib/useSend";
import { useTagEditing } from "../lib/useTagEditor";
import { Cover } from "./AlbumGrid";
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
      {more > 0 && step !== undefined && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            setShown(shown + step);
          }}
        >
          {more > step
            ? `Afficher ${formatNumber(step)} albums de plus (${formatNumber(more)} restants)`
            : more > 1
              ? `Afficher les ${formatNumber(more)} derniers albums`
              : "Afficher le dernier album"}
        </button>
      )}
    </>
  );
}

/** Play, add to a playlist, send, analyse, lighten the covers, write the ratings. */
export function GroupActions({ tracks, title }: { tracks: Track[]; title: string }) {
  const sending = useSending();
  const analysing = useAnalysing();
  const tagging = useTagEditing();
  const covers = useCoverEditing();
  return (
    <div className="settings-row">
      <PlayAll ids={tracks.map((t) => t.id)} />
      <AddToPlaylist tracks={tracks.map((t) => t.id)} />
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
