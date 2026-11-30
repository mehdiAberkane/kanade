// Playlists (KAN-31): kept by the Rust side (library/playlists.rs), each
// track by its id, in order, each once. Here: their types, the side panel's
// order, and the tracks of an imported file found again among the list's,
// as Ongaku finds them: by path, then by file name, then by title and
// artist (docs/listes.md).
import { count, formatNumber } from "./libraries";
import { matchKey, type Mark } from "./marks";
import { collator, type Track } from "./tracks";

/** A playlist holds this many tracks at most (playlists.rs). */
export const MAX_TRACKS = 100_000;
/** Characters a name keeps (playlists.rs). */
export const MAX_NAME_CHARS = 120;

export interface PlaylistFolder {
  id: number;
  name: string;
}

export interface Playlist {
  id: number;
  name: string;
  folder: number | null;
  /** Track ids, in the playlist's order. */
  tracks: number[];
  changedMs: number;
}

export interface Playlists {
  folders: PlaylistFolder[];
  playlists: Playlist[];
}

/** One change, as playlists_edit takes it. */
export type PlaylistEdit =
  | { kind: "create"; name: string; folder: number | null; tracks: number[] }
  | { kind: "import"; name: string; tracks: number[] }
  | { kind: "rename"; id: number; name: string }
  | { kind: "duplicate"; id: number }
  | { kind: "delete"; id: number }
  | { kind: "moveTo"; id: number; folder: number | null }
  | { kind: "add"; id: number; tracks: number[] }
  | { kind: "remove"; id: number; tracks: number[] }
  | { kind: "reorder"; id: number; tracks: number[]; before: number | null }
  | { kind: "createFolder"; name: string }
  | { kind: "renameFolder"; id: number; name: string }
  | { kind: "deleteFolder"; id: number };

export interface EditOutcome {
  playlists: Playlists;
  /** The playlist or folder made. */
  created: number | null;
  added: number;
  /** Already in the playlist, or given twice. */
  already: number;
}

/** The playlist or folder an edit made; 0 when it made none. */
export function createdId(outcome: EditOutcome): number {
  return outcome.created ?? 0;
}

/** The side panel: the folders by name, each with its playlists by name; then the others. */
export interface PlaylistTree {
  folders: { folder: PlaylistFolder; playlists: Playlist[] }[];
  loose: Playlist[];
}

const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name);

export function playlistTree(all: Playlists): PlaylistTree {
  const known = new Set(all.folders.map((f) => f.id));
  const inFolder = new Map<number, Playlist[]>();
  const loose: Playlist[] = [];
  for (const p of all.playlists) {
    if (p.folder === null || !known.has(p.folder)) {
      loose.push(p);
      continue;
    }
    const list = inFolder.get(p.folder);
    if (list) list.push(p);
    else inFolder.set(p.folder, [p]);
  }
  return {
    folders: [...all.folders].sort(byName).map((folder) => ({
      folder,
      playlists: (inFolder.get(folder.id) ?? []).sort(byName),
    })),
    loose: loose.sort(byName),
  };
}

/** Every playlist, by name: to choose one to add to. */
export function playlistsByName(all: Playlists): Playlist[] {
  return [...all.playlists].sort(byName);
}

/** Whether another playlist (or folder) than `own` has this name, without case. */
export function nameTaken(names: { id: number; name: string }[], name: string, own?: number) {
  const key = name.trim().toLowerCase();
  return names.some((n) => n.id !== own && n.name.toLowerCase() === key);
}

/**
 * A playlist's tracks as the list shows them, in its order; those the list
 * does not hold (their library leaves them out) are counted apart.
 */
export function playlistTracks(
  playlist: Playlist,
  byId: Map<number, Track>,
): { tracks: Track[]; hidden: number[] } {
  const tracks: Track[] = [];
  const hidden: number[] = [];
  for (const id of playlist.tracks) {
    const track = byId.get(id);
    if (track) tracks.push(track);
    else hidden.push(id);
  }
  return { tracks, hidden };
}

/**
 * Where tracks moved one step go (Alt+↑ or ↓ in a playlist): before which
 * track, null for the end; undefined when they cannot go further.
 */
