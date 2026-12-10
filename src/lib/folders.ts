// The folders (KAN-112): the music as Windows keeps it, folder by folder
// under each library's root. Built here from the paths the list already
// has: a path is shown, never sent back to Rust (KAN-23). What is done with
// a folder goes to Rust as the ids of its tracks.
import { formatNumber } from "./libraries";
import { byCode, collator, type Track } from "./tracks";

export interface Folder {
  /** Its path in lower case: one folder whatever the case, as NTFS sees it. */
  key: string;
  /** Its own name; a library's root: the library's name. */
  name: string;
  /** Its path as the files spell it: shown, never sent. */
  path: string;
  /** None for a root. */
  parent: Folder | null;
  /** A root's library; null for the folders below and a drive's root. */
  libraryId: number | null;
  /** Its folders, by name. */
  folders: Folder[];
  /** The tracks right in it, in the list's order. */
  tracks: Track[];
  /** The tracks under it, at any depth. */
  count: number;
}

/** What the tree needs of a library. */
export interface FolderRoot {
  id: number;
  name: string;
  root: string;
}

export interface FolderTree {
  /** The libraries' roots, by name. */
  roots: Folder[];
  /** Each folder by its key. */
  byKey: Map<string, Folder>;
}

interface Made {
  libraries: readonly FolderRoot[] | null;
  tree: FolderTree;
}

/** The tree of each list of tracks, made once (the list never changes in place, KAN-86). */
const made = new WeakMap<readonly Track[], Made>();

/**
 * The folders of `tracks`, under the root of their library. Only the
 * folders that hold a track, at some depth: Kanade knows no other. The
 * libraries not read yet (`null`): each track under its drive.
 */
export function folderTree(
  tracks: readonly Track[],
  libraries: readonly FolderRoot[] | null,
): FolderTree {
  const kept = made.get(tracks);
  if (kept?.libraries === libraries) return kept.tree;
  const tree = build(tracks, libraries);
  made.set(tracks, { libraries, tree });
  return tree;
}

function build(tracks: readonly Track[], libraries: readonly FolderRoot[] | null): FolderTree {
  const byId = new Map((libraries ?? []).map((l) => [l.id, l]));
  const byKey = new Map<string, Folder>();
  const roots: Folder[] = [];
  const folder = (path: string, name: string, parent: Folder | null, libraryId: number | null) => {
    const key = path.toLowerCase();
    let found = byKey.get(key);
    if (!found) {
      found = { key, name, path, parent, libraryId, folders: [], tracks: [], count: 0 };
      byKey.set(key, found);
      (parent ? parent.folders : roots).push(found);
    }
    return found;
  };
  /** The folder of each path of a folder seen: most tracks share theirs. */
  const byPath = new Map<string, Folder>();
  const place = (dir: string, libraryId: number) => {
    const library = byId.get(libraryId);
    const root = library?.root.replace(/\\$/, "");
    let at: Folder;
    let rest: string;
    if (library && root !== undefined && under(dir, root)) {
      at = folder(root, library.name, null, library.id);
      rest = dir.slice(root.length);
    } else {
      // Outside its library's root (its library just removed): under its drive.
      const drive = dir.split("\\")[0];
      at = folder(drive, drive, null, null);
      rest = dir.slice(drive.length);
    }
    let path = at.path;
    for (const name of rest.split("\\")) {
      if (name === "") continue;
      path = `${path}\\${name}`;
      at = folder(path, name, at, null);
    }
    return at;
  };
  for (const track of tracks) {
    // Rust's paths are whole: a « \\ » before the file's name, always.
    const dir = track.path.slice(0, track.path.lastIndexOf("\\"));
    let at = byPath.get(dir);
    if (!at) {
      at = place(dir, track.libraryId);
      byPath.set(dir, at);
    }
    at.tracks.push(track);
  }
  const order = (a: Folder, b: Folder) => collator.compare(a.name, b.name) || byCode(a.key, b.key);
  const finish = (at: Folder): number => {
    at.folders.sort(order);
    at.count = at.tracks.length;
    for (const child of at.folders) at.count += finish(child);
    return at.count;
  };
  roots.sort(order);
  for (const root of roots) finish(root);
  return { roots, byKey };
}

/** `dir` is `root` or under it, without the case. */
function under(dir: string, root: string): boolean {
  if (dir.length < root.length) return false;
  if (dir.slice(0, root.length).toLowerCase() !== root.toLowerCase()) return false;
  return dir.length === root.length || dir[root.length] === "\\";
}

const allOf = new WeakMap<Folder, Track[]>();

/**
 * All the tracks under `folder`, as the Explorer lists them: its own by
 * file name, then each of its folders in turn.
 */
export function folderTracks(folder: Folder): Track[] {
  let all = allOf.get(folder);
  if (!all) {
    const own = [...folder.tracks].sort(
      (a, b) => collator.compare(fileName(a), fileName(b)) || byCode(a.path, b.path),
    );
    all = own.concat(...folder.folders.map(folderTracks));
    allOf.set(folder, all);
  }
  return all;
}

const fileName = (track: Track) => track.path.slice(track.path.lastIndexOf("\\") + 1);

/** « 3 dossiers · 24 morceaux ». */
export function folderLine(folder: { folders: unknown[]; count: number }): string {
  const parts: string[] = [];
  const folders = folder.folders.length;
  if (folders > 0) parts.push(`${formatNumber(folders)} ${folders > 1 ? "dossiers" : "dossier"}`);
  parts.push(`${formatNumber(folder.count)} ${folder.count > 1 ? "morceaux" : "morceau"}`);
  return parts.join(" · ");
}

/**
 * The folder shown for `key`: that one, or the nearest above it still
 * there (a scan took it away); `top` when none is.
 */
export function nearest(tree: FolderTree, key: string | null): Folder | null {
  let at = key;
  while (at !== null) {
    const found = tree.byKey.get(at);
    if (found) return found;
    const cut = at.lastIndexOf("\\");
    at = cut < 0 ? null : at.slice(0, cut);
  }
  return null;
}
