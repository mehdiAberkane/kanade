import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { count, errorText, isLibraryError } from "../lib/libraries";
import { firstName } from "../lib/names";
import {
  changes,
  editionFacts,
  fieldText,
  firstFields,
  matchText,
  ONLINE_EXPLANATION,
  ONLINE_FIELDS,
  previewText,
  turnOnlineOn,
  type EditionSummary,
  type OnlineField,
  type PreviewRow,
} from "../lib/online";
import type { Track } from "../lib/tracks";
import { SettingsLinks } from "./SettingsLinks";

interface Props {
  tracks: Track[];
  /** Writes `fields` of the edition `release` into the files. */
  onWrite: (release: string, fields: OnlineField[]) => void;
  onClose: () => void;
}

type Phase =
  | { kind: "searching" }
  | { kind: "off" }
  | { kind: "failed"; error: string }
  | { kind: "found"; editions: EditionSummary[] };

/** The album the tracks are of, as the search names it: « Abbey Road » · The Beatles. */
function subjectOf(tracks: Track[]): string {
  const album = tracks.find((t) => t.album)?.album;
  const artist =
    tracks.find((t) => t.albumArtist)?.albumArtist ?? tracks.find((t) => t.artist)?.artist;
  // The first of several (KAN-59), the only one sent.
  return [
    album ? `« ${album} »` : null,
    firstName(artist ?? null),
    count(tracks.length, "morceau", "morceaux"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * « Chercher les tags en ligne » (KAN-30): MusicBrainz asked only once the
 * setting is on (the Rust side refuses otherwise, and the window then says
 * what would be sent), the editions found, best first, and for the one
 * chosen what each file would become, field by field.
 */
export function OnlineLookup({ tracks, onWrite, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: "searching" });
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const search = useCallback(async () => {
    setPhase({ kind: "searching" });
    try {
      const ids = tracks.map((t) => t.id);
      const editions = await invoke<EditionSummary[]>("musicbrainz_search", { ids });
      if (live.current) setPhase({ kind: "found", editions });
    } catch (e) {
      if (!live.current) return;
      const off = isLibraryError(e) && e.code === "online_off";
      setPhase(off ? { kind: "off" } : { kind: "failed", error: errorText(e) });
    }
  }, [tracks]);

  // The Rust side says first whether the search is on: nothing leaves the
  // PC before.
  useEffect(() => {
    void search();
  }, [search]);

  // Set with what it focuses, in the same commit: the focus is never left
  // on the page in between (a key typed then would be lost), and whatever
  // sees the content sees the focus too.
  useLayoutEffect(() => {
    box.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [phase.kind]);

  async function turnOn() {
    try {
      await turnOnlineOn();
    } catch (e) {
      setPhase({ kind: "failed", error: errorText(e) });
      return;
    }
    await search();
  }

  const subject = subjectOf(tracks);
  let body;
  switch (phase.kind) {
    case "searching":
      body = (
        <>
          <p role="status">Recherche sur MusicBrainz…</p>
          <p className="hint">
            Une question par seconde, comme MusicBrainz le demande : quelques secondes.
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn" data-first onClick={onClose}>
              Annuler
            </button>
          </div>
        </>
      );
      break;
    case "off":
      body = (
        <>
          <p>La recherche en ligne est désactivée. Avant de l'activer :</p>
          <p className="hint">{ONLINE_EXPLANATION}</p>
          <p className="hint">
            <SettingsLinks onGo={onClose}>
              Elle se désactive dans Réglages › Recherche en ligne.
            </SettingsLinks>
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onClose}>
              Annuler
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-first
              onClick={() => void turnOn()}
            >
              Activer et chercher
            </button>
          </div>
        </>
      );
      break;
    case "failed":
      body = (
        <>
          <p className="status status-error" role="alert">
            {phase.error}
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onClose}>
              Fermer
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-first
              onClick={() => void search()}
            >
              Réessayer
            </button>
          </div>
        </>
      );
      break;
    case "found":
      body =
        phase.editions.length === 0 ? (
          <>
            <p role="status">
              MusicBrainz ne connaît aucune édition de cet album. Vérifie son titre et son artiste
              dans « Modifier les tags… », puis réessaie.
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn btn-primary" data-first onClick={onClose}>
                Fermer
              </button>
            </div>
          </>
        ) : (
          <Editions editions={phase.editions} tracks={tracks} onWrite={onWrite} onClose={onClose} />
        );
      break;
  }

  return (
    <div ref={box} className="online-lookup">
      <h2 id="tag-editor-title">Chercher les tags en ligne</h2>
      <p className="hint tag-subject">{subject}</p>
      {body}
    </div>
  );
}

/** The editions found, the fields to write, and what the chosen one would change. */
function Editions({
  editions,
  tracks,
  onWrite,
  onClose,
}: {
  editions: EditionSummary[];
  tracks: Track[];
  onWrite: Props["onWrite"];
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(editions[0]);
  const [fields, setFields] = useState<OnlineField[]>(() => firstFields(editions[0]));
  const [preview, setPreview] = useState<{
    release: string;
    rows: PreviewRow[] | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let live = true;
    const release = chosen.id;
    invoke<PreviewRow[]>("musicbrainz_preview", { release }).then(
      (rows) => {
        if (live) setPreview({ release, rows, error: null });
      },
      (e: unknown) => {
        if (live) setPreview({ release, rows: null, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [chosen]);

  const rows = preview?.release === chosen.id ? preview.rows : null;
  const error = preview?.release === chosen.id ? preview.error : null;
  const shown = ONLINE_FIELDS.filter((f) => fields.includes(f.field));
  const names = new Map(tracks.map((t) => [t.id, t.title]));

  return (
    <>
      <fieldset className="online-editions">
        <legend>Éditions sur MusicBrainz</legend>
        <ul>
          {editions.map((edition, i) => (
            <li key={edition.id}>
              <label className="online-edition">
                <input
                  type="radio"
                  name="online-edition"
                  checked={edition.id === chosen.id}
                  data-first={i === 0 ? true : undefined}
                  onChange={() => {
                    setChosen(edition);
                    setFields(firstFields(edition));
                  }}
                />
                <span>
                  <strong>{edition.title || "Sans titre"}</strong>
                  {edition.artist && ` — ${edition.artist}`}
                  {edition.known && <span className="online-known"> · déjà dans les fichiers</span>}
                  <span className="hint">{editionFacts(edition)}</span>
                  <span className="hint">{matchText(edition)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <fieldset className="online-fields">
        <legend>Champs à écrire</legend>
        {ONLINE_FIELDS.map(({ field, label }) => (
          <label key={field}>
            <input
              type="checkbox"
              checked={fields.includes(field)}
              onChange={(event) => {
                setFields(
                  event.target.checked ? [...fields, field] : fields.filter((f) => f !== field),
                );
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      {rows === null && error === null && <p className="hint">Préparation de l'aperçu…</p>}
      {rows && (
        <>
          <div className="online-preview">
            <table>
              <caption className="sr-only">Ce que deviendrait chaque fichier</caption>
              <thead>
                <tr>
                  <th scope="col">Morceau</th>
                  {shown.map((f) => (
                    <th key={f.field} scope="col">
                      {f.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={row.after ? undefined : "online-left"}>
                    <th scope="row">{names.get(row.id) ?? row.before.title ?? ""}</th>
                    {row.after === null
                      ? shown.length > 0 && (
                          <td colSpan={shown.length}>
                            Aucune piste dans cette édition : laissé tel quel
                          </td>
                        )
                      : shown.map(({ field }) => <Cell key={field} row={row} field={field} />)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint" role="status">
            {previewText(rows, fields)}
          </p>
        </>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Annuler
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!rows?.some((r) => r.after !== null)}
          onClick={() => {
            onWrite(
              chosen.id,
              ONLINE_FIELDS.map((f) => f.field).filter((f) => fields.includes(f)),
            );
          }}
        >
          Écrire les tags
        </button>
      </div>
    </>
  );
}

/** A field of a file: the new value, and the one it replaces when it changes. */
function Cell({ row, field }: { row: PreviewRow; field: OnlineField }) {
  // Only called for a file the edition has a track for.
  const after = fieldText(row.after as NonNullable<PreviewRow["after"]>, field);
  if (!changes(row, field)) return <td>{after}</td>;
  const before = fieldText(row.before, field);
  return (
    <td className="online-changed">
      <span>{after || "(vide)"}</span>
      <span className="online-before">
        <span className="sr-only">avant : </span>
        {before || "(vide)"}
      </span>
    </td>
  );
}
