import { useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  cardState,
  count,
  errorText,
  formatNumber,
  lastScanLine,
  onlineOnlyLine,
  progressLine,
  watchLine,
  type LibraryView,
} from "../lib/libraries";
import { exclusionCount } from "../lib/exclusions";
import { Confirm } from "./Dialog";
import { LibraryExclusions } from "./LibraryExclusions";
import { ScanErrorsPanel } from "./ScanErrorsPanel";
import { WindowsSays } from "./WindowsSays";

const BADGES = {
  scanning: "Scan en cours",
  queued: "En attente",
  offline: "Hors ligne",
  idle: null,
} as const;

type Mode = "view" | "rename" | "remove" | "errors" | "exclusions";

/** One library: where its scan stands, and what can be done with it. */
export function LibraryCard({ library }: { library: LibraryView }) {
  const state = cardState(library);
  const [mode, setMode] = useState<Mode>("view");
  const [failure, setFailure] = useState<string | null>(null);
  const titleId = useId();

  /** Runs a command on this library; true when it went through. */
  async function run(cmd: string, args: Record<string, unknown> = {}) {
    setFailure(null);
    try {
      await invoke(cmd, { id: library.id, ...args });
      return true;
    } catch (e) {
      setFailure(errorText(e));
      return false;
    }
  }

  const busy = state === "scanning" || state === "queued";
  const offline = state === "offline";
  const last = library.lastScan?.outcome;
  const online = onlineOnlyLine(library.lastScan);
  const errors = library.lastScan?.errors ?? 0;
  const badge = BADGES[state];
  const excluded = exclusionCount(library.exclusions);

  return (
    <article className={`card library-card state-${state}`} aria-labelledby={titleId}>
      <div className="library-head">
        <h2 id={titleId}>{library.name}</h2>
        {badge && <span className={`badge badge-${state}`}>{badge}</span>}
      </div>
      <p className="library-root">{library.root}</p>
      <p>{count(library.tracks, "morceau", "morceaux")}</p>

      {library.scan.state === "scanning" ? (
        <div className="scan-progress">
          <progress aria-label={`Scan de ${library.name}`} />
          <p>{progressLine(library.scan.progress)}</p>
          <p className="hint folder">{library.scan.progress.folder}</p>
        </div>
      ) : (
        <p className="hint">
          {state === "queued"
            ? "En attente : un autre scan est en cours."
            : lastScanLine(library.lastScan)}
        </p>
      )}

      <label className="settings-row watch-row">
        <input
          type="checkbox"
          checked={library.watch}
          onChange={(event) => void run("library_set_watch", { watch: event.target.checked })}
        />
        Surveiller le dossier en temps réel
      </label>
      <p className={`hint watch-${offline ? "off" : library.watcher.state}`}>
        {watchLine(library.watcher, offline)}
      </p>
      <WindowsSays
        messages={[
          last && "message" in last ? last.message : null,
          library.watcher.state === "failed" ? library.watcher.reason : null,
        ]}
      />

      {online && !busy && (
        <div className="notice">
          <span>{online}</span>
          <button
            className="btn"
            onClick={() => void run("library_scan", { readOnlineOnly: true })}
          >
            Les télécharger et les lire
          </button>
        </div>
      )}

      {mode === "rename" ? (
        <RenameForm
          name={library.name}
          onSave={async (name) => {
            if (await run("library_rename", { name })) setMode("view");
          }}
          onCancel={() => {
            setMode("view");
          }}
        />
      ) : (
        <div className="library-actions">
          {busy ? (
            <button className="btn" onClick={() => void run("library_cancel_scan")}>
              Arrêter le scan
            </button>
          ) : (
            <button
              className="btn"
              onClick={() => void run("library_scan", { readOnlineOnly: false })}
            >
              Rescanner
            </button>
          )}
          {offline && (
            <button className="btn" onClick={() => void run("library_relocate")}>
              Changer l'emplacement…
            </button>
          )}
          {errors > 0 && (
            <button
              className="btn"
              aria-expanded={mode === "errors"}
              onClick={() => {
                setMode(mode === "errors" ? "view" : "errors");
              }}
            >
              Erreurs du scan ({errors})
            </button>
          )}
          <button
            className="btn btn-quiet"
            aria-expanded={mode === "exclusions"}
            onClick={() => {
              setMode(mode === "exclusions" ? "view" : "exclusions");
            }}
          >
            {excluded > 0 ? `Exclusions (${String(excluded)})` : "Exclusions"}
          </button>
          <button
            className="btn btn-quiet"
            onClick={() => {
              setMode("rename");
            }}
          >
            Renommer…
          </button>
          <button
            className="btn btn-danger"
            onClick={() => {
              setMode("remove");
            }}
          >
            Retirer…
          </button>
        </div>
      )}
      {mode === "remove" && (
        <Confirm
          title={`Retirer « ${library.name} » de Kanade ?`}
          action="Retirer"
          destroys
          onConfirm={() => {
            setMode("view");
            void run("library_remove");
          }}
          onCancel={() => {
            setMode("view");
          }}
        >
          <p>
            Ses morceaux sortent de Kanade ({formatNumber(library.tracks)} en tout), avec leurs
            favoris, leurs notes et leur place dans les listes.
          </p>
          <p className="hint">
            Aucun fichier n'est supprimé du disque : {library.root} reste tel quel.
          </p>
        </Confirm>
      )}

      {mode === "errors" && <ScanErrorsPanel library={library} />}
      {mode === "exclusions" && <LibraryExclusions library={library} run={run} />}
      {failure && (
        <p className="status status-error" role="alert">
          {failure}
        </p>
      )}
    </article>
  );
}

function RenameForm(props: {
  name: string;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(props.name);
  return (
    <form
      className="library-actions"
      onSubmit={(event) => {
        event.preventDefault();
        void props.onSave(name);
      }}
    >
      <label>
        Nom{" "}
        <input
          value={name}
          maxLength={100}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <button className="btn" type="button" onClick={props.onCancel}>
        Annuler
      </button>
      <button className="btn btn-primary" type="submit">
        Enregistrer
      </button>
    </form>
  );
}
