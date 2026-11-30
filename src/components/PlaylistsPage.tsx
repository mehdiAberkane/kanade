import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cardState, count, formatNumber, messageOf, type Settings } from "../lib/libraries";
import {
  createdId,
  DEFAULT_EXPORT,
  importedText,
  leftOutSummary,
  leftOutText,
  nameTaken,
  playlistTracks,
  playlistTree,
  type ExportOptions,
  type ImportReport,
  type Playlist,
  type PlaylistEdit,
  type PlaylistFolder,
} from "../lib/playlists";
import { formatDate, formatTotalDuration, totals, type Track } from "../lib/tracks";
import { useLibraries, useLibraryContext } from "../lib/useLibraries";
import {
  exportPlaylist,
  importPlaylists,
  usePlaylists,
  type PlaylistsApi,
} from "../lib/usePlaylists";
import { useTracks, useTrackView } from "../lib/useTracks";
import { NameForm } from "./NameForm";
import { PlayerNotices, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

/** A playlist or a folder of them, as chosen on the left. */
type Chosen = { kind: "playlist"; id: number } | { kind: "folder"; id: number };

/** The name being given: a new playlist or folder, or one renamed. */
type Naming =
  | { kind: "newPlaylist" }
  | { kind: "newFolder" }
  | { kind: "renamePlaylist"; id: number }
  | { kind: "renameFolder"; id: number };

/** What the page says after an action, in green or red. */
interface Said {
  text: string;
  error: boolean;
}

/** Lines of the import's report listed, at most. */
const LISTED = 200;

/**
 * The playlists (KAN-31): on the left, the folders and the playlists, with
 * « Nouvelle liste », « Nouveau dossier » and « Importer… »; on the right,
 * the playlist chosen, its tracks in its order, or a folder's playlists.
 * Tracks come from the music's page (« Ajouter à une liste »).
 */
export function PlaylistsPage() {
  const api = usePlaylists();
  // The app gives the playlists (App.tsx): without them, nothing to show.
  return api && <PlaylistsView api={api} />;
}

function PlaylistsView({ api }: { api: PlaylistsApi }) {
  const { libraries } = useLibraries();
  const { tracks, error, mark, markError, refresh } = useTracks();
  const actions = useTrackActions(refresh);
  const { view, update } = useTrackView();
  const context = useLibraryContext(libraries);
  const [ignoreArticles, setIgnoreArticles] = useState(true);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportOptions, setExportOptions] = useState<ExportOptions>(DEFAULT_EXPORT);

  useEffect(() => {
    invoke<Settings>("settings_get").then(
      (settings) => {
        setIgnoreArticles(settings.ignoreArticles);
      },
      () => {
        // Not read: articles ignored, the default.
      },
    );
  }, []);

  const all = api.playlists;
  const tree = useMemo(() => (all ? playlistTree(all) : null), [all]);
  const byId = useMemo(() => new Map((tracks ?? []).map((t) => [t.id, t])), [tracks]);
  const offline = new Set(
    (libraries ?? []).filter((l) => cardState(l) === "offline").map((l) => l.id),
  );

  // The playlist or folder chosen, else the first playlist.
  const first = tree ? (tree.folders.flatMap((f) => f.playlists)[0] ?? tree.loose[0]) : undefined;
  const playlist =
    chosen?.kind === "playlist"
      ? all?.playlists.find((p) => p.id === chosen.id)
      : chosen === null
        ? first
        : undefined;
  const folder =
    chosen?.kind === "folder" ? all?.folders.find((f) => f.id === chosen.id) : undefined;

  function choose(next: Chosen) {
    setChosen(next);
    setNaming(null);
    setConfirming(false);
    setExporting(false);
    setSaid(null);
  }

  /** Runs an edit; what went wrong is said. */
  async function run(edit: PlaylistEdit) {
    try {
      return await api.edit(edit);
    } catch (e) {
      setSaid({ text: messageOf(e), error: true });
      return null;
    }
  }

  async function importFile(from: Track[]) {
    setSaid(null);
    try {
      const done = await importPlaylists(from, api.edit);
      if (!done) return;
      setReport(done);
      if (done.lists.length > 0) choose({ kind: "playlist", id: done.lists[0].id });
    } catch (e) {
      setSaid({ text: messageOf(e), error: true });
    }
  }

  const names = all?.playlists ?? [];
  const folders = all?.folders ?? [];

  let main;
  if (all === null) {
    main = !api.error && <p className="hint">Chargement…</p>;
  } else if (folder) {
    main = (
      <FolderView
        folder={folder}
        playlists={all.playlists.filter((p) => p.folder === folder.id)}
        renaming={naming?.kind === "renameFolder"}
        confirming={confirming}
        folders={folders}
        onRename={() => {
          setNaming({ kind: "renameFolder", id: folder.id });
        }}
        onRenamed={async (name) => {
          await api.edit({ kind: "renameFolder", id: folder.id, name });
          setNaming(null);
        }}
        onCancel={() => {
          setNaming(null);
          setConfirming(false);
        }}
        onAskDelete={() => {
          setConfirming(true);
        }}
        onDelete={async () => {
          if (await run({ kind: "deleteFolder", id: folder.id })) setChosen(null);
        }}
        onOpen={(id) => {
          choose({ kind: "playlist", id });
        }}
      />
    );
  } else if (playlist) {
    const { tracks: shown, hidden } = playlistTracks(playlist, byId);
    main = (
      <>
        <PlaylistHeader
          playlist={playlist}
          tracks={shown}
          folders={folders}
          renaming={naming?.kind === "renamePlaylist"}
          taken={(name) => nameTaken(names, name, playlist.id)}
          onRename={() => {
            setNaming({ kind: "renamePlaylist", id: playlist.id });
          }}
          onRenamed={async (name) => {
            await api.edit({ kind: "rename", id: playlist.id, name });
            setNaming(null);
          }}
          onCancelRename={() => {
            setNaming(null);
          }}
          onPlay={() => {
            const ids = shown.map((t) => t.id);
            const { playback } = actions.player;
            if (playback.builtin) playback.playFrom(ids, 0);
            else playback.play(ids, false);
          }}
          onDuplicate={async () => {
            const done = await run({ kind: "duplicate", id: playlist.id });
            if (done) choose({ kind: "playlist", id: createdId(done) });
          }}
          onMove={(to) => void run({ kind: "moveTo", id: playlist.id, folder: to })}
          exporting={exporting}
          options={exportOptions}
          onOptions={setExportOptions}
          onExporting={setExporting}
          onExport={async () => {
            setSaid(null);
            try {
              const text = await exportPlaylist(playlist.id, exportOptions);
              if (text) {
                setSaid({ text, error: false });
                setExporting(false);
              }
            } catch (e) {
              setSaid({ text: messageOf(e), error: true });
            }
          }}
          confirming={confirming}
          onSend={() => {
            actions.send.sending.open({
              tracks: shown,
              playlists: [playlist.id],
              title: playlist.name,
            });
          }}
          onAskDelete={() => {
            setConfirming(true);
          }}
          onCancelDelete={() => {
            setConfirming(false);
          }}
          onDelete={async () => {
            if (await run({ kind: "delete", id: playlist.id })) {
              setChosen(null);
              setConfirming(false);
              api.say(`Liste « ${playlist.name} » supprimée.`);
            }
          }}
        />
        {hidden.length > 0 && (
          <p className="notice">
            {count(
              hidden.length,
              "morceau de cette liste est exclu de sa bibliothèque : il ne s'affiche pas.",
              "morceaux de cette liste sont exclus de leur bibliothèque : ils ne s'affichent pas.",
            )}{" "}
            <button
              type="button"
              className="btn"
              onClick={() => void run({ kind: "remove", id: playlist.id, tracks: hidden })}
            >
              Les retirer de la liste
            </button>
          </p>
        )}
        {tracks === null ? (
          !error && <p className="hint">Chargement…</p>
        ) : shown.length === 0 ? (
          <p className="hint">
            Cette liste est vide. Ajoute des morceaux depuis la page Musique : clic droit sur un
            morceau, ou sur une sélection, puis « Ajouter à une liste… ».
          </p>
        ) : (
          <TrackTable
            key={playlist.id}
            tracks={shown}
            view={view}
            onView={update}
            context={context}
            ignoreArticles={ignoreArticles}
            offline={offline}
            label={`Liste ${playlist.name}`}
            ordered={{
              onRemove: (ids) => void run({ kind: "remove", id: playlist.id, tracks: ids }),
              onMove: (ids, before) =>
                void run({ kind: "reorder", id: playlist.id, tracks: ids, before }),
            }}
          />
        )}
      </>
    );
  } else {
    main = (
      <div className="empty">
        <p>
          Aucune liste de lecture pour l'instant. Crée-en une, puis ajoute-y des morceaux depuis la
          page Musique ; ou importe une liste M3U, ou la sauvegarde d'Ongaku.
        </p>
      </div>
    );
  }

  return (
    <div className="tracks-page playlists-page">
      <nav className="side-panel" aria-label="Listes de lecture">
        <div className="side-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setNaming({ kind: "newPlaylist" });
            }}
          >
            Nouvelle liste
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setNaming({ kind: "newFolder" });
            }}
          >
            Nouveau dossier
          </button>
          {/* Once the tracks are read: the file's are found among them. */}
          {tracks && (
            <button type="button" className="btn" onClick={() => void importFile(tracks)}>
              Importer…
            </button>
          )}
        </div>
        {naming?.kind === "newPlaylist" && (
          <NameForm
            label="Nom de la nouvelle liste"
            submitLabel="Créer"
            taken={(name) => nameTaken(names, name)}
            onSubmit={async (name) => {
              // In the folder shown, if one is.
              const inFolder = folder?.id ?? playlist?.folder ?? null;
              const done = await api.edit({ kind: "create", name, folder: inFolder, tracks: [] });
              choose({ kind: "playlist", id: createdId(done) });
            }}
            onCancel={() => {
              setNaming(null);
            }}
          />
        )}
        {naming?.kind === "newFolder" && (
          <NameForm
            label="Nom du nouveau dossier"
            submitLabel="Créer"
            taken={(name) => nameTaken(folders, name)}
            onSubmit={async (name) => {
              const done = await api.edit({ kind: "createFolder", name });
              choose({ kind: "folder", id: createdId(done) });
            }}
            onCancel={() => {
              setNaming(null);
            }}
          />
        )}
        {tree && (
          <ul className="playlist-tree">
            {tree.folders.map(({ folder: f, playlists }) => (
              <li key={`folder-${String(f.id)}`}>
                <button
                  type="button"
                  className="side-folder"
                  aria-current={folder?.id === f.id ? "true" : undefined}
                  onClick={() => {
                    choose({ kind: "folder", id: f.id });
                  }}
                >
                  <span className="side-name">{f.name}</span>
                  <span className="count">{formatNumber(playlists.length)}</span>
                </button>
                {playlists.length > 0 && (
                  <ul className="side-sub">
                    {playlists.map((p) => (
                      <PlaylistItem
                        key={p.id}
                        playlist={p}
                        current={playlist?.id === p.id}
                        onChoose={choose}
                      />
                    ))}
                  </ul>
                )}
              </li>
            ))}
            {tree.loose.map((p) => (
              <PlaylistItem
                key={p.id}
                playlist={p}
                current={playlist?.id === p.id}
                onChoose={choose}
              />
            ))}
          </ul>
        )}
      </nav>
      <section
        className="tracks-main playlist-main"
        aria-label={playlist?.name ?? folder?.name ?? "Listes"}
      >
        {api.error && (
          <p className="status status-error" role="alert">
            Impossible de lire les listes : {api.error}
          </p>
        )}
        {error && (
          <p className="status status-error" role="alert">
            Impossible de lire les morceaux : {error}
          </p>
        )}
        {said && (
          <p
            className={`status ${said.error ? "status-error" : "status-info"}`}
            role={said.error ? "alert" : "status"}
          >
            {said.text}
          </p>
        )}
        {markError && (
          <p className="status status-error" role="alert">
            Favori ou note non enregistré : {markError}
          </p>
        )}
        <PlayerNotices actions={actions} />
        {report && (
          <ImportReportPanel
            report={report}
            onClose={() => {
              setReport(null);
            }}
          />
        )}
        <TrackContexts actions={actions} mark={mark}>
          {main}
        </TrackContexts>
        <TrackDialogs actions={actions} />
      </section>
    </div>
  );
}

