// Playlists (KAN-31): kept by the Rust side (library/playlists.rs), each
// track by its id, in order, each once. Here: their types, the side panel's
// order, and the tracks of an imported file found again among the list's,
// as Ongaku finds them: by path, then by file name, then by title and
// artist (docs/listes.md).
import { count, formatNumber } from "./libraries";
import { matchKey, trackFinder, type Mark } from "./marks";
import { firstName } from "./names";
import { isMaking, type ChosenList, type Place } from "./navigation";
import type { AutoList, Rule } from "./rules";
import { searchText, searchWords } from "./search";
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
  /** Track ids, in the playlist's order; for one by rule, those its rule holds now. */
  tracks: number[];
  changedMs: number;
  /** What a playlist by rule holds (KAN-57); null for one by hand. */
  rule: Rule | null;
}

export interface Playlists {
  folders: PlaylistFolder[];
  playlists: Playlist[];
  /** The automatic playlists, worked out by the Rust side (KAN-57). */
  auto: AutoList[];
}

/** One change, as playlists_edit takes it. */
export type PlaylistEdit =
  | { kind: "create"; name: string; folder: number | null; tracks: number[] }
  | { kind: "import"; name: string; tracks: number[] }
  | { kind: "createRule"; name: string; folder: number | null; rule: Rule }
  | { kind: "importRule"; name: string; rule: Rule }
  | { kind: "setRule"; id: number; rule: Rule }
  | { kind: "freeze"; id: number }
  | { kind: "rename"; id: number; name: string }
  | { kind: "duplicate"; id: number }
  | { kind: "delete"; id: number }
  | { kind: "moveTo"; id: number; folder: number | null }
  | { kind: "add"; id: number; tracks: number[] }
  | { kind: "remove"; id: number; tracks: number[] }
  | { kind: "reorder"; id: number; tracks: number[]; before: number | null }
  | { kind: "createFolder"; name: string }
  | { kind: "renameFolder"; id: number; name: string }
  | { kind: "deleteFolder"; id: number }
  /** Puts back what a delete or a removal took (`EditOutcome.undo`, KAN-176). */
  | { kind: "undo"; undo: number };

