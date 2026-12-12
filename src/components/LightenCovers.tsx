import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  COVER_EVENTS,
  lightens,
  previewLines,
  SHRINK_SIZES,
  type LightenOptions,
  type LightenPreview,
  type Strip,
} from "../lib/coverEdit";
import { count, errorText, formatNumber } from "../lib/libraries";
import type { TagProgress } from "../lib/tags";
import { useTauriEvents } from "../lib/useLibraries";

interface Props {
  ids: number[];
  title: string;
  options: LightenOptions;
  onOptions: (options: LightenOptions) => void;
  /** Writes it, with the options shown. */
  onApply: () => void;
  onBack: () => void;
  onClose: () => void;
}

/** The estimate: reading the files, then what it would do. */
type Estimate =
  | { kind: "reading"; progress: TagProgress | null }
  | { kind: "done"; preview: LightenPreview }
  | { kind: "error"; error: string };

/** Calm before an estimate is asked again, after a change of the options. */
const CALM_MS = 300;

const STRIPS: [Strip, string][] = [
  ["none", "Aucune"],
  ["others", "Toutes sauf la pochette (dos, livret, disque…)"],
  ["all", "Toutes, la pochette aussi"],
];

/**
 * « Alléger les pochettes » of the cover window (KAN-58): the pictures of
 * the tags bigger than a size chosen made smaller, the others taken out,
 * with an estimate read from the files (the Rust side, cover_lighten.rs)
 * before anything is written.
 */
export function LightenCovers(props: Props) {
  const { ids, options } = props;
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  /** The last estimate asked: an older answer is not shown. */
  const asked = useRef(0);
  const valid = lightens(options);

  useEffect(() => {
    const mine = ++asked.current;
    if (!valid) {
      setEstimate(null);
      return;
    }
    setEstimate({ kind: "reading", progress: null });
    const timer = setTimeout(() => {
      invoke<LightenPreview | null>("cover_lighten_preview", { ids, options }).then(
        (preview) => {
          // None: stopped by a newer estimate, which shows its own.
          if (preview && mine === asked.current) setEstimate({ kind: "done", preview });
        },
        (e: unknown) => {
          if (mine === asked.current) setEstimate({ kind: "error", error: errorText(e) });
        },
      );
    }, CALM_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [ids, options, valid]);

  // Closed or left: the estimate running stops.
  useEffect(
    () => () => {
      invoke("cover_lighten_stop").catch(() => {
        // Not stopped: it ends by itself, its answer unheard.
      });
    },
    [],
  );

  useTauriEvents(
    useCallback(
      () => [
        listen<TagProgress>(COVER_EVENTS.lightenProgress, (event) => {
          setEstimate((current) =>
            current?.kind === "reading" ? { kind: "reading", progress: event.payload } : current,
          );
        }),
      ],
      [],
    ),
  );

  const files = estimate?.kind === "done" ? estimate.preview.files : 0;
  return (
    <>
      <h2 id="cover-window-title">Alléger les pochettes · {props.title}</h2>
      <p className="hint">
        Les images des tags sont répétées dans chaque piste : réduire les plus grandes et retirer
        celles qui ne servent pas fait gagner de la place. Rien n'est écrit avant « Alléger ».
      </p>
      <fieldset className="lighten-options">
        <legend>Taille des images</legend>
        <div className="settings-row">
          <label>
            <input
              type="checkbox"
              data-first
              checked={options.shrink !== null}
              onChange={(event) => {
                props.onOptions({
                  ...options,
                  shrink: event.target.checked ? 1_200 : null,
                });
              }}
            />{" "}
            Réduire les images plus grandes que
          </label>
          <select
            aria-label="Plus grand côté"
            value={options.shrink ?? 1_200}
            disabled={options.shrink === null}
            onChange={(event) => {
              props.onOptions({ ...options, shrink: Number(event.target.value) });
            }}
          >
            {SHRINK_SIZES.map((size) => (
              <option key={size} value={size}>
                {formatNumber(size)} px
              </option>
            ))}
          </select>
        </div>
        <p className="hint">
          Une image de plus de 1 Mo est aussi réenregistrée en JPEG, même à sa taille.
        </p>
      </fieldset>
      <fieldset className="lighten-options">
        <legend>Images à retirer</legend>
        {STRIPS.map(([strip, label]) => (
          <label key={strip} className="settings-row">
            <input
              type="radio"
              name="lighten-strip"
              checked={options.strip === strip}
              onChange={() => {
                props.onOptions({ ...options, strip });
              }}
            />{" "}
            {label}
          </label>
        ))}
        {options.strip === "all" && (
          <p className="hint">Les fichiers n'auront plus de pochette dans leurs tags.</p>
        )}
      </fieldset>
      <div className="lighten-estimate" aria-live="polite">
        {!valid ? (
          <p className="hint">Choisis une taille, ou des images à retirer.</p>
        ) : estimate?.kind === "error" ? (
          <p className="status status-error" role="alert">
            {estimate.error}
          </p>
        ) : estimate?.kind === "done" ? (
          previewLines(estimate.preview, options).map((line) => <p key={line}>{line}</p>)
        ) : (
          <>
            <progress
              className="tag-progress"
              max={estimate?.kind === "reading" ? (estimate.progress?.total ?? 1) : 1}
              value={estimate?.kind === "reading" ? (estimate.progress?.done ?? 0) : 0}
              aria-label="Fichiers lus"
            />
            <p className="hint">
              {estimate?.kind === "reading" && estimate.progress
                ? `Lecture des fichiers : ${formatNumber(estimate.progress.done)} sur ${formatNumber(estimate.progress.total)}`
                : "Lecture des fichiers…"}
            </p>
          </>
        )}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={files === 0}
          onClick={props.onApply}
        >
          {files > 0 ? `Alléger ${count(files, "fichier", "fichiers")}` : "Alléger"}
        </button>
        <button type="button" className="btn" onClick={props.onBack}>
          Retour à la pochette
        </button>
        <button type="button" className="btn" onClick={props.onClose}>
          Fermer
        </button>
      </div>
    </>
  );
}