export function stepBefore(
  order: number[],
  moved: Set<number>,
  step: -1 | 1,
): number | null | undefined {
  const at = order.flatMap((id, i) => (moved.has(id) ? [i] : []));
  if (at.length === 0) return undefined;
  if (step < 0) {
    const first = at[0];
    return first === 0 ? undefined : order[first - 1];
  }
  const last = at[at.length - 1];
  if (last === order.length - 1) return undefined;
  // After the next one: before the one that follows it.
  const after = order.slice(last + 2).find((id) => !moved.has(id));
  return after ?? null;
}

/**
 * Where tracks dropped at row `index` of the list go: before its track, or
 * the first after it that is not among them; null for the end.
 */
export function dropBefore(order: number[], moved: Set<number>, index: number): number | null {
  return order.slice(index).find((id) => !moved.has(id)) ?? null;
}

// --- What a file to import holds (playlists.rs, m3u.rs, ongaku.rs) ------

export interface M3uEntry {
  line: number;
  text: string;
  path: string;
  artist: string | null;
  title: string | null;
  seconds: number | null;
}

export interface LeftOut {
  line: number;
  text: string;
  reason: "web" | "not_path";
}

export type Imported =
  | {
      kind: "m3u";
      name: string;
      entries: M3uEntry[];
      leftOut: LeftOut[];
      moreLeftOut: number;
      beyond: number;
    }
  | { kind: "ongaku"; playlists: { name: string; tracks: Mark[] }[] };

/** The tracks of a file found again, in its order, each once. */
export interface Found {
  ids: number[];
  /** What was not found, as the file says it. */
  missing: string[];
  /** Given twice: left out. */
  duplicates: number;
}

/** The last `n` names of a path, without case: `album\01.mp3`. */
function tail(path: string, n: number): string {
  return path.toLowerCase().split(/[\\/]/).slice(-n).join("\\");
}

function fileName(path: string): string {
  return tail(path, 1);
}

/** Title and artist, compared as Ongaku does. */
function tagsKey(title: string | null, artist: string | null): string {
  return `${matchKey(title)}\u0000${matchKey(artist)}`;
}

/** The track found for each, in order, each once; `name` says one not found. */
function collect<T>(
  items: T[],
  find: (item: T) => Track | undefined,
  name: (item: T) => string,
): Found {
  const found: Found = { ids: [], missing: [], duplicates: 0 };
  const seen = new Set<number>();
  for (const item of items) {
    const track = find(item);
    if (!track) found.missing.push(name(item));
    else if (seen.has(track.id)) found.duplicates += 1;
    else {
      seen.add(track.id);
      found.ids.push(track.id);
    }
  }
  return found;
}

/** A track there rather than one whose file is gone. */
function better(a: Track | undefined, b: Track): Track {
  return a && (a.status !== "missing" || b.status === "missing") ? a : b;
}

/**
 * The tracks of a M3U playlist found again: by their path, then by their
 * file name (several of that name: the one whose folders match the most,
 * else the one of the same title and artist), then by title and artist.
 * Never guessed between two alike.
 */
export function findM3uTracks(tracks: Track[], entries: M3uEntry[]): Found {
  const byPath = new Map<string, Track>();
  const byFile = new Map<string, Track[]>();
  const byTags = new Map<string, Track | null>();
  for (const t of tracks) {
    byPath.set(t.path.toLowerCase(), t);
    const file = fileName(t.path);
    const named = byFile.get(file);
    if (named) named.push(t);
    else byFile.set(file, [t]);
    const key = tagsKey(t.title, t.artist ?? t.albumArtist);
    // Two tracks alike: neither is chosen.
    byTags.set(key, byTags.has(key) ? null : t);
  }
  const byFolders = (candidates: Track[], path: string): Track | undefined => {
    const depth = path.split(/[\\/]/).length;
    for (let n = depth; n > 1; n--) {
      const key = tail(path, n);
      const same = candidates.filter((t) => tail(t.path, n) === key);
      if (same.length === 1) return same[0];
      if (same.length > 1) return undefined;
    }
    return undefined;
  };
  return collect(
    entries,
    (entry) => {
      const exact = byPath.get(entry.path.toLowerCase());
      if (exact) return exact;
      const withTags = entry.title === null ? undefined : tagsKey(entry.title, entry.artist);
      const named = byFile.get(fileName(entry.path)) ?? [];
      if (named.length === 1) return named[0];
      if (named.length > 1) {
        const tagged =
          withTags === undefined
            ? []
            : named.filter((t) => tagsKey(t.title, t.artist ?? t.albumArtist) === withTags);
        if (tagged.length === 1) return tagged[0];
        return byFolders(tagged.length > 1 ? tagged : named, entry.path);
      }
      return withTags === undefined ? undefined : (byTags.get(withTags) ?? undefined);
    },
    (entry) => entry.text,
  );
}

