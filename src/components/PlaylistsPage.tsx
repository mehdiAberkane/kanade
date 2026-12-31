import { useMemo, useState, type ReactNode } from "react";
import { cardState, count, formatNumber, messageOf } from "../lib/libraries";
import { useNavigation, type ChosenList, type Place } from "../lib/navigation";
import { say } from "../lib/notices";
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
  type EditOutcome,
  type ExportOptions,
  type ImportReport,
  type Playlist,
  type PlaylistEdit,
  type PlaylistFolder,
} from "../lib/playlists";
import { AUTO_SIZES, AUTO_TEXTS, newSeed, ruleSummary, type AutoList } from "../lib/rules";
import { formatSize, formatTotalDuration, totals, type Track } from "../lib/tracks";
import { useAlive } from "../lib/useAlive";
import { useLibraryLayout } from "../lib/useAppearance";
import { useLibraries, useLibraryContext } from "../lib/useLibraries";
import {
  exportPlaylist,
  importPlaylists,
  sayOf,
  usePlaylists,
  type PlaylistsApi,
} from "../lib/usePlaylists";
import { useSettings } from "../lib/useSettings";
import { useTracks, useTrackView } from "../lib/useTracks";
import { useGroupEntries } from "./groupEntries";
import { GroupActions, GroupHeader } from "./GroupHeader";
import { Icon } from "./Icon";
import { MenuButton } from "./MenuButton";
import { NameForm } from "./NameForm";
import { PlaylistHeader } from "./PlaylistHeader";
import { RuleEditor } from "./RuleEditor";
import { PlaylistNav, PlaylistThumb } from "./SideLists";
import { PlayerQuestion, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackTable } from "./TrackTable";

/** The name being given: a new playlist or folder, or one renamed. */
type Naming =
  | { kind: "newPlaylist" }
  | { kind: "newFolder" }
  | { kind: "renamePlaylist"; id: number }
  | { kind: "renameFolder"; id: number };

/** The rule being written: a new playlist by rule, or the rule of one (KAN-57). */
type Ruling = { kind: "new" } | { kind: "edit"; id: number };

/** Lines of the import's report listed, at most. */
const LISTED = 200;

