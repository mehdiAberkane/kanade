import { useMemo, useState, type ReactNode } from "react";
import { cardState, count, formatNumber, messageOf } from "../lib/libraries";
import { useNavigation, type ChosenList, type Place } from "../lib/navigation";
import {
  createdId,
  DEFAULT_EXPORT,
  importedRuleText,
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
import {
  AUTO_SIZES,
  AUTO_TEXTS,
  newSeed,
  ruleSummary,
  type AutoList,
  type Rule,
} from "../lib/rules";
import { formatDate, formatTotalDuration, totals, type Track } from "../lib/tracks";
import { useLibraryLayout } from "../lib/useAppearance";
import { useLibraries, useLibraryContext } from "../lib/useLibraries";
import {
  exportPlaylist,
  importPlaylists,
  usePlaylists,
  type PlaylistsApi,
} from "../lib/usePlaylists";
import { useSettings } from "../lib/useSettings";
import { useTracks, useTrackView } from "../lib/useTracks";
import { NameForm } from "./NameForm";
import { PlayAll } from "./PlayAll";
import { PlaylistNav, PlaylistThumb } from "./SideLists";
import { RuleEditor } from "./RuleEditor";
import { SendToPhoneButton } from "./SendToPhone";
import { PlayerNotices, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

/** The name being given: a new playlist or folder, or one renamed. */
type Naming =
  | { kind: "newPlaylist" }
  | { kind: "newFolder" }
  | { kind: "renamePlaylist"; id: number }
  | { kind: "renameFolder"; id: number };

/** The rule being written: a new playlist by rule, or the rule of one (KAN-57). */
type Ruling = { kind: "new" } | { kind: "edit"; id: number };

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
 * Tracks come from the music's page (« Ajouter à une liste »). A playlist
 * by rule takes them from its rule, an automatic one from the listens and
 * the additions (KAN-57).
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
  const { place, go } = useNavigation();
  const libraryLayout = useLibraryLayout();
  const chosen = place.list;
  // The track playing brought forward in its list (KAN-93).
  const show = place.reveal?.kind === "track" ? place.reveal : null;
  const [naming, setNaming] = useState<Naming | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [freezing, setFreezing] = useState(false);
  const [ruling, setRuling] = useState<Ruling | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportOptions, setExportOptions] = useState<ExportOptions>(DEFAULT_EXPORT);
  // Another playlist chosen, here or in the médiathèque's column: what was
  // being done with the one before is dropped.
  const [shownAt, setShownAt] = useState<Place>(place);
  if (shownAt !== place) {
    setShownAt(place);
    setNaming(null);
    setConfirming(false);
    setFreezing(false);
    setRuling(null);
    setExporting(false);
    setSaid(null);
  }

  const all = api.playlists;
  const tree = useMemo(() => (all ? playlistTree(all) : null), [all]);
  const byId = useMemo(() => new Map((tracks ?? []).map((t) => [t.id, t])), [tracks]);
  const offline = new Set(
    (libraries ?? []).filter((l) => cardState(l) === "offline").map((l) => l.id),
  );

  // The playlist or folder chosen, else the first playlist: also when the
  // one chosen is gone (deleted, then « Précédent »).
  const first = tree ? (tree.folders.flatMap((f) => f.playlists)[0] ?? tree.loose[0]) : undefined;
  const folder =
    chosen?.kind === "folder" ? all?.folders.find((f) => f.id === chosen.id) : undefined;
  const auto = chosen?.kind === "auto" ? all?.auto.find((a) => a.kind === chosen.id) : undefined;
  const playlist =
    (chosen?.kind === "playlist" ? all?.playlists.find((p) => p.id === chosen.id) : undefined) ??
    (folder || auto ? undefined : first);
  // One list while neither the playlist nor the tracks change: the page is
  // drawn again four times a second during a scan (KAN-89).
  const playlistShown = useMemo(
    () => (playlist ? playlistTracks(playlist, byId) : { tracks: [], hidden: [] }),
    [playlist, byId],
  );
  const known = libraries ?? [];
  const libraryName = (id: number) => known.find((l) => l.id === id)?.name;

  function choose(next: ChosenList | null) {
    go({ page: "playlists", list: next });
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
  const isTaken = (name: string) => nameTaken(names, name);
  const folders = all?.folders ?? [];

  /** « Copier en liste »: a playlist by hand holding what an automatic one holds now. */
  async function copyAuto(list: AutoList) {
    const done = await run({ kind: "import", name: list.name, tracks: list.tracks });
    if (!done) return;
    const id = createdId(done);
    const made = done.playlists.playlists.find((p) => p.id === id);
    choose({ kind: "playlist", id });
    api.say(`Liste « ${made?.name ?? list.name} » créée.`);
  }

  let main;
  if (all === null) {
    main = !api.error && <p className="hint">Chargement…</p>;
  } else if (ruling?.kind === "new") {
    main = (
      <RuleEditor
        rule={null}
        libraries={known}
        tracks={tracks}
        taken={isTaken}
        onSubmit={async (name, rule) => {
          // In the folder shown, if one is.
          const inFolder = folder?.id ?? playlist?.folder ?? null;
          const done = await api.edit({ kind: "createRule", name, folder: inFolder, rule });
          choose({ kind: "playlist", id: createdId(done) });
        }}
        onCancel={() => {
          setRuling(null);
        }}
      />
    );
  } else if (auto) {
    main = (
      <AutoView
        list={auto}
        byId={byId}
        loading={tracks === null && !error}
        onCopy={() => void copyAuto(auto)}
        onSend={(shown) => {
          actions.send.sending.open({ tracks: shown, playlists: [], title: auto.name });
        }}
        table={(shown) => (
          <TrackTable
            key={auto.kind}
            tracks={shown}
            view={view}
            onView={update}
            context={context}
            offline={offline}
            label={`Liste ${auto.name}`}
            fixedOrder
            show={show}
          />
        )}
      />
    );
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
          if (await run({ kind: "deleteFolder", id: folder.id })) choose(null);
        }}
        onOpen={(id) => {
          choose({ kind: "playlist", id });
        }}
      />
    );
  } else if (playlist) {
    const { tracks: shown, hidden } = playlistShown;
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
          onRate={() => {
            actions.tagEditor.editing.rate(shown);
          }}
          onAskDelete={() => {
            setConfirming(true);
          }}
          onCancelDelete={() => {
            setConfirming(false);
          }}
          onDelete={async () => {
            if (await run({ kind: "delete", id: playlist.id })) {
              choose(null);
              setConfirming(false);
              api.say(`Liste « ${playlist.name} » supprimée.`);
            }
          }}
          summary={playlist.rule && ruleSummary(playlist.rule, libraryName)}
          editingRule={ruling?.kind === "edit"}
          onEditRule={() => {
            setRuling({ kind: "edit", id: playlist.id });
          }}
          onReshuffle={(rule) =>
            void run({ kind: "setRule", id: playlist.id, rule: { ...rule, seed: newSeed() } })
          }
          freezing={freezing}
          onAskFreeze={() => {
            setFreezing(true);
          }}
          onCancelFreeze={() => {
            setFreezing(false);
          }}
          onFreeze={async () => {
            const done = await run({ kind: "freeze", id: playlist.id });
            setFreezing(false);
            if (done) {
              api.say(
                `« ${playlist.name} » est figée : ${count(done.added, "morceau gardé", "morceaux gardés")}.`,
              );
            }
          }}
        />
        {ruling?.kind === "edit" && playlist.rule && (
          <RuleEditor
            key={`rule-${String(playlist.id)}`}
            rule={playlist.rule}
            libraries={known}
            tracks={tracks}
            // Its name is not asked.
            taken={isTaken}
            onSubmit={async (_, rule) => {
              await api.edit({ kind: "setRule", id: playlist.id, rule });
              setRuling(null);
            }}
            onCancel={() => {
              setRuling(null);
            }}
          />
        )}
        {hidden.length > 0 && !playlist.rule && (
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
            {playlist.rule
              ? "Aucun morceau ne répond à cette règle pour l'instant : la liste se remplira d'elle-même, ou change la règle."
              : "Cette liste est vide. Ajoute des morceaux depuis la page Musique : clic droit sur un morceau, ou sur une sélection, puis « Ajouter à une liste… »."}
          </p>
        ) : playlist.rule ? (
          <TrackTable
            key={playlist.id}
            tracks={shown}
            view={view}
            onView={update}
            context={context}
            offline={offline}
            label={`Liste ${playlist.name}`}
            fixedOrder
            show={show}
          />
        ) : (
          <TrackTable
            key={playlist.id}
            tracks={shown}
            view={view}
            onView={update}
            context={context}
            offline={offline}
            label={`Liste ${playlist.name}`}
            show={show}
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
          page Musique ; ou fais une liste par règle, qui prend d'elle-même les morceaux d'un genre,
          d'une décennie, d'un dossier… ; ou importe une liste M3U, ou la sauvegarde d'Ongaku.
        </p>
      </div>
    );
  }

  const making = (
    <>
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
          aria-expanded={ruling?.kind === "new"}
          onClick={() => {
            setNaming(null);
            setRuling({ kind: "new" });
          }}
        >
          Nouvelle liste par règle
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
    </>
  );
  // What is shown: a folder, an automatic playlist, or the playlist (the
  // first when none is chosen). What is played from here comes from it
  // (KAN-96).
  const shown = useMemo<ChosenList | null>(
    () =>
      folder
        ? { kind: "folder", id: folder.id }
        : auto
          ? { kind: "auto", id: auto.kind }
          : playlist
            ? { kind: "playlist", id: playlist.id }
            : null,
    [folder, auto, playlist],
  );

  return (
    <div className={`tracks-page playlists-page${libraryLayout ? " tracks-page-wide" : ""}`}>
      {/* In the médiathèque, its column lists them (Mediatheque.tsx). */}
      {!libraryLayout && (
        <nav className="side-panel" aria-label="Listes de lecture">
          {making}
          {tree && all && (
            <PlaylistNav
              tree={tree}
              auto={all.auto}
              current={shown}
              onChoose={choose}
              rich={false}
            />
          )}
        </nav>
      )}
      <section
        className="tracks-main playlist-main"
        aria-label={auto?.name ?? playlist?.name ?? folder?.name ?? "Listes"}
        // Files dropped here join the playlist open (KAN-74, DropZone); one
        // by rule takes none by hand.
        data-drop={playlist && !playlist.rule && !auto ? "playlist" : undefined}
        data-drop-id={playlist?.id}
        data-drop-name={playlist?.name}
      >
        {libraryLayout && (
          <div className="playlists-toolbar" role="group" aria-label="Créer ou importer">
            {making}
          </div>
        )}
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
        <TrackContexts actions={actions} mark={mark} origin={shown}>
          {main}
        </TrackContexts>
        <TrackDialogs actions={actions} />
      </section>
    </div>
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
  onDuplicate: () => Promise<void>;
  onMove: (folder: number | null) => void;
  exporting: boolean;
  options: ExportOptions;
  onOptions: (options: ExportOptions) => void;
  onExporting: (open: boolean) => void;
  /** « Envoyer vers un dossier… », the playlist and its tracks (KAN-34). */
  onSend: () => void;
  /** « Écrire les notes dans les fichiers… », of its tracks (KAN-49). */
  onRate: () => void;
  onExport: () => Promise<void>;
  confirming: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => Promise<void>;
  /** A playlist by rule (KAN-57): its rule in words; null for one by hand. */
  summary: string | null;
  editingRule: boolean;
  onEditRule: () => void;
  /** « Remélanger »: the rule with another seed. */
  onReshuffle: (rule: Rule) => void;
  freezing: boolean;
  onAskFreeze: () => void;
  onCancelFreeze: () => void;
  onFreeze: () => Promise<void>;
}

/** A playlist's name, what it holds, and what can be done with it. */
function PlaylistHeader(props: HeaderProps) {
  const { playlist, tracks } = props;
  const { rule } = playlist;
  const libraryLayout = useLibraryLayout();
  const sum = totals(tracks);
  const line = [
    count(playlist.tracks.length, "morceau", "morceaux"),
    formatTotalDuration(sum.durationMs),
    `modifiée le ${formatDate(playlist.changedMs)}`,
  ];
  const title = (
    <>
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
      {props.summary && <p className="rule-summary">{props.summary}</p>}
    </>
  );
  return (
    <header className="playlist-header">
      {/* In the médiathèque, its cover and what it is, large (KAN-66). */}
      {libraryLayout ? (
        <div className="page-hero">
          <PlaylistThumb playlist={playlist} large />
          <div className="page-hero-text">
            <p className="page-kind">{rule ? "Liste par règle" : "Liste de lecture"}</p>
            {title}
          </div>
        </div>
      ) : (
        title
      )}
      <div className="settings-row playlist-actions">
        <PlayAll ids={tracks.map((t) => t.id)} />
        {rule && (
          <>
            <button
              type="button"
              className="btn"
              aria-expanded={props.editingRule}
              onClick={props.onEditRule}
            >
              Modifier la règle…
            </button>
            {rule.order === "random" && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  props.onReshuffle(rule);
                }}
              >
                Remélanger
              </button>
            )}
            <button
              type="button"
              className="btn"
              title="En faire une liste ordinaire, qui garde ses morceaux d'aujourd'hui"
              onClick={props.onAskFreeze}
            >
              Figer…
            </button>
          </>
        )}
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
        <SendToPhoneButton
          target={() => ({ tracks, playlists: [props.playlist.id], title: props.playlist.name })}
        />
        {tracks.some((t) => t.rating > 0) && (
          <button type="button" className="btn" onClick={props.onRate}>
            Écrire les notes dans les fichiers…
          </button>
        )}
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
      {props.freezing && (
        <div className="notice confirm" role="alertdialog" aria-label="Figer la liste">
          <span>
            Figer « {playlist.name} » ? Elle garde ses {count(tracks.length, "morceau", "morceaux")}{" "}
            d'aujourd'hui, devient une liste ordinaire et ne suit plus sa règle.
          </span>
          <button type="button" className="btn btn-primary" onClick={() => void props.onFreeze()}>
            Figer
          </button>
          <button type="button" className="btn" onClick={props.onCancelFreeze}>
            Annuler
          </button>
        </div>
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
      {report.lists.length + report.rules.length === 0 ? (
        <p>Cette sauvegarde ne contient aucune liste de lecture.</p>
      ) : (
        <>
          {report.lists.map((l) => (
            <p key={l.id}>{importedText(l)}</p>
          ))}
          {report.rules.map((r, i) => (
            // Two lists by rule of a backup may have the same name (KAN-89).
            <p key={`${r.name}#${String(i)}`}>{importedRuleText(r)}</p>
          ))}
        </>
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

interface AutoProps {
  list: AutoList;
  byId: Map<number, Track>;
  loading: boolean;
  onCopy: () => void;
  onSend: (tracks: Track[]) => void;
  /** The list of its tracks. */
  table: (tracks: Track[]) => ReactNode;
}

/** How many tracks the automatic playlists keep, on the page of each (KAN-178). */
function AutoSize() {
  const playlists = usePlaylists();
  const { settings, failure, save } = useSettings();
  return (
    <p className="hint auto-size">
      <label>
        Les listes automatiques gardent{" "}
        <select
          value={settings?.autoListSize ?? AUTO_SIZES[1]}
          disabled={!settings}
          onChange={(event) => {
            void save({ autoListSize: Number(event.target.value) }).then(() =>
              playlists?.refresh(),
            );
          }}
        >
          {AUTO_SIZES.map((size) => (
            <option key={size} value={size}>
              {size} morceaux
            </option>
          ))}
        </select>
      </label>
      {failure && (
        <span className="status status-error" role="alert">
          {failure}
        </span>
      )}
    </p>
  );
}

/** An automatic playlist (KAN-57): what it holds, read only; « Copier en liste » keeps it. */
function AutoView({ list, byId, loading, onCopy, onSend, table }: AutoProps) {
  const libraryLayout = useLibraryLayout();
  const { tracks } = playlistTracks({ tracks: list.tracks }, byId);
  const sum = totals(tracks);
  const title = (
    <>
      <h1>{list.name}</h1>
      <p className="hint">
        {count(list.tracks.length, "morceau", "morceaux")} · {formatTotalDuration(sum.durationMs)}
      </p>
      <p className="rule-summary">{AUTO_TEXTS[list.kind]}</p>
    </>
  );
  return (
    <>
      <header className="playlist-header">
        {libraryLayout ? (
          <div className="page-hero">
            <PlaylistThumb playlist={list} large />
            <div className="page-hero-text">
              <p className="page-kind">Liste automatique</p>
              {title}
            </div>
          </div>
        ) : (
          title
        )}
        <div className="settings-row playlist-actions">
          <PlayAll ids={tracks.map((t) => t.id)} />
          <button type="button" className="btn" disabled={tracks.length === 0} onClick={onCopy}>
            Copier en liste
          </button>
          <button
            type="button"
            className="btn"
            disabled={tracks.length === 0}
            onClick={() => {
              onSend(tracks);
            }}
          >
            Envoyer vers un dossier…
          </button>
          <SendToPhoneButton target={() => ({ tracks, title: list.name })} />
        </div>
        <AutoSize />
      </header>
      {loading ? (
        <p className="hint">Chargement…</p>
      ) : tracks.length === 0 ? (
        <p className="hint">
          Rien pour l'instant : cette liste se remplit d'elle-même, au fil des ajouts et des écoutes
          avec le lecteur de Kanade.
        </p>
      ) : (
        table(tracks)
      )}
    </>
  );
}
