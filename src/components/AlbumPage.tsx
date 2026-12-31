import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { albumLine, missingTracks, NO_ALBUM, VARIOUS_ARTISTS, type Album } from "../lib/albums";
import type { PlayOrigin } from "../lib/audio";
import { goToRow, useFollows } from "../lib/follow";
import { errorText, formatNumber } from "../lib/libraries";
import { namesOf, tidyNames } from "../lib/names";
import { OriginContext } from "../lib/player";
import { usePlaying } from "../lib/playing";
import { useGoTo } from "../lib/reveal";
import { formatSize, formatTotalDuration, type Context } from "../lib/tracks";
import { useCoverEditing } from "../lib/useCoverEditor";
import { useAnalysing } from "../lib/useLoudness";
import { useSending } from "../lib/useSend";
import { useTagEditing } from "../lib/useTagEditor";
import { Cover } from "./AlbumGrid";
import { AlbumTracks } from "./AlbumTracks";
import { MixButton } from "./MixButton";
import { PlayAll } from "./PlayAll";
import { AddToPlaylist } from "./PlaylistChooser";
import { QueueButtons } from "./QueueButtons";
import { SendToPhoneButton } from "./SendToPhone";

/**
 * Tracks drawn at first, then as many more on demand (KAN-86): « Sans
 * album » of an unknown artist may hold tens of thousands of them.
 */
const PAGE = 500;

/** Tracks drawn at most to go to the one playing (KAN-163): beyond, it stays undrawn. */
const FOLLOWED = 5_000;

interface Props {
  album: Album;
  /** Libraries offline: their tracks are greyed. */
  offline: Set<number>;
  context: Context;
  onBack: () => void;
  /** Where « ‹ » goes back to: the albums, or the artist it was opened from. */
  backLabel?: string;
}

/**
 * One album: its cover, what it is made of, its tracks disc by disc, and
 * the numbers missing among them. « ‹ Albums » or Escape goes back.
 */