export interface EditOutcome {
  playlists: Playlists;
  /** The playlist or folder made, or put back. */
  created: number | null;
  added: number;
  /** Already in the playlist, or given twice. */
  already: number;
  /** What undoes it, when it took something (KAN-176). */
  undo: number | null;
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

/**
 * The playlist the page shows: on the Listes page with none chosen, its
 * first one.
 */
export function listShown(place: Place, tree: PlaylistTree | null): ChosenList | null {
  if (place.page !== "playlists") return null;
  // A new playlist by rule asked from the music (KAN-188): none is shown.
  if (place.list || isMaking(place)) return place.list;
  const first = tree?.folders.flatMap((f) => f.playlists)[0] ?? tree?.loose[0];
  return first ? { kind: "playlist", id: first.id } : null;
}

/** The folder the page shows, or the one its playlist is in: what is made goes there. */
export function folderShown(place: Place, all: Playlists): number | null {
  const shown = listShown(place, playlistTree(all));
  if (shown?.kind === "folder") return shown.id;
  return all.playlists.find((p) => shown?.kind === "playlist" && p.id === shown.id)?.folder ?? null;
}

/** F2 (KAN-186), said to the page: the playlist or the folder it shows is renamed. */
export const RENAME_KEY = "kanade:rename";

export function askRename() {
  window.dispatchEvent(new Event(RENAME_KEY));
}

/** Every playlist by hand, by name: to choose one to add to (one by rule takes none). */
export function playlistsByName(all: Playlists): Playlist[] {
  return all.playlists.filter((p) => p.rule === null).sort(byName);
}

/** The playlists offered first to add to (KAN-187). */
const RECENT = 3;
/** From this many playlists, a field finds one by its name. */
export const SEARCHED_FROM = 8;

/**
 * The playlists by hand to add to, as they are offered: the last ones
 * changed, then the others by name; only those whose name has every word
 * typed, by name.
 */
export function playlistsToAddTo(all: Playlists, typed: string): Playlist[][] {
  const named = playlistsByName(all);
  const words = searchWords(typed);
  if (words.length > 0) {
    return [
      named.filter(({ name }) => {
        const text = searchText(name);
        return words.every((word) => text.includes(word));
      }),
    ];
  }
  if (named.length <= RECENT) return [named];
  const recent = [...named].sort((a, b) => b.changedMs - a.changedMs).slice(0, RECENT);
  return [recent, named.filter((p) => !recent.includes(p))];
}

/** Playlists that `leavingText` names; past them, only their count. */
const NAMED_LEFT = 5;

/**
 * The playlists by hand that these tracks leave when their files go to the
 * bin (KAN-94): « Ils sortent de 2 listes : « Dîner » et « Voiture ». »;
 * null when none holds them. One by rule works its tracks out anew.
 */
export function leavingText(all: Playlists, tracks: number[]): string | null {
  const going = new Set(tracks);
  const left = playlistsByName(all).filter((p) => p.tracks.some((id) => going.has(id)));
  if (left.length === 0) return null;
  const who = tracks.length > 1 ? "Ils sortent" : "Il sort";
  if (left.length === 1) return `${who} de la liste « ${left[0].name} ».`;
  const names = left.slice(0, NAMED_LEFT).map((p) => `« ${p.name} »`);
  const more = left.length - names.length;
  const last = more > 0 ? (more > 1 ? `${formatNumber(more)} autres` : "une autre") : names.pop();
  return `${who} de ${formatNumber(left.length)} listes : ${names.join(", ")} et ${String(last)}.`;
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
  playlist: { tracks: number[] },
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
  | {
      kind: "ongaku";
      playlists: { name: string; tracks: Mark[] }[];
      /** Its playlists by rule (`RuleList`), in Kanade's words. */
      ruleLists: { name: string; rule: Rule }[];
    };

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

/**
 * Title and artist, compared as Ongaku does: the whole artist tag, then its
 * first name (KAN-59), what an exported playlist says of several.
 */
function tagsKeys(title: string | null, artist: string | null): [string, string] {
  const named = (name: string | null) => `${matchKey(title)}\u0000${matchKey(name)}`;
  return [named(artist), named(firstName(artist))];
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
 * else the one of the same title and artist), then by title and artist
 * (by the first artist of several when no tag says them all). Never guessed
 * between two alike.
 */
export function findM3uTracks(tracks: Track[], entries: M3uEntry[]): Found {
  const byPath = new Map<string, Track>();
  const byFile = new Map<string, Track[]>();
  // By the whole artist tag, and by its first name.
  const byTags = [new Map<string, Track | null>(), new Map<string, Track | null>()];
  const keys = (t: Track) => tagsKeys(t.title, t.artist ?? t.albumArtist);
  for (const t of tracks) {
    byPath.set(t.path.toLowerCase(), t);
    const file = fileName(t.path);
    const named = byFile.get(file);
    if (named) named.push(t);
    else byFile.set(file, [t]);
    // Two tracks alike: neither is chosen.
    for (const [i, key] of keys(t).entries()) byTags[i].set(key, byTags[i].has(key) ? null : t);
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
      const withTags = entry.title === null ? null : tagsKeys(entry.title, entry.artist);
      const named = byFile.get(fileName(entry.path)) ?? [];
      if (named.length === 1) return named[0];
      if (named.length > 1) {
        const alike = (i: 0 | 1) =>
          withTags === null ? [] : named.filter((t) => keys(t)[i] === withTags[i]);
        const whole = alike(0);
        const tagged = whole.length > 0 ? whole : alike(1);
        if (tagged.length === 1) return tagged[0];
        return byFolders(tagged.length > 1 ? tagged : named, entry.path);
      }
      if (withTags === null) return undefined;
      const at = byTags[0].has(withTags[0]) ? 0 : 1;
      return byTags[at].get(withTags[at]) ?? undefined;
    },
    (entry) => entry.text,
  );
}

/**
 * The tracks of a playlist of Ongaku's found again as Ongaku finds them:
 * same title, artist and album, else same title and artist (marks.ts).
 */
export function findOngakuTracks(tracks: Track[], marks: Mark[]): Found {
  const find = trackFinder(tracks, better);
  return collect(
    marks,
    (mark) => find(mark.title, mark.artist, mark.album),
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

/** A playlist by rule of Ongaku's, made again, or refused. */
export interface ImportedRule {
  name: string;
  /** null when refused, `refused` saying why. */
  id: number | null;
  /** The tracks it holds now. */
  tracks: number;
  /** Ongaku's folder is relative to its own: to check here. */
  folder: string | null;
  refused?: string;
}

export interface ImportReport {
  lists: ImportedList[];
  rules: ImportedRule[];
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

/** « « Rock 90 » : liste par règle, 120 morceaux pour l'instant. » */
export function importedRuleText(list: ImportedRule): string {
  if (list.refused !== undefined) return `« ${list.name} » : non importée. ${list.refused}`;
  const made = `« ${list.name} » : liste par règle, ${count(list.tracks, "morceau", "morceaux")} pour l'instant.`;
  return list.folder === null
    ? made
    : `${made} Son dossier « ${list.folder} » se lit depuis la racine de chaque bibliothèque : vérifie qu'il y est.`;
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

/** The track whose cover is the list's, its first; none for an empty one. */
export const listCover = ({ tracks }: { tracks: number[] }): { id: number } | undefined =>
  tracks.length > 0 ? { id: tracks[0] } : undefined;
