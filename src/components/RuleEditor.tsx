import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, SyntheticEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { messageOf, type LibraryView } from "../lib/libraries";
import { MAX_RATING, ratingText } from "../lib/marks";
import { namesOf } from "../lib/names";
import { MAX_NAME_CHARS } from "../lib/playlists";
import {
  decades,
  EMPTY_FORM,
  FORM_UNITS,
  formOf,
  MAX_FOLDERS,
  newSeed,
  ORDERS,
  previewText,
  ruleOf,
  type FolderRow,
  type FormUnit,
  type Order,
  type PlaysChoice,
  type Rule,
  type RuleForm,
  type RulePreview,
} from "../lib/rules";
import type { RuleDraft } from "../lib/ruleDraft";
import type { Track } from "../lib/tracks";
import { Icon } from "./Icon";

/** The preview waits this long after the last change. */
const PREVIEW_MS = 250;

interface Props {
  /** The rule changed; null for a new playlist by rule, whose name is asked too. */
  rule: Rule | null;
  /** What a new one starts from: the filters of the music (KAN-188). */
  draft?: RuleDraft;
  libraries: LibraryView[];
  /** The tracks, for the formats, genres and decades offered; null while read. */
  tracks: Track[] | null;
  taken: (name: string) => boolean;
  /** Refused: rejects with why (the Rust side's error). */
  onSubmit: (name: string, rule: Rule) => Promise<void>;
  onCancel: () => void;
}

/** What the tracks offer: their formats, genres and decades. */
function offered(tracks: Track[]) {
  const formats = new Set<string>();
  const genres = new Set<string>();
  for (const t of tracks) {
    formats.add(t.format);
    for (const g of namesOf(t.genre)) genres.add(g);
  }
  return {
    formats: [...formats].sort(),
    genres: [...genres].sort((a, b) => a.localeCompare(b, "fr")),
    decades: decades(tracks.map((t) => t.year)),
  };
}

/**
 * A playlist's rule (KAN-57): the conditions a track meets, all of them,
 * its order and its limit; what it would hold now is said as it changes,
 * worked out by the Rust side (`playlist_rule_preview`).
 */
