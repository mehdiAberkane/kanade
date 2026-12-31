// The Doublons page (KAN-9): the tracks found twice, group by group, the
// surest first. Kanade proposes which to keep and says why; nothing goes
// without the user's gesture, and only to Windows' recycle bin, after a
// confirmation. The last sending can be undone.
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AudioOutcome } from "../lib/audio";
import { addedText } from "../lib/audio";
import {
  KIND_HINTS,
  KIND_TITLES,
  keeperOf,
  reasonText,
  tagsComplete,
  type DuplicateGroup,
  type LetGo,
} from "../lib/duplicates";
import { errorText, formatNumber } from "../lib/libraries";
import { formatDuration, formatSize, type Track } from "../lib/tracks";
import { useDuplicates } from "../lib/useDuplicates";
import { useLibraries, useLibraryContext } from "../lib/useLibraries";
import { TrashConfirm, TrashStatus } from "./Trash";

/** Groups shown at once, then more on demand. */
const PAGE = 30;

export function DuplicatesPage() {
  const d = useDuplicates();
  const { libraries } = useLibraries();
  const { libraryNames } = useLibraryContext(libraries);
  const [showIgnored, setShowIgnored] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const { setNotice } = d.trash;

  const groups = d.groups ?? [];
  const ignoredCount = groups.filter((g) => d.ignored.has(g.key)).length;
  const visible = groups.filter((g) => showIgnored === d.ignored.has(g.key));

  async function play(track: Track) {
    setNotice(null);
    try {
      const outcome = await invoke<AudioOutcome>("audio_add", {
        ids: [track.id],
        start: 0,
        mode: "play",
        allowOnline: false,
      });
      const text =
        outcome.online > 0
          ? "Ce fichier n'est que sur OneDrive : Kanade ne le télécharge pas pour l'écouter ici."
          : addedText(outcome);
      if (text) setNotice({ lines: [text], error: false });
    } catch (e) {
      setNotice({ lines: [errorText(e)], error: true });
    }
  }

  return (
    <section className="page duplicates">
      <h1>Doublons</h1>
      <p className="hint">
        Les morceaux présents plusieurs fois, du plus sûr au plus douteux. Rien ne part sans ton
        geste : coche ceux à envoyer à la corbeille de Windows, d'où ils se récupèrent.
      </p>
      {d.error && (
        <p className="status status-error" role="alert">
          {d.error}
        </p>
      )}
      <TrashStatus trash={d.trash} />
      {!d.groups ? (
        <p className="hint">Recherche des doublons…</p>
      ) : (
        <>
          {d.unprinted > 0 && (
            <p className="hint">
              L'analyse du son de {formatNumber(d.unprinted)} morceaux n'est pas finie : d'autres
              doublons pourront apparaître.
            </p>
          )}
          <p className="dup-count">
            {visible.length === 0
              ? showIgnored
                ? "Aucun groupe écarté."
                : "Aucun doublon trouvé."
              : `${formatNumber(visible.length)} ${visible.length > 1 ? "groupes" : "groupe"}${
                  showIgnored ? (visible.length > 1 ? " écartés" : " écarté") : ""
                }`}
            {(ignoredCount > 0 || showIgnored) && (
              <button
                className="btn btn-link"
                onClick={() => {
                  setShowIgnored(!showIgnored);
                  setShown(PAGE);
                }}
              >
                {showIgnored
                  ? "Revenir aux doublons"
                  : `Voir les ${formatNumber(ignoredCount)} écartés`}
              </button>
            )}
          </p>
          {visible.slice(0, shown).map((group) => (
            <GroupCard
              key={group.key}
              group={group}
              libraryNames={libraryNames}
              ignored={d.ignored.has(group.key)}
              onIgnore={() => void d.toggleIgnored(group.key)}
              onTrash={(letGo) => void d.trash.letGo(letGo, group.tracks)}
              onPlay={(track) => void play(track)}
            />
          ))}
          {visible.length > shown && (
            <button
              className="btn"
              onClick={() => {
                setShown(shown + PAGE);
              }}
            >
              Afficher plus ({formatNumber(visible.length - shown)} restants)
            </button>
          )}
        </>
      )}
    </section>
  );
}