/**
 * The playlists (KAN-31): on the left, the folders and the playlists, with
 * « Créer ou importer » (in the page itself out of the classic layout); on the right,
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
  const { tracks, error, mark, refresh } = useTracks();
  const alive = useAlive();
  const actions = useTrackActions(refresh);
  const { view, update } = useTrackView();
  const context = useLibraryContext(libraries);
  const { place, go } = useNavigation();
  const libraryLayout = useLibraryLayout();
  const chosen = place.list;
  // The track playing brought forward in its list (KAN-93).
  const show = place.reveal?.kind === "track" ? place.reveal : null;
  const [naming, setNaming] = useState<Naming | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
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
    setFreezing(false);
    setRuling(null);
    setExporting(false);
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
      say({ text: messageOf(e), error: true });
      return null;
    }
  }

  /**
   * Runs an edit that takes something, and says it: `undone` once « Annuler »
   * put it back (KAN-176).
   */
  async function take(edit: PlaylistEdit, text: string, undone: (back: EditOutcome) => void) {
    const done = await run(edit);
    if (!done) return null;
    const { undo } = done;
    if (undo !== null) {
      say({
        text,
        action: {
          label: "Annuler",
          run: async () => {
            undone(await api.edit({ kind: "undo", undo }));
          },
        },
      });
    }
    return done;
  }

  /** The playlist or folder put back shows, if the page still does; else it is said. */
  function showAgain(kind: "playlist" | "folder", name: string, back: EditOutcome) {
    const id = createdId(back);
    if (alive.current) choose({ kind, id });
    else if (kind === "playlist") sayOf(`Liste « ${name} » remise.`, id);
    else say({ text: `Dossier « ${name} » remis.` });
  }

  /** Takes tracks out of a playlist. */
  async function takeOut({ id, name }: Playlist, tracks: number[]) {
    await take(
      { kind: "remove", id, tracks },
      `${count(tracks.length, "morceau retiré", "morceaux retirés")} de « ${name} ».`,
      () => undefined,
    );
  }

  async function importFile(from: Track[]) {
    try {
      const done = await importPlaylists(from, api.edit);
      if (!done) return;
      setReport(done);
      if (done.lists.length > 0) choose({ kind: "playlist", id: done.lists[0].id });
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  const names = all?.playlists ?? [];
  const isTaken = (name: string) => nameTaken(names, name);
  const folders = all?.folders ?? [];

  async function duplicate({ id }: Playlist) {
    const done = await run({ kind: "duplicate", id });
    if (done) choose({ kind: "playlist", id: createdId(done) });
  }

  async function exportFile({ id }: Playlist) {
    try {
      const text = await exportPlaylist(id, exportOptions);
      if (!text) return;
      say({ text });
      setExporting(false);
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  async function deletePlaylist({ id, name }: Playlist) {
    const done = await take({ kind: "delete", id }, `Liste « ${name} » supprimée.`, (back) => {
      showAgain("playlist", name, back);
    });
    if (done) choose(null);
  }

  async function deleteFolder({ id, name }: PlaylistFolder) {
    const done = await take(
      { kind: "deleteFolder", id },
      `Dossier « ${name} » supprimé : ses listes restent.`,
      (back) => {
        showAgain("folder", name, back);
      },
    );
    if (done) choose(null);
  }

  /** « Figer »: a playlist by rule becomes one by hand, its tracks as they are. */
  async function freeze({ id, name }: Playlist) {
    setFreezing(false);
    const done = await run({ kind: "freeze", id });
    if (!done) return;
    say({
      text: `« ${name} » est figée : ${count(done.added, "morceau gardé", "morceaux gardés")}.`,
    });
  }

  /** « Copier en liste »: a playlist by hand holding what an automatic one holds now. */
  async function copyAuto(list: AutoList) {
    const done = await run({ kind: "import", name: list.name, tracks: list.tracks });
    if (!done) return;
    const id = createdId(done);
    const made = done.playlists.playlists.find((p) => p.id === id);
    choose({ kind: "playlist", id });
    say({ text: `Liste « ${made?.name ?? list.name} » créée.` });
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
            told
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
        }}
        onDelete={() => void deleteFolder(folder)}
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
          onDuplicate={() => void duplicate(playlist)}
          onMove={(to) => void run({ kind: "moveTo", id: playlist.id, folder: to })}
          exporting={exporting}
          options={exportOptions}
          onOptions={setExportOptions}
          onExporting={setExporting}
          onExport={() => void exportFile(playlist)}
          onDelete={() => void deletePlaylist(playlist)}
          summary={playlist.rule && ruleSummary(playlist.rule, libraryName)}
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
          onFreeze={() => void freeze(playlist)}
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
            <button type="button" className="btn" onClick={() => void takeOut(playlist, hidden)}>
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
            told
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
            told
            ordered={{
              onRemove: (ids) => void takeOut(playlist, ids),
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
      <MenuButton
        className="btn action-btn"
        label="Créer ou importer"
        groups={[
          [
            {
              label: "Nouvelle liste…",
              icon: "plus",
              run: () => {
                setNaming({ kind: "newPlaylist" });
              },
            },
            {
              label: "Nouvelle liste par règle…",
              icon: "rule",
              hint: "Elle prend d'elle-même les morceaux d'un genre, d'une décennie, d'un dossier…",
              run: () => {
                setNaming(null);
                setRuling({ kind: "new" });
              },
            },
            {
              label: "Nouveau dossier de listes…",
              icon: "folder",
              run: () => {
                setNaming({ kind: "newFolder" });
              },
            },
          ],
          // Once the tracks are read: the file's are found among them.
          [
            tracks && {
              label: "Importer…",
              icon: "import",
              hint: "Une liste M3U ou M3U8, ou la sauvegarde d'Ongaku",
              run: () => void importFile(tracks),
            },
          ],
        ]}
      >
        <Icon name="plus" size={16} />
        Créer ou importer
        <Icon name="down" size={14} />
      </MenuButton>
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
        {libraryLayout && <div className="playlists-toolbar">{making}</div>}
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
        <PlayerQuestion actions={actions} />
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

interface FolderProps {
  folder: PlaylistFolder;
  playlists: Playlist[];
  folders: PlaylistFolder[];
  renaming: boolean;
  onRename: () => void;
  onRenamed: (name: string) => Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
  onOpen: (id: number) => void;
}

/** A folder: its name, its playlists, and what can be done with it. */
function FolderView(props: FolderProps) {
  const { folder, playlists } = props;
  return (
    <section aria-label={`Dossier ${folder.name}`}>
      <GroupHeader
        kind="Dossier de listes"
        picture={
          <span className="folder-mark" aria-hidden="true">
            <Icon name="folder" size={56} />
          </span>
        }
        heading={
          props.renaming ? (
            <NameForm
              label="Nouveau nom du dossier"
              initial={folder.name}
              taken={(name) => nameTaken(props.folders, name, folder.id)}
              onSubmit={props.onRenamed}
              onCancel={props.onCancel}
            />
          ) : (
            <h1>{folder.name}</h1>
          )
        }
        actions={
          <div className="group-actions">
            <button type="button" className="btn action-btn" onClick={props.onRename}>
              <Icon name="pencil" size={18} />
              <span className="action-word">Renommer le dossier</span>
            </button>
            <button type="button" className="btn action-btn btn-danger" onClick={props.onDelete}>
              <Icon name="trash" size={18} />
              <span className="action-word">Supprimer le dossier</span>
            </button>
          </div>
        }
      >
        <p className="hint">
          {count(playlists.length, "liste", "listes")}. Une liste s'y range par « Plus », puis «
          Ranger dans un dossier ».
        </p>
      </GroupHeader>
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
function AutoView({ list, byId, loading, onCopy, table }: AutoProps) {
  const { tracks } = playlistTracks({ tracks: list.tracks }, byId);
  const sum = totals(tracks);
  const entries = useGroupEntries(tracks, list.name);
  const more = [
    entries.queue,
    [
      {
        label: "Copier en liste",
        icon: "duplicates" as const,
        hint: "Une liste ordinaire, qui garde ses morceaux d'aujourd'hui",
        why: tracks.length === 0 ? "Aucun morceau." : null,
        run: onCopy,
      },
    ],
    entries.send,
  ];
  return (
    <>
      <GroupHeader
        kind="Liste automatique"
        picture={<PlaylistThumb playlist={list} large />}
        heading={<h1>{list.name}</h1>}
        actions={<GroupActions tracks={tracks} name={list.name} more={more} />}
      >
        <p className="hint">
          {count(list.tracks.length, "morceau", "morceaux")} · {formatTotalDuration(sum.durationMs)}
          {" · "}
          {formatSize(sum.size)}
        </p>
        <p className="rule-summary">{AUTO_TEXTS[list.kind]}</p>
      </GroupHeader>
      <AutoSize />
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
