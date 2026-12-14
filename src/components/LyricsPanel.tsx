import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useAudio, usePosition, type Control, type PlayerState } from "../lib/audio";
import { errorText, LIBRARY_EVENTS } from "../lib/libraries";
import {
  currentLine,
  encodingText,
  firstSource,
  issueText,
  parseLrc,
  SOURCE_LABELS,
  textOf,
  type LyricLine,
  type LyricsSource,
  type TimedLine,
  type TrackLyrics,
} from "../lib/lyrics";
import {
  editable,
  newDraft,
  savedText,
  type DraftStore,
  type LyricsDraft,
  type LyricsSaved,
} from "../lib/lyricsEdit";
import { refusalText, type TagReport } from "../lib/tags";
import { useTauriEvents } from "../lib/useLibraries";
import type { LyricsTarget, LyricsTrack } from "../lib/useLyrics";
import { LyricsEditor } from "./LyricsEditor";

/** Once the user scrolls the lyrics, they stay where they were put this long. */
const LEFT_ALONE_MS = 4000;
const SOURCES: LyricsSource[] = ["lrc", "tags"];

/** What the panel says once lyrics were written, or their writing undone. */
interface Status {
  id: number;
  text: string;
  error?: boolean;
  /** The change of tags to undo. */
  change?: number | null;
}

interface Props {
  target: LyricsTarget;
  /** The lyrics being written (KAN-64): the panel shows their editor. */
  draft: DraftStore;
  /** Shows the track playing instead, and follows it. */
  onFollow: () => void;
  onClose: () => void;
}

/**
 * The lyrics of the track playing, or of a track chosen in the list
 * (KAN-37): the `.lrc` beside it first, else its tags'. Synced lyrics of
 * the track playing follow it, and a click on a line goes there. They are
 * written here too (KAN-64): while they are, the panel is their editor.
 */
