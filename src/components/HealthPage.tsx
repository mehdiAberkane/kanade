// The Santé page (KAN-28): what is wrong in the collection, check by check,
// from the gravest to the mildest; a click opens the list. It shows,
// explains and proposes; a report's tags are fixed in the tag editor
// (KAN-54), the value proposed already filled, written only once saved.
// Covers too heavy are made lighter in the cover window (KAN-58).
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CHECKS,
  ignoredKey,
  score,
  shown,
  type Check,
  type CheckId,
  type Health,
  type Issue,
  type Severity,
} from "../lib/health";
import { duplicateGroups, type Found } from "../lib/duplicates";
import { fills, fixAll, fixOf, proposes, type Fix } from "../lib/healthFix";
import { count, formatNumber } from "../lib/libraries";
import { whileLive } from "../lib/live";
import type { Track } from "../lib/tracks";
import { useCoverEditor } from "../lib/useCoverEditor";
import { useHealth } from "../lib/useHealth";
import { useTagEditor } from "../lib/useTagEditor";
import { CoverWindow } from "./CoverWindow";
import { TagEditor } from "./TagEditor";

/** The checks whose reports the cover window makes lighter. */
const LIGHTENS = new Set<CheckId>(["cover-heavy"]);

const SEVERITY: Record<Severity, string> = {
  grave: "Grave",
  fix: "À corriger",
  look: "À voir",
};

/** Lines of a list shown at once, then more on demand. */
const PAGE = 100;

export function HealthPage(props: { onDuplicates?: () => void }) {
  const { tracks, health, pending, template, ignored, toggleIgnored, refresh, error } = useHealth();
  const [open, setOpen] = useState<CheckId | null>(null);
  const reread = useCallback(() => void refresh(), [refresh]);
  const tagEditor = useTagEditor(reread);
  const covers = useCoverEditor();
  const byId = useMemo(() => new Map((tracks ?? []).map((t) => [t.id, t])), [tracks]);
  const fix = (chosen: Fix) => {
    tagEditor.editing.edit(chosen.tracks, chosen.fills);
  };
  /** The tracks of `issues` still there, made lighter in the cover window. */
  const lighten = (issues: Issue[], title: string) => {
    const ids = new Set(issues.flatMap((issue) => issue.trackIds));
    const found = [...ids].map((id) => byId.get(id)).filter((track) => track !== undefined);
    covers.editing.lighten(found, title);
  };
  const check = CHECKS.find((c) => c.id === open);
  /** A list, or back to the dashboard: from the top of the page. */
  const show = (next: CheckId | null) => {
    setOpen(next);
    const main = document.querySelector("main");
    if (main) main.scrollTop = 0;
  };

  return (
    <section className="page health">
      <h1>Santé</h1>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      {!tracks || !health ? (
        <p className="hint">Contrôle de la bibliothèque…</p>
      ) : tracks.length === 0 ? (
        <p className="empty">Rien à contrôler : ajoute d'abord une bibliothèque.</p>
      ) : check ? (
        <CheckList
          check={check}
          note={check.id === "misnamed" ? templateNote(template) : null}
          issues={health.get(check.id) ?? []}
          ignored={ignored}
          byId={byId}
          onToggle={toggleIgnored}
          onFix={fix}
          onLighten={LIGHTENS.has(check.id) ? lighten : null}
          onBack={() => {
            show(null);
          }}
        />
      ) : (
        <Dashboard
          tracks={tracks}
          health={health}
          pending={pending}
          ignored={ignored}
          onOpen={show}
          onDuplicates={props.onDuplicates}
        />
      )}
      {tagEditor.open && (
        <TagEditor
          tracks={tagEditor.tracks}
          fills={tagEditor.fills}
          ratings={tagEditor.ratings}
          online={tagEditor.online}
          run={tagEditor.run}
          onWrite={tagEditor.write}
          onWriteEach={tagEditor.writeEach}
          onRate={tagEditor.writeRatings}
          onWriteOnline={tagEditor.writeOnline}
          onUndo={tagEditor.undo}
          onCancel={tagEditor.cancel}
          onClose={tagEditor.close}
        />
      )}
      {covers.target && (
        <CoverWindow
          tracks={covers.target.tracks}
          title={covers.target.title}
          view={covers.target.view}
          onWritten={reread}
          onClose={covers.close}
        />
      )}
    </section>
  );
}

