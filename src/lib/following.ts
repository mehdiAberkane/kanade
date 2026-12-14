// The playlists that follow folders (KAN-129): playlists by rule (KAN-57)
// whose rule is only folders. Here: a folder of the « Dossiers » tab as a
// rule says it, and the playlists that follow it already, or may.
import type { Folder } from "./folders";
import { MAX_NAME_CHARS, nameTaken, type Playlist } from "./playlists";
import type { Rule, RuleFolder } from "./rules";
import { collator } from "./tracks";

/** A folder to follow, its library known. */
export interface Followed extends RuleFolder {
  library: number;
}

/**
 * `folder` as a rule says it: its names from its library's root, never its
 * path. Null for a library's root, or a folder under none.
 */
export function followable(folder: Folder): Followed | null {
  const names: string[] = [];
  let at = folder;
  while (at.parent) {
    names.unshift(at.name);
    at = at.parent;
  }
  if (at.libraryId === null || names.length === 0) return null;
  return { library: at.libraryId, folder: names.join("/") };
}

/** What a rule may say besides its folders, and still hold all they hold. */
const BESIDE = new Set(["folders", "library", "order", "seed"]);

/**
 * The folders of a rule that asks nothing else, each with its library;
 * null for any other rule: a folder added to it would not be held whole.
 */
export function followedFolders(rule: Rule | null): RuleFolder[] | null {
  if (!rule?.folders || Object.keys(rule).some((said) => !BESIDE.has(said))) return null;
  const { library } = rule;
  // Kept before KAN-129: the library beside the folder, for all of them.
  if (library === undefined) return rule.folders;
  if (rule.folders.some((f) => f.library !== undefined && f.library !== library)) return null;
  return rule.folders.map(({ folder }) => ({ library, folder }));
}

const keyOf = ({ folder }: RuleFolder) => folder.toLowerCase();

/** `folder` holds all that `wanted` holds: the same one, or one above it. */
function holds(folder: RuleFolder, wanted: Followed): boolean {
  if (folder.library !== undefined && folder.library !== wanted.library) return false;
  return keyOf(wanted) === keyOf(folder) || keyOf(wanted).startsWith(`${keyOf(folder)}/`);
}

export interface Follower {
  playlist: Playlist;
  folders: RuleFolder[];
  /** It holds the folder's tracks already. */
  has: boolean;
  /** It follows this folder and nothing else. */
  alone: boolean;
}

/** The playlists that follow folders, by name, and what they make of `wanted`. */
export function followers(playlists: readonly Playlist[], wanted: Followed): Follower[] {
  return playlists
    .flatMap((playlist) => {
      const folders = followedFolders(playlist.rule);
      if (!folders) return [];
      const has = folders.some((f) => holds(f, wanted));
      const alone = has && folders.length === 1 && keyOf(folders[0]) === keyOf(wanted);
      return [{ playlist, folders, has, alone }];
    })
    .sort((a, b) => collator.compare(a.playlist.name, b.playlist.name));
}

/** The rule of a new playlist that follows `wanted`, in the folder's order. */
export const followingRule = (wanted: Followed): Rule => ({ folders: [wanted], order: "folder" });

/** The rule of `follower` with one more folder, in its own order. */
export function withFolder({ playlist, folders }: Follower, wanted: Followed): Rule {
  // followedFolders left out the playlists without a rule.
  const { order, seed } = playlist.rule as Rule;
  return { folders: [...folders, wanted], order, ...(seed === undefined ? {} : { seed }) };
}

/** `name`, or the first free « name (2) », « name (3) »…, as the Rust side numbers them. */
export function freeName(names: { id: number; name: string }[], name: string): string {
  const cut = (most: number) => name.slice(0, most).trim();
  let free = cut(MAX_NAME_CHARS);
  for (let n = 2; nameTaken(names, free); n++) {
    const number = ` (${String(n)})`;
    free = cut(MAX_NAME_CHARS - number.length) + number;
  }
  return free;
}