function PlaylistItem({
  playlist,
  current,
  onChoose,
}: {
  playlist: Playlist;
  current: boolean;
  onChoose: (chosen: Chosen) => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        onClick={() => {
          onChoose({ kind: "playlist", id: playlist.id });
        }}
      >
        <span className="side-name">{playlist.name}</span>
        <span className="count">{formatNumber(playlist.tracks.length)}</span>
      </button>
    </li>
  );
}

interface HeaderProps {
  playlist: Playlist;
  /** Its tracks the list shows. */
  tracks: Track[];
  folders: PlaylistFolder[];
  renaming: boolean;
  taken: (name: string) => boolean;
  onRename: () => void;
  onRenamed: (name: string) => Promise<void>;
  onCancelRename: () => void;
  onPlay: () => void;
  onDuplicate: () => Promise<void>;
  onMove: (folder: number | null) => void;
  exporting: boolean;
  options: ExportOptions;
  onOptions: (options: ExportOptions) => void;
  onExporting: (open: boolean) => void;
  /** « Envoyer vers un dossier… », the playlist and its tracks (KAN-34). */
  onSend: () => void;
  onExport: () => Promise<void>;
  confirming: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => Promise<void>;
}

/** A playlist's name, what it holds, and what can be done with it. */
function PlaylistHeader(props: HeaderProps) {
  const { playlist, tracks } = props;
  const sum = totals(tracks);
  const line = [
    count(playlist.tracks.length, "morceau", "morceaux"),
    formatTotalDuration(sum.durationMs),
    `modifiée le ${formatDate(playlist.changedMs)}`,
  ];
  return (
    <header className="playlist-header">
      {props.renaming ? (
        <NameForm
          label="Nouveau nom de la liste"
          initial={playlist.name}
          taken={props.taken}
          onSubmit={props.onRenamed}
          onCancel={props.onCancelRename}
        />
      ) : (
        <h1>{playlist.name}</h1>
      )}
      <p className="hint">{line.join(" · ")}</p>
      <div className="settings-row playlist-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={tracks.length === 0}
          onClick={props.onPlay}
        >
          Lire
        </button>
        <button type="button" className="btn" onClick={props.onRename}>
          Renommer
        </button>
        <button type="button" className="btn" onClick={() => void props.onDuplicate()}>
          Dupliquer
        </button>
        <label className="playlist-folder">
          Dossier
          <select
            value={playlist.folder ?? ""}
            onChange={(event) => {
              props.onMove(event.target.value === "" ? null : Number(event.target.value));
            }}
          >
            <option value="">Aucun</option>
            {props.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn"
          aria-expanded={props.exporting}
          onClick={() => {
            props.onExporting(!props.exporting);
          }}
        >
          Exporter…
        </button>
        <button type="button" className="btn" disabled={tracks.length === 0} onClick={props.onSend}>
          Envoyer vers un dossier…
        </button>
        <button type="button" className="btn danger" onClick={props.onAskDelete}>
          Supprimer…
        </button>
      </div>
      {props.exporting && (
        <fieldset className="export-options">
          <legend>Exporter en liste M3U8</legend>
          <label>
            <input
              type="radio"
              name="export-paths"
              checked={props.options.relative}
              onChange={() => {
                props.onOptions({ ...props.options, relative: true });
              }}
            />
            Chemins relatifs au fichier de la liste (à garder près de la musique)
          </label>
          <label>
            <input
              type="radio"
              name="export-paths"
              checked={!props.options.relative}
              onChange={() => {
                props.onOptions({ ...props.options, relative: false });
              }}
            />
            Chemins complets
          </label>
          <label>
            <input
              type="checkbox"
              checked={props.options.slash}
              onChange={(event) => {
                props.onOptions({ ...props.options, slash: event.target.checked });
              }}
            />
            Séparer les dossiers par « / » (pour un téléphone ou un autre système)
          </label>
          <div className="settings-row">
            <button type="button" className="btn btn-primary" onClick={() => void props.onExport()}>
              Choisir le fichier…
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                props.onExporting(false);
              }}
            >
              Annuler
            </button>
          </div>
        </fieldset>
      )}
      {props.confirming && (
        <div className="notice confirm" role="alertdialog" aria-label="Supprimer la liste">
          <span>
            Supprimer la liste « {playlist.name} » ? Ses morceaux restent dans tes bibliothèques.
          </span>
          <button type="button" className="btn danger" onClick={() => void props.onDelete()}>
            Supprimer
          </button>
          <button type="button" className="btn" onClick={props.onCancelDelete}>
            Annuler
          </button>
        </div>
      )}
    </header>
  );
}