function GroupCard(props: {
  group: DuplicateGroup;
  libraryNames: Map<number, string>;
  ignored: boolean;
  onIgnore: () => void;
  onTrash: (letGo: LetGo) => void;
  onPlay: (track: Track) => void;
}) {
  const { group } = props;
  const proposal = keeperOf(group.tracks);
  const [kept, setKept] = useState(proposal.track);
  const keep = kept.id;
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [asking, setAsking] = useState(false);
  const going = group.tracks.filter((t) => chosen.has(t.id));

  function toggle(id: number) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
    setAsking(false);
  }

  return (
    <article
      className={`dup-group dup-${group.kind}`}
      aria-label={`${KIND_TITLES[group.kind]} : ${kept.title}`}
    >
      <h2>{KIND_TITLES[group.kind]}</h2>
      <p className="hint">{KIND_HINTS[group.kind]}</p>
      <div className="dup-scroll">
        <table className="dup-table">
          <thead>
            <tr>
              <th scope="col">Garder</th>
              <th scope="col">Corbeille</th>
              <th scope="col">Morceau</th>
              <th scope="col">Format</th>
              <th scope="col">Débit</th>
              <th scope="col">Taille</th>
              <th scope="col">Durée</th>
              <th scope="col">Pochette</th>
              <th scope="col">Tags</th>
              <th scope="col">Fichier</th>
              <th scope="col">
                <span className="sr-only">Écouter</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {group.tracks.map((t) => (
              <tr
                key={t.id}
                className={t.id === keep ? "dup-kept" : chosen.has(t.id) ? "dup-going" : ""}
              >
                <td>
                  <input
                    type="radio"
                    name={`keep-${group.key}`}
                    checked={t.id === keep}
                    aria-label={`Garder ${t.title}, ${t.format}`}
                    onChange={() => {
                      setKept(t);
                      if (chosen.has(t.id)) toggle(t.id);
                    }}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    checked={chosen.has(t.id)}
                    disabled={t.id === keep}
                    aria-label={`Envoyer ${t.title}, ${t.format}, à la corbeille`}
                    onChange={() => {
                      toggle(t.id);
                    }}
                  />
                </td>
                <td>
                  {t.title}
                  {t.artist && <span className="hint"> · {t.artist}</span>}
                </td>
                <td>{t.format}</td>
                <td className="num">
                  {t.bitrateKbps === null ? "" : `${String(t.bitrateKbps)} kb/s`}
                </td>
                <td className="num">{formatSize(t.size)}</td>
                <td className="num">{formatDuration(t.durationMs)}</td>
                <td>{t.hasCover ? "Oui" : "Non"}</td>
                <td>{tagsComplete(t) ? "Complets" : "Incomplets"}</td>
                <td className="dup-path" title={t.path}>
                  <span className="hint">{props.libraryNames.get(t.libraryId) ?? ""}</span> {t.path}
                </td>
                <td>
                  <button
                    className="btn"
                    aria-label={`Écouter ${t.title}, ${t.format}`}
                    onClick={() => {
                      props.onPlay(t);
                    }}
                  >
                    Écouter
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">{reasonText(proposal.track, proposal.reason)}</p>
      <div className="dup-actions">
        <button className="btn" onClick={props.onIgnore}>
          {props.ignored ? "Remettre parmi les doublons" : "Ce ne sont pas des doublons"}
        </button>
        <button
          className="btn btn-danger"
          disabled={going.length === 0}
          onClick={() => {
            setAsking(true);
          }}
        >
          Envoyer à la corbeille…
        </button>
      </div>
      {asking && going.length > 0 && (
        <TrashConfirm
          tracks={going}
          onSend={() => {
            setAsking(false);
            setChosen(new Set());
            props.onTrash({ keep, trash: going.map((t) => t.id) });
          }}
          onCancel={() => {
            setAsking(false);
          }}
        >
          <p>
            Leur favori, leur note et leurs listes passent sur « {kept.title} » ({kept.format}).
          </p>
          <p className="hint">Tu peux annuler ensuite, ou les reprendre dans la corbeille.</p>
        </TrashConfirm>
      )}
    </article>
  );
}
