import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlayOrigin } from "../lib/audio";
import {
  folderLine,
  folderTracks,
  folderTree,
  nearest,
  type Folder,
  type FolderRoot,
} from "../lib/folders";
import { groupButton, useGroupPlay, type Group, type GroupMenuAsked } from "../lib/groups";
import { useEscapeBack, useKeptScroll } from "../lib/keptScroll";
import { useKeptState, useNavigation, type Step } from "../lib/navigation";
import { OriginContext } from "../lib/player";
import {
  formatSize,
  formatTotalDuration,
  sortTracks,
  totals,
  type Context,
  type Track,
  type TrackView,
} from "../lib/tracks";
import { FollowFolder, useFollowEntry } from "./FollowFolder";
import { GroupHeader } from "./GroupHeader";
import { GroupMenu } from "./GroupMenu";
import { Icon } from "./Icon";
import { ShowMore, TracksActions, type MoreWords } from "./TrackGroup";
import { TrackTable } from "./TrackTable";
import { Trail } from "./Trail";

/** Folders drawn at first, then at each « Afficher … de plus ». */
const FOLDERS_STEP = 100;
const FOLDERS: MoreWords = {
  many: "dossiers",
  last: "derniers dossiers",
  one: "le dernier dossier",
};

interface Props {
  tracks: Track[];
  /** Null until they are read: each track under its drive meanwhile. */
  libraries: readonly FolderRoot[] | null;
  /** One library shown: its root is where the tab starts. */
  single: boolean;
  /** « Toute la musique », or the library's name. */
  label: string;
  /** Over the folders from the libraries' roots: the music, then the tab. */
  trail: Step[];
  ignoreArticles: boolean;
  offline: Set<number>;
  /** The list's columns and sort, shared with the « Morceaux » tab. */
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
}

/**
 * The « Dossiers » tab (KAN-112): the music folder by folder, from the
 * libraries' roots. A folder, the one the place shown opens, shows its
 * folders, then its own tracks; the trail over it goes back up, and so
 * does Escape.
 */
export function FoldersView({ tracks, libraries, single, label, trail, ...rest }: Props) {
  const tree = useMemo(() => folderTree(tracks, libraries), [tracks, libraries]);
  const top = useMemo<Folder>(
    () =>
      single && tree.roots.length === 1
        ? tree.roots[0]
        : {
            key: "",
            name: label,
            path: "",
            parent: null,
            libraryId: null,
            folders: tree.roots,
            tracks: [],
            count: tree.roots.reduce((sum, root) => sum + root.count, 0),
          },
    [tree, single, label],
  );
  const { place, id, turn, close, amend } = useNavigation();
  /** The folder open, by its key; null: the top. */
  const openKey = place.group ?? null;
  const shown = nearest(tree, openKey) ?? top;
  // What was open left the library (a scan, a search): the nearest above.
  // Not before the libraries are read, which gives each folder its place.
  const lost = libraries !== null && openKey !== null && shown.key !== openKey;
  const instead = shown === top ? undefined : shown.key;
  useEffect(() => {
    if (lost) amend({ group: instead });
  }, [lost, instead, amend]);

  /** The folder just left by going up: it has the keyboard in its parent. */
  const [last, setLast] = useState(shown);
  const [from, setFrom] = useState<string | null>(null);
  if (last.key !== shown.key) {
    let under: Folder | null = last;
    while (under && (under.parent ?? top).key !== shown.key) under = under.parent;
    setLast(shown);
    setFrom(under?.key ?? null);
  }

  /** The folders above the one shown, under the tab itself. */
  const above: Step[] = [];
  for (let at = shown.parent; at && at !== top; at = at.parent) {
    const { name, key } = at;
    above.unshift({
      name,
      go: () => {
        close({ group: key });
      },
    });
  }
  const onOpen = useCallback(
    (folder: Folder) => {
      turn({ group: folder.key });
    },
    [turn],
  );

  return (
    <FolderPage
      key={`${String(id)} ${shown.key}`}
      folder={shown}
      top={shown === top}
      trail={shown === top ? [] : [...trail, ...above]}
      focus={from}
      onOpen={onOpen}
      {...rest}
    />
  );
}

interface PageProps {
  folder: Folder;
  /** Where the tab starts: nothing above it. */
  top: boolean;
  /** Empty at the top. */
  trail: Step[];
  /** The folder that takes the keyboard, back up from it. */
  focus: string | null;
  onOpen: (folder: Folder) => void;
  ignoreArticles: boolean;
  offline: Set<number>;
  view: TrackView;
  onView: (view: TrackView) => void;
  context: Context;
}