export function RuleEditor({ rule, draft, libraries, tracks, taken, onSubmit, onCancel }: Props) {
  const [form, setForm] = useState<RuleForm>(() => {
    const from = rule ?? draft?.rule;
    return from ? formOf(from) : EMPTY_FORM;
  });
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ key: string; text: string } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const offers = useMemo(() => offered(tracks ?? []), [tracks]);
  const made = ruleOf(form);
  const key = "rule" in made ? JSON.stringify(made.rule) : null;

  useEffect(() => {
    first.current?.focus();
  }, []);

  // What the rule holds now, once the form rests.
  useEffect(() => {
    if (key === null) return;
    const timer = window.setTimeout(() => {
      invoke<RulePreview>("playlist_rule_preview", { rule: JSON.parse(key) as Rule }).then(
        (p) => {
          setPreview({ key, text: previewText(p) });
        },
        (e: unknown) => {
          setPreview({ key, text: messageOf(e) });
        },
      );
    }, PREVIEW_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [key]);

  function change(next: Partial<RuleForm>) {
    setForm((current) => ({ ...current, ...next }));
    setError(null);
  }

  /** The folder at `index` changed, or taken away (the last one: blank again). */
  function changeFolder(index: number, next: Partial<FolderRow> | null) {
    const rows = next
      ? form.folders.map((row, i) => (i === index ? { ...row, ...next } : row))
      : form.folders.filter((_, i) => i !== index);
    change({ folders: rows.length > 0 ? rows : EMPTY_FORM.folders });
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!("rule" in made)) return;
    const given = name.trim();
    if (rule === null && given === "") {
      setError("Il faut un nom.");
      return;
    }
    if (rule === null && taken(given)) {
      setError(`Le nom « ${given} » est déjà pris : choisis-en un autre.`);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(given, made.rule);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  }

  const said =
    "problem" in made
      ? made.problem
      : preview?.key === key
        ? preview.text
        : "Calcul de ce que la règle prend…";
  const shownFormats = [...new Set([...offers.formats, ...form.formats])];
  const decade = form.yearTo === String(Number(form.yearFrom) + 9) ? form.yearFrom : "";

  return (
    // Escape, from any of its fields, caught as it bubbles up: the form
    // itself takes no focus and no click. The player's shortcuts leave the
    // keys typed in a field alone (keys.ts, `focusOf`).
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- see above
    <form
      className="card rule-editor"
      aria-label={rule ? "Modifier la règle" : "Nouvelle liste par règle"}
      onSubmit={(event) => void submit(event)}
      onKeyDown={onKeyDown}
    >
      <h2>{rule ? "Modifier la règle" : "Nouvelle liste par règle"}</h2>
      {rule === null && (
        <label className="rule-name">
          <span>Nom de la liste</span>
          <input
            ref={first}
            value={name}
            maxLength={MAX_NAME_CHARS}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
        </label>
      )}
      {draft && draft.left.length > 0 && (
        <p className="hint">
          {`Une règle ne sait pas dire : ${draft.left.join(", ")}. La liste prendra donc plus de morceaux.`}
        </p>
      )}
      <fieldset className="rule-conditions">
        <legend>Les morceaux qui ont tout cela (laisser vide : peu importe)</legend>
        <label>
          <span>Genre</span>
          <input
            ref={rule === null ? undefined : first}
            list="rule-genres"
            value={form.genre}
            onChange={(event) => {
              change({ genre: event.target.value });
            }}
          />
          <datalist id="rule-genres">
            {offers.genres.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
        <label>
          <span>Artiste (ou invité)</span>
          <input
            value={form.artist}
            onChange={(event) => {
              change({ artist: event.target.value });
            }}
          />
        </label>
        <div className="rule-range">
          <label>
            <span>Années de</span>
            <input
              inputMode="numeric"
              size={5}
              value={form.yearFrom}
              onChange={(event) => {
                change({ yearFrom: event.target.value });
              }}
            />
          </label>
          <label>
            <span>à</span>
            <input
              aria-label="Jusqu'à l'année"
              inputMode="numeric"
              size={5}
              value={form.yearTo}
              onChange={(event) => {
                change({ yearTo: event.target.value });
              }}
            />
          </label>
          <label>
            <span>ou la décennie</span>
            <select
              value={decade}
              onChange={(event) => {
                const from = event.target.value;
                change({ yearFrom: from, yearTo: from && String(Number(from) + 9) });
              }}
            >
              <option value="">—</option>
              {offers.decades.map((d) => (
                <option key={d} value={String(d)}>
                  Années {d}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="rule-range">
          <label>
            <span>Durée de</span>
            <input
              placeholder="2:00"
              size={6}
              value={form.minLength}
              onChange={(event) => {
                change({ minLength: event.target.value });
              }}
            />
          </label>
          <label>
            <span>à</span>
            <input
              aria-label="Durée jusqu'à"
              placeholder="6:00"
              size={6}
              value={form.maxLength}
              onChange={(event) => {
                change({ maxLength: event.target.value });
              }}
            />
          </label>
        </div>
        {shownFormats.length > 0 && (
          <fieldset className="rule-formats">
            <legend>Formats (un de ceux cochés)</legend>
            {shownFormats.map((f) => (
              <label key={f}>
                <input
                  type="checkbox"
                  checked={form.formats.includes(f)}
                  onChange={(event) => {
                    change({
                      formats: event.target.checked
                        ? [...form.formats, f]
                        : form.formats.filter((x) => x !== f),
                    });
                  }}
                />
                {f}
              </label>
            ))}
          </fieldset>
        )}
        <label>
          <span>Qualité</span>
          <select
            value={form.lossless}
            onChange={(event) => {
              change({ lossless: event.target.value as RuleForm["lossless"] });
            }}
          >
            <option value="">Peu importe</option>
            <option value="yes">Sans perte</option>
            <option value="no">Avec perte</option>
          </select>
        </label>
        <label>
          <span>Bibliothèque</span>
          <select
            value={form.library}
            onChange={(event) => {
              change({ library: event.target.value });
            }}
          >
            <option value="">Toutes</option>
            {libraries.map((l) => (
              <option key={l.id} value={String(l.id)}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Note</span>
          <select
            value={form.minRating}
            onChange={(event) => {
              change({ minRating: Number(event.target.value) });
            }}
          >
            <option value={0}>Peu importe</option>
            {Array.from({ length: MAX_RATING }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {ratingText(n)} ou plus
              </option>
            ))}
          </select>
        </label>
        <div className="rule-range">
          <label>
            <span>Écoutes</span>
            <select
              value={form.plays}
              onChange={(event) => {
                change({ plays: event.target.value as PlaysChoice });
              }}
            >
              <option value="">Peu importe</option>
              <option value="never">Jamais écoutés</option>
              <option value="atLeast">Au moins…</option>
              <option value="atMost">Au plus…</option>
            </select>
          </label>
          {(form.plays === "atLeast" || form.plays === "atMost") && (
            <label>
              <span>fois</span>
              <input
                inputMode="numeric"
                size={5}
                value={form.playsCount}
                onChange={(event) => {
                  change({ playsCount: event.target.value });
                }}
              />
            </label>
          )}
        </div>
        <label>
          <span>Ajoutés depuis (jours)</span>
          <input
            inputMode="numeric"
            size={5}
            value={form.addedDays}
            onChange={(event) => {
              change({ addedDays: event.target.value });
            }}
          />
        </label>
      </fieldset>
      <fieldset className="rule-folders">
        <legend>Dossiers (un de ceux-ci, sous-dossiers compris)</legend>
        {form.folders.map((row, index) => {
          const place = form.folders.length > 1 ? ` ${String(index + 1)}` : "";
          return (
            // The rows have no name of their own: their place tells them apart.
            <div key={index} className="rule-folder">
              <label>
                <span>Dossier{place}, depuis la racine de sa bibliothèque</span>
                <input
                  placeholder="Rock\Années 80"
                  value={row.folder}
                  onChange={(event) => {
                    changeFolder(index, { folder: event.target.value });
                  }}
                />
              </label>
              <label>
                <span>Sa bibliothèque</span>
                <select
                  aria-label={`Bibliothèque du dossier${place}`}
                  value={row.library}
                  onChange={(event) => {
                    changeFolder(index, { library: event.target.value });
                  }}
                >
                  <option value="">N'importe laquelle</option>
                  {libraries.map((l) => (
                    <option key={l.id} value={String(l.id)}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              {(form.folders.length > 1 || row.folder !== "" || row.library !== "") && (
                <button
                  type="button"
                  className="btn icon"
                  aria-label={`Retirer le dossier${place}`}
                  title="Retirer ce dossier"
                  onClick={() => {
                    changeFolder(index, null);
                  }}
                >
                  <Icon name="close" size={16} />
                </button>
              )}
            </div>
          );
        })}
        {form.folders.length < MAX_FOLDERS && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              change({ folders: [...form.folders, ...EMPTY_FORM.folders] });
            }}
          >
            Ajouter un dossier
          </button>
        )}
      </fieldset>
      <fieldset className="rule-order">
        <legend>Ordre et limite</legend>
        <label>
          <span>Ordre</span>
          <select
            value={form.order}
            onChange={(event) => {
              const order = event.target.value as Order;
              change({ order, seed: order === "random" && !form.seed ? newSeed() : form.seed });
            }}
          >
            {ORDERS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="rule-range">
          <label>
            <input
              type="checkbox"
              checked={form.limited}
              onChange={(event) => {
                change({ limited: event.target.checked });
              }}
            />
            Au plus
          </label>
          <input
            aria-label="Limite"
            inputMode="numeric"
            size={6}
            disabled={!form.limited}
            value={form.limitValue}
            onChange={(event) => {
              change({ limitValue: event.target.value });
            }}
          />
          <select
            aria-label="Unité de la limite"
            disabled={!form.limited}
            value={form.limitUnit}
            onChange={(event) => {
              change({ limitUnit: event.target.value as FormUnit });
            }}
          >
            {FORM_UNITS.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </div>
      </fieldset>
      <p className={`status ${"problem" in made ? "status-error" : "status-info"}`} role="status">
        {said}
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      <div className="settings-row">
        <button type="button" className="btn" onClick={onCancel}>
          Annuler
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || "problem" in made}>
          {rule ? "Enregistrer la règle" : "Créer la liste"}
        </button>
      </div>
    </form>
  );
}
