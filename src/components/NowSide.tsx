// The médiathèque's right column (KAN-66): the track playing, large, the
// list it is played from (KAN-96) and what comes next. Hidden by its « × »
// or the player's button.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAudio, type Playable } from "../lib/audio";
import { useCover } from "../lib/covers";
import { GoToLink } from "./GoToLink";
import { Icon } from "./Icon";
import { PlayingFrom } from "./PlayingFrom";

/** The tracks shown after the one playing. */
const NEXT = 3;

const titleOf = (track: Playable) => track.title || "Morceau introuvable";

/** Shown while a track plays, unless hidden (`open`). */
export function NowSide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state } = useAudio();
  const current = state?.current ?? null;
  const origin = state?.origin ?? null;
  const at = state?.at ?? null;
  const version = state?.queueVersion ?? 0;
  // Repeated, the queue's start follows its end.
  const repeat = state?.repeat ?? "off";
  const asked = `${String(at)}|${String(version)}|${repeat}`;
  const [next, setNext] = useState<{ asked: string; tracks: Playable[] } | null>(null);

  useEffect(() => {
    if (at === null) return;
    // In the order they play, shuffled too: not the queue's (KAN-71).
    invoke<Playable[]>("audio_coming", { count: NEXT }).then(
      (tracks) => {
        setNext({ asked, tracks });
      },
      () => {
        // No queue to show: the column says nothing of it.
      },
    );
  }, [at, asked]);
  const coming = next?.asked === asked ? next.tracks : [];
  if (!open || !current) return null;

  return (
    <aside
      className="now-column"
      aria-label="En cours"
      // Files dropped on it play at once (KAN-74, DropZone).
      data-drop="play"
    >
      <div className="now-column-head">
        <h2>En cours</h2>
        <button
          type="button"
          className="round-btn"
          aria-label="Masquer la colonne En cours"
          title="Masquer"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <BigCover track={current} />
      <div className="now-column-titles">
        {/* Each opens its album's or its artist's page (KAN-93). */}
        <p className="now-column-title">
          <GoToLink track={current} kind="album" text={titleOf(current)} />
        </p>
        {current.artist && (
          <p className="now-column-artist">
            <GoToLink track={current} kind="artist" text={current.artist} />
          </p>
        )}
        {current.album && (
          <p className="hint">
            <GoToLink track={current} kind="album" text={current.album} />
          </p>
        )}
      </div>
      <PlayingFrom origin={origin} />
      {coming.length > 0 && (
        <section className="now-card" aria-label="Ensuite">
          <h3>Ensuite</h3>
          <ol className="now-next">
            {coming.map((t, i) => (
              <li key={`${String(i)}-${String(t.id)}`} className={t.skip ? "dim" : undefined}>
                <span className="now-next-title">{titleOf(t)}</span>
                {t.artist && <span className="now-next-artist">{t.artist}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </aside>
  );
}

/** The cover of the track playing, as large as the column. */
function BigCover({ track }: { track: Playable }) {
  const url = useCover(track.id, 0, "large");
  return (
    // What a palette draws around it: Papier's tape, Momiji's record.
    <div className="now-column-frame">
      {url ? (
        <img className="now-column-cover" src={url} alt="" />
      ) : (
        <span className="now-column-cover now-cover-none" aria-hidden="true">
          <Icon name="music" size={64} />
        </span>
      )}
    </div>
  );
}