/** A library's root plays from the library; a folder from itself. */
const folderOrigin = (folder: Folder): PlayOrigin =>
  folder.libraryId !== null
    ? { kind: "library", id: folder.libraryId }
    : { kind: "directory", name: folder.name };

const folderGroup = (folder: Folder): Group => ({
  name: folder.name,
  origin: folderOrigin(folder),
  tracks: () => folderTracks(folder).map((t) => t.id),
});

function FolderPage({
  folder,
  top,
  trail,
  focus,
  onOpen,
  ignoreArticles,
  offline,
  view,
  onView,
  context,
}: PageProps) {
  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const all = useMemo(() => (top ? [] : folderTracks(folder)), [top, folder]);
  const sum = totals(all);
  const own = useMemo(
    () => sortTracks(folder.tracks, view.sort, { ignoreArticles, context }),
    [folder.tracks, view.sort, ignoreArticles, context],
  );
  const [asked, setAsked] = useKeptState("folders", FOLDERS_STEP);
  // Back up: enough folders drawn to show the one left.
  const left = focus === null ? -1 : folder.folders.findIndex((f) => f.key === focus);
  const shown = Math.max(asked, Math.ceil((left + 1) / FOLDERS_STEP) * FOLDERS_STEP);
  // The top plays from the page (the library shown), whose title and
  // « Lire » it has.
  const origin = useMemo(() => (top ? null : folderOrigin(folder)), [top, folder]);
  const groups = useGroupPlay();
  const following = useFollowEntry(folder);
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);

  useKeptScroll(page, "scroll");
  useEffect(() => {
    // A search typed over it goes on.
    if (document.activeElement?.matches("input")) return;
    const back =
      focus === null ? null : list.current?.querySelector(`[data-key="${CSS.escape(focus)}"]`);
    if (back instanceof HTMLElement) back.focus();
    else if (!top) heading.current?.focus({ preventScroll: true });
  }, [focus, top]);

  useEscapeBack(trail);

  const drawn = (
    <article
      ref={page}
      className="album-page artist-page folder-page"
      aria-label={top ? `Dossiers : ${folder.name}` : undefined}
      aria-labelledby={top ? undefined : "folder-heading"}
    >
      {!top && (
        <GroupHeader
          picture={
            <span className="folder-mark" aria-hidden="true">
              <Icon name="folder" size={56} />
            </span>
          }
          heading={
            <h1 id="folder-heading" ref={heading} tabIndex={-1}>
              {folder.name}
            </h1>
          }
          actions={<TracksActions tracks={all} name={folder.name} own={[following]} />}
        >
          <p className="hint group-path" title={folder.path}>
            {folder.path}
          </p>
          <p>{folderLine(folder)}</p>
          <p className="hint">
            {formatTotalDuration(sum.durationMs)} · {formatSize(sum.size)}
          </p>
        </GroupHeader>
      )}
      {folder.folders.length > 0 && (
        <section aria-labelledby="folder-folders">
          <h2 id="folder-folders">Dossiers</h2>
          <ul ref={list} className="folder-list">
            {folder.folders.slice(0, shown).map((child) => (
              <li key={child.key} className="card folder-item">
                <button
                  type="button"
                  className="folder-row"
                  data-key={child.key}
                  onClick={() => {
                    onOpen(child);
                  }}
                  {...groupButton(folderGroup(child), groups?.play, setMenu)}
                >
                  <Icon name="folder" />
                  <span className="folder-name">{child.name}</span>
                  <span className="folder-line">{folderLine(child)}</span>
                </button>
                <FollowFolder folder={child} />
              </li>
            ))}
          </ul>
          <ShowMore
            more={folder.folders.length - shown}
            step={FOLDERS_STEP}
            words={FOLDERS}
            onMore={() => {
              setAsked(shown + FOLDERS_STEP);
            }}
          />
          {menu && (
            <GroupMenu
              {...menu}
              onClose={() => {
                setMenu(null);
              }}
            />
          )}
        </section>
      )}
      {own.length > 0 && (
        <section className="artist-tracks" aria-labelledby="folder-tracks">
          <h2 id="folder-tracks">Morceaux</h2>
          <TrackTable
            tracks={own}
            view={view}
            onView={onView}
            context={context}
            offline={offline}
            label={`Morceaux du dossier ${folder.name}`}
          />
        </section>
      )}
    </article>
  );
  if (!origin) return drawn;
  return (
    <OriginContext.Provider value={origin}>
      <Trail steps={trail} name={folder.name} />
      {drawn}
    </OriginContext.Provider>
  );
}
