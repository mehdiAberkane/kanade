// The lyrics written in the panel (KAN-64): typed or pasted, then saved in
// the `.lrc` beside the track or in its tags. The track stays the one the
// editor opened on, whatever plays meanwhile, and what is typed is kept
// when the panel is closed. A `.lrc` changed since it was read is never
// replaced unseen: the editor shows what it holds now.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "../lib/libraries";
import { SOURCE_LABELS, type TrackLyrics } from "../lib/lyrics";
import {
  canWriteTo,
  lyricsRefusalText,
  savable,
  savingText,
  theirText,
  typedSomething,
  type LyricsDraft,
  type LyricsPlace,
  type LyricsSaved,
} from "../lib/lyricsEdit";

const PLACES: LyricsPlace[] = ["lrc", "tags"];

interface Props {
  draft: LyricsDraft;
  onChange: (draft: LyricsDraft) => void;
  /** Saved, or nothing to save after all: the editor closes. */
  onSaved: (draft: LyricsDraft, saved: LyricsSaved) => void;
  /** Left without saving. */
  onLeave: () => void;
}

export function LyricsEditor({ draft, onChange, onSaved, onLeave }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Asking before what was typed is lost. */
  const [asking, setAsking] = useState(false);
  const { track, lyrics, text, to, refused } = draft;
  const theirs = theirText(draft);
  const typed = typedSomething(draft);

  useEffect(() => {
    area.current?.focus();
  }, []);
  // The safe answer has the focus, as in a dialog of Windows.
  useEffect(() => {
    if (asking) safe.current?.focus();
  }, [asking]);

  const stay = useCallback(() => {
    setAsking(false);
    area.current?.focus();
  }, []);
  const leave = useCallback(() => {
    if (typed) setAsking(true);
    else onLeave();
  }, [typed, onLeave]);

  useEffect(() => {
    // Escape leaves the editor, not the panel, and asks first.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !form.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      if (asking) stay();
      else leave();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [asking, leave, stay]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const seen = to === "lrc" ? lyrics.lrcVersion : null;
      const saved = await invoke<LyricsSaved>("lyrics_save", { id: track.id, to, text, seen });
      if (saved.state !== "refused") {
        onSaved(draft, saved);
        return;
      }
      const { why } = saved;
      const changed = why.kind === "lrc_changed" || why.kind === "has_lrc";
      // Read again: saving once more replaces what is shown then.
      const now = changed
        ? await invoke<TrackLyrics>("track_lyrics", { id: track.id })
        : draft.lyrics;
      onChange({ ...draft, lyrics: now, refused: why });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      ref={form}
      className="lyrics-editor"
      aria-label={`Paroles de « ${track.title} »`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="lyrics-text" className="hint">
        Écris ou colle les paroles. Un temps devant une ligne, comme [01:23.45], lui fait suivre la
        musique.
      </label>
      <textarea
        id="lyrics-text"
        ref={area}
        value={text}
        rows={14}
        spellCheck={false}
        readOnly={saving}
        onChange={(event) => {
          onChange({ ...draft, text: event.target.value });
        }}
      />
      <fieldset className="lyrics-places" disabled={saving}>
        <legend>Enregistrer dans</legend>
        {PLACES.map((place) => (
          <label key={place}>
            <input
              type="radio"
              name="lyrics-place"
              checked={to === place}
              disabled={!canWriteTo(lyrics[place])}
              onChange={() => {
                setError(null);
                onChange({ ...draft, to: place, refused: null });
              }}
            />{" "}
            {SOURCE_LABELS[place]}
          </label>
        ))}
      </fieldset>
      <p className="hint">{savingText(draft)}</p>
      {(error !== null || refused) && (
        <p className="status status-error" role="alert">
          {error ?? (refused && `Pas enregistré : ${lyricsRefusalText(refused)}.`)}
        </p>
      )}
      {theirs !== null && (
        <details className="lyrics-theirs">
          <summary>Voir ce que contient ce fichier maintenant</summary>
          <pre>{theirs}</pre>
        </details>
      )}
      {asking ? (
        <div className="lyrics-asking" role="alertdialog" aria-label="Abandonner les paroles ?">
          <span>Abandonner ce que tu as écrit ?</span>
          <button type="button" ref={safe} className="btn" onClick={stay}>
            Continuer
          </button>
          <button type="button" className="btn btn-danger" onClick={onLeave}>
            Abandonner
          </button>
        </div>
      ) : (
        <div className="lyrics-actions">
          <button type="submit" className="btn btn-primary" disabled={saving || !savable(draft)}>
            {saving ? "Enregistrement…" : theirs === null ? "Enregistrer" : "Remplacer quand même"}
          </button>
          <button type="button" className="btn" disabled={saving} onClick={leave}>
            Annuler
          </button>
        </div>
      )}
    </form>
  );
}