/** What the misnamed files are checked against, or how to choose it (KAN-47). */
function templateNote(template: string | null): string {
  return template === null
    ? "Aucun modèle choisi pour l'instant : range un fichier une fois (« Ranger le fichier… » dans le menu d'un morceau), son modèle sert ensuite à ce contrôle."
    : `Modèle du dernier rangement : ${template}`;
}

function Dashboard(props: {
  tracks: Track[];
  health: Health;
  pending: Set<CheckId>;
  ignored: Set<string>;
  onOpen: (check: CheckId) => void;
  onDuplicates?: () => void;
}) {
  const { health, ignored } = props;
  const percent = useMemo(
    () => score(props.tracks, health, ignored),
    [props.tracks, health, ignored],
  );
  return (
    <>
      <p className="hint">
        Ce qui ne va pas dans ta collection, du plus grave au plus bénin. Cet écran ne change rien à
        tes fichiers : il montre, explique et propose.
      </p>
      <p className="health-score">
        <strong>{percent} %</strong> des morceaux sans problème à corriger
      </p>
      <ul className="health-checks">
        {CHECKS.map((c) => {
          const all = health.get(c.id) ?? [];
          const left = shown(all, ignored).length;
          const pending = props.pending.has(c.id);
          return (
            <li key={c.id}>
              <button
                className={`health-check severity-${c.severity}${left === 0 ? " clear" : ""}`}
                disabled={pending}
                onClick={() => {
                  props.onOpen(c.id);
                }}
              >
                <span className="health-severity">{SEVERITY[c.severity]}</span>
                <span className="health-label">{c.label}</span>
                <span className="health-count">{pending ? "…" : formatNumber(left)}</span>
                {all.length > left && (
                  <span className="hint">{formatNumber(all.length - left)} ignorés</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {props.onDuplicates && (
        <DuplicatesLink tracks={props.tracks} ignored={ignored} onOpen={props.onDuplicates} />
      )}
    </>
  );
}

/** How many groups of duplicates there are (KAN-9), and the way to them. */
function DuplicatesLink(props: { tracks: Track[]; ignored: Set<string>; onOpen: () => void }) {
  const [found, setFound] = useState<Found | null>(null);
  // Asked again with each list; an answer for an older one is left: the
  // search it started gives way to the newer (KAN-105).
  useEffect(
    () =>
      whileLive(invoke<Found>("duplicates_find"), setFound, () => {
        setFound(null);
      }),
    [props.tracks],
  );
  // The same groups as the Doublons page (duplicateGroups keeps them).
  const groups = useMemo(
    () =>
      found ? duplicateGroups(found, props.tracks).filter((g) => !props.ignored.has(g.key)) : null,
    [found, props.tracks, props.ignored],
  );
  if (!groups) return null;
  return (
    <p className="health-duplicates">
      <button className="btn" onClick={props.onOpen}>
        Doublons : {groups.length === 0 ? "aucun" : formatNumber(groups.length)}
        {groups.length > 1 ? " groupes" : groups.length === 1 ? " groupe" : ""}
      </button>
    </p>
  );
}

function CheckList(props: {
  check: Check;
  /** Said under the explanation: what the check is made against. */
  note: string | null;
  issues: Issue[];
  ignored: Set<string>;
  byId: ReadonlyMap<number, Track>;
  onToggle: (issue: Issue) => Promise<void>;
  onFix: (fix: Fix) => void;
  /** Makes the covers of reports lighter (KAN-58); null for other checks. */
  onLighten: ((issues: Issue[], title: string) => void) | null;
  onBack: () => void;
}) {
  const { check, issues, ignored, byId, onLighten } = props;
  const [withIgnored, setWithIgnored] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const left = useMemo(() => shown(issues, ignored), [issues, ignored]);
  const list = withIgnored ? issues : left;
  const more = Math.min(PAGE, list.length - limit);
  // Every report not ignored, the values each proposes filled (KAN-54):
  // 11 ms for 25,000 tracks, not done again at each event of a writing.
  const all = useMemo(
    () => (proposes(check.id) && left.length > 1 ? fixAll(left, byId) : null),
    [check.id, left, byId],
  );

  return (
    <>
      <button className="btn-link" onClick={props.onBack}>
        ← Tous les contrôles
      </button>
      <h2>{check.label}</h2>
      <p className="hint">{check.explain}</p>
      {props.note && <p className="hint">{props.note}</p>}
      {all && (
        <p className="settings-row">
          <button
            className="btn"
            onClick={() => {
              props.onFix(all);
            }}
          >
            Corriger les {formatNumber(left.length)} signalements…
          </button>
          <span className="hint">
            {count(all.tracks.length, "morceau", "morceaux")}, chacun avec la valeur proposée ; rien
            n'est écrit avant « Enregistrer ».
          </span>
        </p>
      )}
      {onLighten && left.length > 1 && (
        <p className="settings-row">
          <button
            className="btn"
            onClick={() => {
              onLighten(left, count(left.length, "album", "albums"));
            }}
          >
            Alléger les pochettes des {formatNumber(left.length)} albums…
          </button>
          <span className="hint">
            Un aperçu dit d'abord la place gagnée ; rien n'est écrit avant « Alléger ».
          </span>
        </p>
      )}
      {issues.length > left.length && (
        <label className="settings-row">
          <input
            type="checkbox"
            checked={withIgnored}
            onChange={(event) => {
              setWithIgnored(event.target.checked);
            }}
          />
          Montrer aussi les signalements ignorés ({formatNumber(issues.length - left.length)})
        </label>
      )}
      {list.length === 0 ? (
        <p className="empty">Rien à signaler.</p>
      ) : (
        <ul className="health-issues" aria-label={check.label}>
          {list.slice(0, limit).map((issue) => (
            <IssueRow
              key={ignoredKey(issue)}
              issue={issue}
              ignored={ignored.has(ignoredKey(issue))}
              fix={fixOf(issue, byId)}
              onToggle={props.onToggle}
              onFix={props.onFix}
              onLighten={
                onLighten &&
                (() => {
                  onLighten([issue], issue.title);
                })
              }
            />
          ))}
        </ul>
      )}
      {more > 0 && (
        <button
          className="btn"
          onClick={() => {
            setLimit(limit + PAGE);
          }}
        >
          Afficher {formatNumber(more)} de plus ({formatNumber(list.length - limit)} restants)
        </button>
      )}
    </>
  );
}

function IssueRow(props: {
  issue: Issue;
  ignored: boolean;
  /** Its tags fixed in the editor; null when the editor does not fix it. */
  fix: Fix | null;
  onToggle: (issue: Issue) => Promise<void>;
  onFix: (fix: Fix) => void;
  onLighten: (() => void) | null;
}) {
  const { issue, fix } = props;
  return (
    <li className={`health-issue${props.ignored ? " ignored" : ""}`}>
      <div className="health-issue-text">
        <strong>{issue.title}</strong>
        <span className="hint">{issue.detail}</span>
        {issue.proposal !== null && <span>Proposé : « {issue.proposal} »</span>}
      </div>
      <div className="health-issue-actions">
        {fix && (
          <button
            className="btn"
            onClick={() => {
              props.onFix(fix);
            }}
          >
            {fills(fix) ? "Corriger…" : "Modifier les tags…"}
          </button>
        )}
        {props.onLighten && (
          <button className="btn" onClick={props.onLighten}>
            Alléger…
          </button>
        )}
        <button
          className="btn"
          onClick={() => {
            // A track gone since the list was made: nothing to open.
            invoke("track_reveal", { id: issue.trackIds[0] }).catch(() => undefined);
          }}
        >
          Afficher dans l'Explorateur
        </button>
        <button className="btn" onClick={() => void props.onToggle(issue)}>
          {props.ignored ? "Ne plus ignorer" : "Ignorer"}
        </button>
      </div>
    </li>
  );
}