export function AlbumPage({ album, offline, context, onBack, backLabel = "Albums" }: Props) {
  const back = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const goTo = useGoTo();
  const covers = useCoverEditing();
  const sending = useSending();
  const analysing = useAnalysing();
  const tagging = useTagEditing();
  const missing = useMemo(() => missingTracks(album), [album]);
  const discs = useMemo(() => new Set(album.tracks.map((t) => t.disc)).size, [album]);
  // As many shown for another album as at first; kept when the list is read again.
  const [drawn, setDrawn] = useState({ key: album.key, limit: PAGE });
  const playing = usePlaying();
  const follows = useFollows();
  const at = follows ? album.tracks.findIndex((t) => t.track.id === playing.id) : -1;
  // As far as the track playing, when the page goes to it (KAN-163).
  const reached = at < FOLLOWED ? Math.ceil((at + 1) / PAGE) * PAGE : 0;
  const limit = Math.max(reached, drawn.key === album.key ? drawn.limit : PAGE);
  const more = Math.min(PAGE, album.tracks.length - limit);
  const title = album.title || NO_ALBUM;
  // What is played from here comes from the album (KAN-96).
  const origin = useMemo<PlayOrigin>(
    () => ({ kind: "album", title, artist: album.artist }),
    [title, album.artist],
  );
  // Each track's artist, unless the album's says it all.
  const showArtists =
    album.artist === VARIOUS_ARTISTS ||
    album.tracks.some((t) => tidyNames(t.track.artist ?? album.artist) !== album.artist);

  useEffect(() => {
    back.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onBack();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [onBack]);

  // The page goes to each new track of the album, as the lists do (KAN-163).
  // After the focus above, which brings the top of the page.
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = follows ? page.current?.querySelector<HTMLElement>(".current-track") : null;
    if (row) goToRow(row);
  }, [follows, playing.id, album.key]);

  async function reveal() {
    setStatus(null);
    try {
      await invoke("track_reveal", { id: album.tracks[0].track.id });
    } catch (e) {
      setStatus(errorText(e));
    }
  }

  const facts = [
    formatTotalDuration(album.durationMs),
    formatSize(album.size),
    [album.format, album.bitrateKbps === null ? null : `${album.bitrateKbps} kb/s`]
      .filter(Boolean)
      .join(" · "),
  ].filter(Boolean);

  return (
    <OriginContext.Provider value={origin}>
      <article ref={page} className="album-page" aria-labelledby="album-heading">
        <button ref={back} type="button" className="btn album-back" onClick={onBack}>
          ‹ {backLabel}
        </button>
        <header className="album-header">
          <Cover album={album} size={220} large />
          <div>
            <p className="page-kind">Album</p>
            <h2 id="album-heading">{title}</h2>
            {/* Each of its artists opens their page. */}
            <p className="album-page-artist">
              {namesOf(album.artist).map((name, i) => (
                <Fragment key={name}>
                  {i > 0 && "; "}
                  <button
                    type="button"
                    className="go-link"
                    title="Aller à l'artiste"
                    onClick={() => {
                      goTo.open("artist", album.tracks[0].track.id, name);
                    }}
                  >
                    {name}
                  </button>
                </Fragment>
              ))}
            </p>
            <p>{albumLine(album)}</p>
            <p className="hint">{facts.join(" · ")}</p>
            {album.yearsVary && (
              <p className="hint">L'année n'est pas la même sur toutes les pistes.</p>
            )}
            <p className="hint album-folders">
              {album.folders.length > 1 ? "Dossiers" : "Dossier"} : {album.folders.join(" ; ")}
            </p>
            <div className="settings-row">
              <PlayAll ids={album.tracks.map((t) => t.track.id)} />
              <QueueButtons ids={album.tracks.map((t) => t.track.id)} />
              <MixButton ids={album.tracks.map((t) => t.track.id)} name={title} />
              <AddToPlaylist tracks={album.tracks.map((t) => t.track.id)} />
              {covers && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    covers.open(
                      album.tracks.map((t) => t.track),
                      title,
                    );
                  }}
                >
                  Pochette…
                </button>
              )}
              {sending && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    sending.open({
                      tracks: album.tracks.map((t) => t.track),
                      playlists: [],
                      title,
                    });
                  }}
                >
                  Envoyer vers un dossier…
                </button>
              )}
              <SendToPhoneButton
                target={() => ({ tracks: album.tracks.map((t) => t.track), title })}
              />
              {analysing && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    analysing.open({ tracks: album.tracks.map((t) => t.track), title });
                  }}
                >
                  Analyser le volume…
                </button>
              )}
              {tagging && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    // In the album's order: its tools number them so (KAN-53).
                    tagging.edit(album.tracks.map((t) => t.track));
                  }}
                >
                  Modifier les tags…
                </button>
              )}
              {tagging && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    tagging.lookup(album.tracks.map((t) => t.track));
                  }}
                >
                  Chercher les tags en ligne…
                </button>
              )}
              {tagging && album.tracks.some((t) => t.track.rating > 0) && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    tagging.rate(album.tracks.map((t) => t.track));
                  }}
                >
                  Écrire les notes dans les fichiers…
                </button>
              )}
              <button type="button" className="btn" onClick={() => void reveal()}>
                Afficher dans l'Explorateur
              </button>
              {status && (
                <span className="status status-error" role="alert">
                  {status}
                </span>
              )}
            </div>
          </div>
        </header>
        <AlbumTracks
          label={`Pistes de « ${title} »`}
          tracks={album.tracks}
          limit={limit}
          missing={missing}
          discs={discs > 1}
          artists={showArtists}
          offline={offline}
          context={context}
        />
        {more > 0 && (
          <button
            type="button"
            className="btn album-more"
            onClick={() => {
              setDrawn({ key: album.key, limit: limit + PAGE });
            }}
          >
            Afficher {formatNumber(more)} de plus ({formatNumber(album.tracks.length - limit)}{" "}
            restants)
          </button>
        )}
      </article>
    </OriginContext.Provider>
  );
}
