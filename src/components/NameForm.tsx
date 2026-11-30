import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, SyntheticEvent } from "react";
import { messageOf } from "../lib/libraries";
import { MAX_NAME_CHARS } from "../lib/playlists";

interface Props {
  label: string;
  initial?: string;
  /** Whether another already has the name: said before asking. */
  taken: (name: string) => boolean;
  /** Refused: rejects with why (an Error, or the Rust side's error). */
  onSubmit: (name: string) => Promise<void>;
  onCancel: () => void;
  submitLabel?: string;
}

/**
 * A name to give (a playlist's, a folder's), as a short form: Enter gives
 * it, Escape gives up. The keys typed stay in it: the menu or the page
 * around does not take them.
 */
export function NameForm({
  label,
  initial = "",
  taken,
  onSubmit,
  onCancel,
  submitLabel = "OK",
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const given = name.trim();
    if (given === "") {
      setError("Il faut un nom.");
      return;
    }
    if (taken(given)) {
      setError(`Le nom « ${given} » est déjà pris : choisis-en un autre.`);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(given);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  }

  return (
    <form className="name-form" onSubmit={(event) => void submit(event)}>
      <label>
        <span>{label}</span>
        <input
          ref={input}
          value={name}
          maxLength={MAX_NAME_CHARS}
          aria-invalid={error !== null}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className="name-form-buttons">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Annuler
        </button>
      </div>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