interface FolderProps {
  folder: PlaylistFolder;
  playlists: Playlist[];
  folders: PlaylistFolder[];
  renaming: boolean;
  confirming: boolean;
  onRename: () => void;
  onRenamed: (name: string) => Promise<void>;
  onCancel: () => void;
  onAskDelete: () => void;
  onDelete: () => Promise<void>;
  onOpen: (id: number) => void;
}

/** A folder: its name, its playlists, and what can be done with it. */
function FolderView(props: FolderProps) {
  const { folder, playlists } = props;
  return (
    <section className="playlist-header" aria-label={`Dossier ${folder.name}`}>
      {props.renaming ? (
        <NameForm
          label="Nouveau nom du dossier"
          initial={folder.name}
          taken={(name) => nameTaken(props.folders, name, folder.id)}
          onSubmit={props.onRenamed}
          onCancel={props.onCancel}
        />
      ) : (
        <h1>{folder.name}</h1>
      )}
      <p className="hint">
        Dossier · {count(playlists.length, "liste", "listes")}. Une liste s'y range par son menu «
        Dossier ».
      </p>
      <div className="settings-row playlist-actions">
        <button type="button" className="btn" onClick={props.onRename}>
          Renommer le dossier
        </button>
        <button type="button" className="btn danger" onClick={props.onAskDelete}>
          Supprimer le dossier…
        </button>
      </div>
      {props.confirming && (
        <div className="notice confirm" role="alertdialog" aria-label="Supprimer le dossier">
          <span>
            Supprimer le dossier « {folder.name} » ? Ses listes restent, hors de tout dossier.
          </span>
          <button type="button" className="btn danger" onClick={() => void props.onDelete()}>
            Supprimer
          </button>
          <button type="button" className="btn" onClick={props.onCancel}>
            Annuler
          </button>
        </div>
      )}
      {playlists.length > 0 && (
        <ul className="folder-playlists">
          {playlists.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  props.onOpen(p.id);
                }}
              >
                {p.name} · {count(p.tracks.length, "morceau", "morceaux")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What an import did: the playlists made, the tracks not found, the lines left out. */
function ImportReportPanel({ report, onClose }: { report: ImportReport; onClose: () => void }) {
  const summary = leftOutSummary(report);
  const missing = report.lists.flatMap((l) => l.found.missing);
  return (
    <section className="import-report notice" aria-label="Import de listes">
      <h2>Import terminé</h2>
      {report.lists.length === 0 ? (
        <p>Cette sauvegarde ne contient aucune liste de lecture.</p>
      ) : (
        report.lists.map((l) => <p key={l.id}>{importedText(l)}</p>)
      )}
      {summary && <p>{summary}</p>}
      {missing.length > 0 && (
        <details>
          <summary>
            {count(missing.length, "morceau introuvable", "morceaux introuvables")} dans tes
            bibliothèques
          </summary>
          <ul>
            {missing.slice(0, LISTED).map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
          {missing.length > LISTED && (
            <p className="hint">… et {formatNumber(missing.length - LISTED)} autres.</p>
          )}
        </details>
      )}
      {report.leftOut.length > 0 && (
        <details>
          <summary>Lignes écartées</summary>
          <ul>
            {report.leftOut.map((l) => (
              <li key={l.line}>{leftOutText(l)}</li>
            ))}
          </ul>
        </details>
      )}
      <button type="button" className="btn" onClick={onClose}>
        Fermer
      </button>
    </section>
  );
}