export function LyricsPanel({ target, draft, onFollow, onClose }: Props) {
  const { state, control } = useAudio();
  const current = state?.current ?? null;
  const track: LyricsTrack | null = target.follow
    ? current && { id: current.id, title: current.title, artist: current.artist }
    : target.track;
  const id = track?.id ?? null;
  const [found, setFound] = useState<{ id: number; lyrics: TrackLyrics } | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  /** The place the user chose to read, when both have lyrics. */
  const [chosen, setChosen] = useState<{ id: number; source: LyricsSource } | null>(null);
  /** Read again when the libraries change: a `.lrc` put beside the track. */
  const [version, setVersion] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const writing = useSyncExternalStore(draft.subscribe, draft.get);
  const editing = writing !== null;
  const [status, setStatus] = useState<Status | null>(null);
  const [undoing, setUndoing] = useState(false);

  useTauriEvents(
    useCallback(() => {
      const again = () => {
        setVersion((v) => v + 1);
      };
      return [listen(LIBRARY_EVENTS.updated, again), listen(LIBRARY_EVENTS.changed, again)];
    }, []),
  );

  useEffect(() => {
    if (id === null) return;
    let live = true;
    invoke<TrackLyrics>("track_lyrics", { id }).then(
      (lyrics) => {
        if (live) setFound({ id, lyrics });
      },
      (e: unknown) => {
        if (live) setError({ id, text: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [id, version]);

  useEffect(() => {
    // The editor takes the focus and Escape.
    if (editing) return;
    panel.current?.focus();
    // Escape closes it when the focus is in it; the page under it does not
    // go back too.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !panel.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, editing]);

  function saved(done: LyricsDraft, result: LyricsSaved) {
    const { id: written } = done.track;
    draft.set(null);
    if (done.text.trim() !== "") setChosen({ id: written, source: done.to });
    setStatus({
      id: written,
      text: savedText(done.to, done.text, result),
      change: result.state === "saved" ? result.change : null,
    });
  }

  async function undo(of: number, change: number) {
    setUndoing(true);
    try {
      const report = await invoke<TagReport>("tags_undo", { change });
      setStatus(
        report.refused.length > 0
          ? { id: of, text: `Pas annulé : ${refusalText(report.refused[0], true)}.`, error: true }
          : { id: of, text: "Annulé : les tags sont comme avant." },
      );
    } catch (e) {
      setStatus({ id: of, text: errorText(e), error: true });
    } finally {
      setUndoing(false);
    }
  }

  const lyrics = found !== null && found.id === id ? found.lyrics : null;
  // The place chosen, while it has lyrics: those of the tags may be undone.
  const picked = lyrics && chosen?.id === id && textOf(lyrics, chosen.source) !== null;
  const source = picked ? chosen.source : lyrics && firstSource(lyrics);
  const text = lyrics && source ? textOf(lyrics, source) : null;
  const parsed = useMemo(() => (text === null ? null : parseLrc(text)), [text]);
  const both = lyrics !== null && SOURCES.every((s) => textOf(lyrics, s) !== null);
  const notes = lyrics
    ? [
        issueText(lyrics.lrc, "lrc"),
        issueText(lyrics.tags, "tags"),
        source === "lrc" ? encodingText(lyrics.lrc) : null,
      ].filter((note) => note !== null)
    : [];
  const playingIt = id !== null && current?.id === id;

  if (writing) {
    return (
      <div className="lyrics-panel" role="dialog" aria-label="Paroles">
        <div className="queue-head">
          <h2>{writing.start === "" ? "Ajouter des paroles" : "Modifier les paroles"}</h2>
        </div>
        <TrackNames track={writing.track} />
        <LyricsEditor
          key={writing.track.id}
          draft={writing}
          onChange={draft.set}
          onSaved={saved}
          onLeave={() => {
            draft.set(null);
          }}
        />
      </div>
    );
  }
  return (
    <div ref={panel} className="lyrics-panel" role="dialog" aria-label="Paroles" tabIndex={-1}>
      <div className="queue-head">
        <h2>Paroles</h2>
        {!target.follow && current && !playingIt && (
          <button type="button" className="btn" onClick={onFollow}>
            Morceau en cours
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>
          Fermer
        </button>
      </div>
      {track ? <TrackNames track={track} /> : <p className="hint">Rien en cours de lecture.</p>}
      {both && id !== null && (
        <div className="lyrics-sources" role="radiogroup" aria-label="Paroles à lire">
          {SOURCES.map((s) => (
            <label key={s}>
              <input
                type="radio"
                name="lyrics-source"
                checked={source === s}
                onChange={() => {
                  setChosen({ id, source: s });
                }}
              />{" "}
              {SOURCE_LABELS[s]}
            </label>
          ))}
        </div>
      )}
      {status !== null && status.id === id && (
        <p
          className={`status ${status.error ? "status-error" : "status-info"}`}
          role={status.error ? "alert" : "status"}
        >
          {status.text}
          {typeof status.change === "number" && (
            <button
              type="button"
              className="btn"
              disabled={undoing}
              onClick={() => void undo(status.id, status.change as number)}
            >
              Annuler
            </button>
          )}
        </p>
      )}
      {track && lyrics && editable(track, lyrics) && (
        <div className="lyrics-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setStatus(null);
              draft.set(newDraft(track, lyrics, source));
            }}
          >
            {source ? "Modifier…" : "Ajouter des paroles…"}
          </button>
        </div>
      )}
      {error !== null && error.id === id && (
        <p className="status status-error" role="alert">
          {error.text}
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className="hint">
          {note}
        </p>
      ))}
      {lyrics && !parsed && (
        <p className="hint">
          Pas de paroles pour ce morceau. Kanade lit le fichier .lrc du même nom posé à côté du
          morceau, sinon les paroles de ses tags.
        </p>
      )}
      {parsed &&
        (playingIt && parsed.synced && state ? (
          <SyncedLines lines={parsed.lines} state={state} control={control} />
        ) : (
          <>
            {parsed.synced && (
              <p className="hint">
                Paroles synchronisées : elles suivent ce morceau quand il joue.
              </p>
            )}
            <Lines lines={parsed.lines} />
          </>
        ))}
    </div>
  );
}

/** The track whose lyrics these are. */
function TrackNames({ track }: { track: LyricsTrack }) {
  return (
    <p className="lyrics-track">
      <span className="lyrics-title">{track.title}</span>
      {track.artist && <span className="lyrics-artist">{track.artist}</span>}
    </p>
  );
}

/** Lyrics read as text: a line under the other, a blank between verses. */
function Lines({ lines }: { lines: LyricLine[] }) {
  return (
    <ol className="lyrics-lines">
      {lines.map((line, i) => (
        // Lines repeat (a chorus): their place is their key.
        // A blank between verses; a timed one is a pause in the song.
        <li key={i} className={line.text === "" && line.timeMs === null ? "lyrics-gap" : undefined}>
          {line.text || (line.timeMs === null ? "" : "♪")}
        </li>
      ))}
    </ol>
  );
}

/**
 * The lyrics of the track playing, the line sung marked and kept in view;
 * a click on a line goes there. Only this part hears the position.
 */
function SyncedLines({
  lines,
  state,
  control,
}: {
  lines: TimedLine[];
  state: PlayerState;
  control: (c: Control) => void;
}) {
  const at = currentLine({ synced: true, lines }, usePosition(state));
  const list = useRef<HTMLOListElement>(null);
  /** When the user last scrolled the lyrics themselves. */
  const touched = useRef(0);
  const leave = () => {
    touched.current = Date.now();
  };

  useEffect(() => {
    if (at < 0 || Date.now() - touched.current < LEFT_ALONE_MS) return;
    list.current?.children.item(at)?.scrollIntoView({ block: "center" });
  }, [at]);

  return (
    <ol ref={list} className="lyrics-lines lyrics-synced" onWheel={leave} onTouchMove={leave}>
      {lines.map((line, i) => (
        <li key={i} aria-current={i === at ? "true" : undefined}>
          <button
            type="button"
            className="lyrics-line"
            onClick={() => {
              control({ action: "seek", ms: line.timeMs });
            }}
          >
            {line.text || "♪"}
          </button>
        </li>
      ))}
    </ol>
  );
}
