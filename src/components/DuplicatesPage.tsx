// The Doublons page (KAN-9): the tracks found twice, group by group, the
// surest first. Kanade proposes which to keep and says why; nothing goes
// without the user's gesture, and only to Windows' recycle bin, after a
// confirmation. The last sending can be undone. A group says what its copies
// have alike once, then, copy by copy, only what tells them apart (KAN-194).
import { useId, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AudioOutcome } from "../lib/audio";
import { addedText } from "../lib/audio";
import {
  compareCopies,
  groupText,
  KIND_HINTS,
  KIND_TITLES,
  keeperOf,
  pathsApart,
  reasonText,
  type DuplicateGroup,
  type DuplicateKind,
  type LetGo,
} from "../lib/duplicates";
import { errorText, formatNumber } from "../lib/libraries";
import type { Track } from "../lib/tracks";
import { say } from "../lib/notices";
import { useDuplicates } from "../lib/useDuplicates";
import { useLibraries, useLibraryContext } from "../lib/useLibraries";
import { Icon } from "./Icon";
import { TrashConfirm, TrashStatus } from "./Trash";

/** Groups shown at once, then more on demand. */
const PAGE = 30;

/** Groups open at first, the others folded to a line. */
const OPEN = 10;

const KINDS: DuplicateKind[] = ["identical", "sound", "probable"];