/**
 * The tracks of a playlist of Ongaku's found again as Ongaku finds them:
 * same title, artist and album, else same title and artist (marks.ts).
 */
export function findOngakuTracks(tracks: Track[], marks: Mark[]): Found {
  const exact = new Map<string, Track>();
  const loose = new Map<string, Track>();
  for (const t of tracks) {
    const named = tagsKey(t.title, t.artist);
    const key = `${named}\u0000${matchKey(t.album)}`;
    exact.set(key, better(exact.get(key), t));
    loose.set(named, better(loose.get(named), t));
  }
  return collect(
    marks,
    (mark) => {
      const named = tagsKey(mark.title, mark.artist);
      return exact.get(`${named}\u0000${matchKey(mark.album)}`) ?? loose.get(named);
    },
    (mark) => [mark.artist, mark.title].filter(Boolean).join(" - "),
  );
}

/** One playlist made by an import, as its report tells it. */
export interface ImportedList {
  /** The name it took (numbered when taken). */
  name: string;
  id: number;
  total: number;
  found: Found;
}

export interface ImportReport {
  lists: ImportedList[];
  leftOut: LeftOut[];
  moreLeftOut: number;
  beyond: number;
}

const REASONS: Record<LeftOut["reason"], string> = {
  web: "adresse web",
  not_path: "ligne non comprise",
};

export function leftOutText(line: LeftOut): string {
  return `Ligne ${formatNumber(line.line)} (${REASONS[line.reason]}) : ${line.text}`;
}

/** « 120 morceaux retrouvés sur 130 ; 10 introuvables ; 2 en double, écartés. » */
export function importedText(list: ImportedList): string {
  const parts = [
    `« ${list.name} » : ${count(list.found.ids.length, "morceau retrouvé", "morceaux retrouvés")} sur ${formatNumber(list.total)}`,
  ];
  if (list.found.missing.length > 0) {
    parts.push(count(list.found.missing.length, "introuvable", "introuvables"));
  }
  if (list.found.duplicates > 0) {
    parts.push(
      `${count(list.found.duplicates, "en double", "en double")}, écarté${list.found.duplicates > 1 ? "s" : ""}`,
    );
  }
  return `${parts.join(" ; ")}.`;
}

/** What the import left out of the file: web addresses, lines not understood, lines past the limit. */
export function leftOutSummary(report: ImportReport): string | null {
  const web = report.leftOut.filter((l) => l.reason === "web").length;
  const parts: string[] = [];
  if (web > 0) parts.push(count(web, "adresse web écartée", "adresses web écartées"));
  const broken = report.leftOut.length - web + report.moreLeftOut;
  if (broken > 0) parts.push(count(broken, "ligne non comprise", "lignes non comprises"));
  if (report.beyond > 0) {
    parts.push(
      `${count(report.beyond, "ligne non lue", "lignes non lues")} après les ${formatNumber(MAX_TRACKS)} premiers morceaux`,
    );
  }
  return parts.length > 0 ? `${parts.join(" ; ")}.` : null;
}

/** « 3 morceaux ajoutés à « Jazz » », « Déjà dans « Jazz » ». */
export function addedText(name: string, outcome: Pick<EditOutcome, "added" | "already">): string {
  if (outcome.added === 0 && outcome.already > 0) {
    return outcome.already > 1 ? `Déjà tous dans « ${name} ».` : `Déjà dans « ${name} ».`;
  }
  const added = `${count(outcome.added, "morceau ajouté", "morceaux ajoutés")} à « ${name} »`;
  if (outcome.already === 0) return `${added}.`;
  return `${added} ; ${count(outcome.already, "y était déjà", "y étaient déjà")}.`;
}

/** The export's choices: relative paths with `\` by default, as Windows' players read them. */
export interface ExportOptions {
  relative: boolean;
  slash: boolean;
}

export const DEFAULT_EXPORT: ExportOptions = { relative: true, slash: false };

export function exportedText(tracks: number): string {
  return `${count(tracks, "morceau enregistré", "morceaux enregistrés")} dans la liste M3U8.`;
}