export function DuplicatesPage() {
  const d = useDuplicates();
  const { libraries } = useLibraries();
  const { libraryNames } = useLibraryContext(libraries);
  const [showIgnored, setShowIgnored] = useState(false);
  const [shown, setShown] = useState(PAGE);
  // The copy picked over the one proposed, and the groups folded or opened by
  // hand, by the group's key.
  const [picked, setPicked] = useState<ReadonlyMap<string, number>>(new Map());
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());

  const groups = d.groups ?? [];
  const ignoredCount = groups.filter((g) => d.ignored.has(g.key)).length;
  const visible = groups.filter((g) => showIgnored === d.ignored.has(g.key));
  const open = new Set(
    visible.filter((g, i) => folds.get(g.key) ?? i < OPEN).map((group) => group.key),
  );
  const keptOf = (group: DuplicateGroup) =>
    group.tracks.find((t) => t.id === picked.get(group.key)) ?? keeperOf(group.tracks).track;

  async function play(track: Track) {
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
      if (text) say({ key: "play", text });
    } catch (e) {
      say({ key: "play", text: errorText(e), error: true });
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
                className="link-btn"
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
          {KINDS.map((kind) => {
            const ofKind = visible.slice(0, shown).filter((group) => group.kind === kind);
            return (
              ofKind.length > 0 && (
                <section key={kind} className="dup-kind">
                  <h2>{KIND_TITLES[kind]}</h2>
                  <p className="hint">{KIND_HINTS[kind]}</p>
                  {kind === "identical" && !showIgnored && (
                    <KeepOneOfEach
                      groups={visible.filter((group) => group.kind === kind)}
                      keptOf={keptOf}
                      onTrash={d.trash.letGo}
                    />
                  )}
                  {ofKind.map((group) => (
                    <GroupCard
                      key={group.key}
                      group={group}
                      libraryNames={libraryNames}
                      kept={keptOf(group)}
                      onKeep={(track) => {
                        setPicked(new Map(picked).set(group.key, track.id));
                      }}
                      open={open.has(group.key)}
                      onFold={() => {
                        setFolds(new Map(folds).set(group.key, !open.has(group.key)));
                      }}
                      ignored={showIgnored}
                      onIgnore={() => void d.toggleIgnored(group.key)}
                      onTrash={(letGo) => void d.trash.letGo([letGo], group.tracks)}
                      onPlay={(track) => void play(track)}
                    />
                  ))}
                </section>
              )
            );
          })}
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

/**
 * Every group of identical files at once: nothing tells their copies apart
 * but their place, so there is nothing to listen to first.
 */
function KeepOneOfEach(props: {
  groups: DuplicateGroup[];
  keptOf: (group: DuplicateGroup) => Track;
  onTrash: (groups: LetGo[], tracks: Track[]) => Promise<void>;
}) {
  const { groups } = props;
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  if (groups.length < 2) return null;
  const letGo = groups.map((group) => {
    const keep = props.keptOf(group).id;
    return { keep, trash: group.tracks.map((t) => t.id).filter((id) => id !== keep) };
  });
  const gone = new Set(letGo.flatMap(({ trash }) => trash));
  const going = groups.flatMap((group) => group.tracks.filter((t) => gone.has(t.id)));
  return (
    <p>
      <button
        className="btn btn-danger"
        disabled={sending}
        onClick={() => {
          setAsking(true);
        }}
      >
        {sending ? "Envoi à la corbeille…" : "Ne garder qu'une copie par groupe…"}
      </button>
      {asking && (
        <TrashConfirm
          tracks={going}
          onSend={() => {
            setAsking(false);
            setSending(true);
            void props.onTrash(letGo, going).then(() => {
              setSending(false);
            });
          }}
          onCancel={() => {
            setAsking(false);
          }}
        >
          <p>
            Dans chaque groupe de fichiers identiques, Kanade garde celui qui est coché « Garder ».
            Les favoris, les notes et les listes des autres passent sur lui.
          </p>
          <p className="hint">Tu peux annuler ensuite, ou les reprendre dans la corbeille.</p>
        </TrashConfirm>
      )}
    </p>
  );
}

function GroupCard(props: {
  group: DuplicateGroup;
  libraryNames: Map<number, string>;
  kept: Track;
  onKeep: (track: Track) => void;
  open: boolean;
  onFold: () => void;
  ignored: boolean;
  onIgnore: () => void;
  onTrash: (letGo: LetGo) => void;
  onPlay: (track: Track) => void;
}) {
  const { group, kept, open } = props;
  const id = useId();
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [asking, setAsking] = useState(false);
  const going = group.tracks.filter((t) => chosen.has(t.id) && t.id !== kept.id);

  return (
    <article className="card dup-group" aria-label={`${KIND_TITLES[group.kind]} : ${kept.title}`}>
      <h3>
        <button
          type="button"
          className="fold-head"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={props.onFold}
        >
          <span>
            {kept.title}
            {kept.artist && <span className="hint"> · {kept.artist}</span>}
          </span>{" "}
          <span className="fold-value">{groupText(group.tracks, kept)}</span>
          <Icon name={open ? "up" : "down"} />
        </button>
      </h3>
      {open && (
        <div id={id} className="dup-body">
          <Copies {...props} chosen={chosen} onChoose={setChosen} />
          <div className="dup-actions">
            <button className="btn btn-quiet" onClick={props.onIgnore}>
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
        </div>
      )}
      {asking && (
        <TrashConfirm
          tracks={going}
          onSend={() => {
            setAsking(false);
            setChosen(new Set());
            props.onTrash({ keep: kept.id, trash: going.map((t) => t.id) });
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

/** The copies of a group: what they share, then each with what is its own. */
function Copies(props: {
  group: DuplicateGroup;
  libraryNames: Map<number, string>;
  kept: Track;
  onKeep: (track: Track) => void;
  chosen: ReadonlySet<number>;
  onChoose: (chosen: Set<number>) => void;
  onPlay: (track: Track) => void;
}) {
  const { group, kept, chosen } = props;
  const id = useId();
  const proposal = keeperOf(group.tracks);
  const { same, apart } = compareCopies(group.tracks, props.libraryNames);
  const paths = pathsApart(group.tracks.map((t) => t.path));

  function toggle(track: number) {
    const next = new Set(chosen);
    if (!next.delete(track)) next.add(track);
    props.onChoose(next);
  }

  return (
    <>
      {same.length > 0 && <p className="hint">En commun : {same.join(", ")}.</p>}
      <ul className="dup-copies">
        {group.tracks.map((t, i) => {
          const where = `${id}-${String(t.id)}`;
          return (
            <li
              key={t.id}
              className={t.id === kept.id ? "dup-kept" : chosen.has(t.id) ? "dup-going" : undefined}
            >
              <span className="dup-choices">
                <Choice name="Garder">
                  <input
                    type="radio"
                    name={`keep-${group.key}`}
                    checked={t.id === kept.id}
                    aria-label={`Garder ${t.title}, ${t.format}`}
                    aria-describedby={where}
                    onChange={() => {
                      props.onKeep(t);
                      if (chosen.has(t.id)) toggle(t.id);
                    }}
                  />
                </Choice>
                <Choice name="Corbeille">
                  <input
                    type="checkbox"
                    checked={chosen.has(t.id)}
                    disabled={t.id === kept.id}
                    aria-label={`Envoyer ${t.title}, ${t.format}, à la corbeille`}
                    aria-describedby={where}
                    onChange={() => {
                      toggle(t.id);
                    }}
                  />
                </Choice>
              </span>
              <div className="dup-copy">
                {apart.length > 0 && (
                  <dl>
                    {apart.map(({ name, words, values }) => (
                      <div key={name} className={words ? "dup-words" : undefined}>
                        <dt>{name}</dt>
                        <dd>{values[i] || <span className="hint">vide</span>}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <p id={where} className="dup-path">
                  {paths[i].start}
                  <strong>{paths[i].own}</strong>
                  {paths[i].end}
                </p>
              </div>
              <button
                className="btn btn-small btn-quiet"
                aria-label={`Écouter ${t.title}, ${t.format}`}
                aria-describedby={where}
                onClick={() => {
                  props.onPlay(t);
                }}
              >
                Écouter
              </button>
            </li>
          );
        })}
      </ul>
      <p className="hint">{reasonText(proposal.track, proposal.reason)}</p>
    </>
  );
}

function Choice({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label>
      {children} {name}
    </label>
  );
}
