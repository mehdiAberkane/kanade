// Duplicates (KAN-9) as the Doublons page shows them. The Rust side finds
// the same file twice and the same sound in files tagged apart
// (duplicates_find); this side finds the same song in another encoding,
// from the tags (« probable »), and proposes which one to keep. The rules
// are in docs/sante.md, shared with Ongaku (ONG-59).
import { formatNumber } from "./libraries";
import { firstName } from "./names";
import { isLossless, searchText } from "./search";
import { formatDuration, formatSize, type Track } from "./tracks";
import { told } from "./windowsError";

/** How sure: the same bytes, the same sound, or the same song by its tags. */
export type DuplicateKind = "identical" | "sound" | "probable";

/** What the Rust side found (duplicates_find). */
export interface Found {
  groups: { kind: "identical" | "sound"; ids: number[] }[];
  /** Tracks whose sound is not printed yet: more groups may come. */
  unprinted: number;
}

export interface DuplicateGroup {
  kind: DuplicateKind;
  tracks: Track[];
  /** The group's key among the reports ignored (health_ignored). */
  key: string;
}

/** One track to keep, the ones to send to the bin (duplicates_trash). */
export interface LetGo {
  keep: number;
  trash: number[];
}

type Refusal =
  | { code: "gone" | "changed" | "outside" | "trimmed" | "online_only" | "kept_gone" }
  | { code: "failed"; message: string };

export interface TrashReport {
  trashed: number;
  /** Bytes freed. */
  freed: number;
  refused: { id: number; refusal: Refusal }[];
}

/** The last sending to the bin, while it can be undone. */
export interface TrashChange {
  doneMs: number;
  files: number;
}

export interface RestoreReport {
  restored: number;
  missing: number;
}

/** Two durations closer than this are the same song (probable duplicates). */
const PROBABLE_WITHIN_MS = 2_000;

/** The ignored key of a group: its tracks, whatever their order. */
export function groupKey(ids: number[]): string {
  return `doublons|${[...ids].sort((a, b) => a - b).join(",")}`;
}

/** A title that names no song: « Piste 5 », « Track 01 », « 12 ». */
const GENERIC_TITLE = /^((piste|track|titre|plage|morceau|audio track)\s*)?\d+$/;

/**
 * The same song, from the tags: the same title and first artist once
 * normalized (no case, accents nor punctuation; the words in brackets kept,
 * so that a « Live » or a « Remaster » makes another song), and durations
 * within `PROBABLE_WITHIN_MS` of the first. A track without title tag,
 * artist or duration is left out, as is a generic title (`GENERIC_TITLE`) and the
 * tracks of `taken`.
 */
export function probableGroups(tracks: Track[], taken: Set<number>): Track[][] {
  const bySong = new Map<string, { track: Track; ms: number }[]>();
  for (const t of tracks) {
    const artist = t.artist ?? t.albumArtist;
    if (t.status !== "present" || t.untitled || !artist || t.durationMs === null) continue;
    const title = searchText(t.title);
    if (taken.has(t.id) || GENERIC_TITLE.test(title)) continue;
    // The first of several artists (KAN-59): « A; B » is also said « A ».
    const key = `${title}\n${searchText(firstName(artist))}`;
    const timed = { track: t, ms: t.durationMs };
    const same = bySong.get(key);
    if (same) same.push(timed);
    else bySong.set(key, [timed]);
  }
  const groups: Track[][] = [];
  for (const same of bySong.values()) {
    if (same.length < 2) continue;
    same.sort((a, b) => a.ms - b.ms || a.track.id - b.track.id);
    let group = [same[0]];
    for (const t of same.slice(1)) {
      if (t.ms - group[0].ms <= PROBABLE_WITHIN_MS) {
        group.push(t);
      } else {
        if (group.length > 1) groups.push(group.map((g) => g.track));
        group = [t];
      }
    }
    if (group.length > 1) groups.push(group.map((g) => g.track));
  }
  return groups;
}

const ORDER: Record<DuplicateKind, number> = { identical: 0, sound: 1, probable: 2 };

/**
 * The groups last made from each list, and from what the Rust side found:
 * the Santé and Doublons pages share them (KAN-86). Measured on 50,000
 * tracks: 155 ms, 840 ms on 200,000.
 */
const made = new WeakMap<Track[], { from: string; groups: DuplicateGroup[] }>();

/**
 * Every group of duplicates: the Rust side's, with the tracks the list has
 * (a group left with one track goes), then the probable ones among the
 * other tracks. The surest first. Made once per list and answer of the
 * Rust side, which must not change but for the marks, which no group reads.
 */
export function duplicateGroups(found: Found, tracks: Track[]): DuplicateGroup[] {
  const from = found.groups.map((g) => `${g.kind}:${g.ids.join(",")}`).join("|");
  const kept = made.get(tracks);
  if (kept?.from === from) return kept.groups;
  const groups = makeGroups(found, tracks);
  made.set(tracks, { from, groups });
  return groups;
}

function makeGroups(found: Found, tracks: Track[]): DuplicateGroup[] {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const groups: DuplicateGroup[] = [];
  const taken = new Set<number>();
  for (const g of found.groups) {
    const members = g.ids
      .map((id) => byId.get(id))
      .filter((t): t is Track => t?.status === "present");
    if (members.length < 2) continue;
    for (const t of members) taken.add(t.id);
    groups.push({ kind: g.kind, tracks: members, key: groupKey(members.map((t) => t.id)) });
  }
  for (const members of probableGroups(tracks, taken)) {
    groups.push({ kind: "probable", tracks: members, key: groupKey(members.map((t) => t.id)) });
  }
  return groups.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}

/** The tags a well kept track has. */
function tagsHeld(t: Track): number {
  return [t.artist, t.album, t.year, t.track, t.genre].filter((v) => v !== null && v !== "").length;
}

/** Whether all the tags a well kept track has are there. */
export function tagsComplete(t: Track): boolean {
  return tagsHeld(t) === 5;
}

/** Whether the file lies in its album's folder: the folder is named after it. */
function inAlbumFolder(t: Track): boolean {
  if (!t.album) return false;
  const folder = t.path.split("\\").slice(-2, -1)[0] ?? "";
  return searchText(folder).includes(searchText(t.album));
}

type Reason = "lossless" | "bitrate" | "tags" | "folder" | "first";

/** One criterion after another: the first that tells two tracks apart decides. */
const CRITERIA: [Reason, (t: Track) => number][] = [
  ["lossless", (t) => (isLossless(t) ? 1 : 0)],
  ["bitrate", (t) => t.bitrateKbps ?? 0],
  ["tags", tagsHeld],
  ["folder", (t) => (inAlbumFolder(t) ? 1 : 0)],
];

/**
 * The track to keep, and why: without loss before with loss, then the
 * higher bitrate, then the more complete tags, then the one in its album's
 * folder; else the first one found.
 */
export function keeperOf(tracks: Track[]): { track: Track; reason: Reason } {
  let best = tracks[0];
  let reason: Reason = "first";
  for (const t of tracks.slice(1)) {
    for (const [, value] of CRITERIA) {
      const difference = value(t) - value(best);
      if (difference !== 0) {
        if (difference > 0) best = t;
        break;
      }
    }
  }
  // Why it wins: the first criterion that sets it above another.
  for (const [name, value] of CRITERIA) {
    if (tracks.some((t) => value(t) < value(best))) {
      reason = name;
      break;
    }
  }
  return { track: best, reason };
}

/**
 * What tells the copies of a group apart (KAN-194), in the order shown:
 * their tags, then their files. `same`: how it is said once, of them all.
 */
const FACTS: {
  name: string;
  /** Words, which ask for room. */
  words?: boolean;
  of: (t: Track, libraryNames: Map<number, string>) => string;
  same?: (value: string) => string;
}[] = [
  { name: "Titre", words: true, of: (t) => t.title },
  { name: "Artiste", words: true, of: (t) => t.artist ?? "" },
  { name: "Album", words: true, of: (t) => t.album ?? "" },
  { name: "Année", of: (t) => String(t.year ?? "") },
  { name: "Piste", of: (t) => String(t.track ?? "") },
  { name: "Genre", words: true, of: (t) => t.genre ?? "" },
  { name: "Format", of: (t) => t.format, same: (v) => v },
  {
    name: "Débit",
    of: (t) => (t.bitrateKbps === null ? "" : `${String(t.bitrateKbps)} kb/s`),
    same: (v) => v,
  },
  { name: "Taille", of: (t) => formatSize(t.size), same: (v) => v },
  { name: "Durée", of: (t) => formatDuration(t.durationMs), same: (v) => v },
  {
    name: "Pochette",
    of: (t) => (t.hasCover ? "Oui" : "Non"),
    same: (v) => (v === "Oui" ? "avec pochette" : "sans pochette"),
  },
  {
    name: "Tags",
    of: (t) => (tagsComplete(t) ? "Complets" : "Incomplets"),
    same: (v) => `tags ${v.toLowerCase()}`,
  },
  { name: "Bibliothèque", words: true, of: (t, names) => names.get(t.libraryId) ?? "" },
];

export interface Comparison {
  /** What they have alike, said once: « FLAC », « 900 kb/s »… */
  same: string[];
  /** What differs, each with its value in every copy, in their order; « » where it has none. */
  apart: { name: string; words: boolean; values: string[] }[];
}

/** What the copies of a group have alike, and what tells them apart. */
export function compareCopies(tracks: Track[], libraryNames: Map<number, string>): Comparison {
  const same: string[] = [];
  const apart: Comparison["apart"] = [];
  for (const fact of FACTS) {
    const values = tracks.map((t) => fact.of(t, libraryNames));
    if (values.some((v) => v !== values[0]))
      apart.push({ name: fact.name, words: fact.words ?? false, values });
    else if (values[0] && fact.same) same.push(fact.same(values[0]));
  }
  return { same, apart };
}

/** A path in three: what it shares with the others' start, its own part, and their end. */
export interface PathApart {
  start: string;
  own: string;
  end: string;
}

/** Each path cut, folder by folder, where it differs from the group's others. */
export function pathsApart(paths: string[]): PathApart[] {
  const cut = paths.map((path) => path.split("\\"));
  const shortest = Math.min(...cut.map((names) => names.length));
  /** Windows' names are the same whatever their case. */
  const alike = (nameOf: (names: string[]) => string) =>
    new Set(cut.map((names) => nameOf(names).toLowerCase())).size === 1;
  let start = 0;
  while (start < shortest && alike((names) => names[start])) start += 1;
  let end = 0;
  while (end < shortest - start && alike((names) => names[names.length - 1 - end])) end += 1;
  return cut.map((names) => {
    const until = names.length - end;
    const join = (part: string[], last: boolean) =>
      part.map((name, i) => (last && i === part.length - 1 ? name : `${name}\\`)).join("");
    return {
      start: join(names.slice(0, start), start === names.length),
      own: join(names.slice(start, until), end === 0),
      end: join(names.slice(until), true),
    };
  });
}

export const KIND_TITLES: Record<DuplicateKind, string> = {
  identical: "Fichiers identiques",
  sound: "Même son, tags différents",
  probable: "Probablement le même morceau",
};

export const KIND_HINTS: Record<DuplicateKind, string> = {
  identical: "Le même fichier, copié : octet pour octet.",
  sound: "Le même son, avec d'autres tags ou une autre pochette.",
  probable:
    "Même titre, même artiste, durée à 2 s près, dans un autre format peut-être : " +
    "à écouter avant de choisir.",
};

const REASONS: Record<Reason, string> = {
  lossless: "sans perte",
  bitrate: "meilleur débit",
  tags: "tags plus complets",
  folder: "rangé dans le dossier de l'album",
  first: "le premier trouvé",
};

/** « Proposé : « So What » (FLAC), sans perte. » */
export function reasonText(track: Track, reason: Reason): string {
  return `Proposé : « ${track.title} » (${track.format}), ${REASONS[reason]}.`;
}

/** « 2 fichiers, 43,6 Mo en trop »: what a group folded says. */
export function groupText(tracks: Track[], kept: Track): string {
  const extra = tracks.reduce((sum, t) => sum + t.size, 0) - kept.size;
  return `${formatNumber(tracks.length)} fichiers, ${formatSize(extra)} en trop`;
}

/** What the confirmation says before sending files to the bin. */
export function trashQuestion(tracks: Track[]): string {
  const bytes = tracks.reduce((sum, t) => sum + t.size, 0);
  const files = tracks.length > 1 ? `${formatNumber(tracks.length)} fichiers` : "1 fichier";
  return `${files} à la corbeille de Windows, ${formatSize(bytes)} libérés.`;
}

const REFUSALS: Record<Refusal["code"], string> = {
  gone: "introuvable",
  changed: "modifié depuis sa lecture : relance l'analyse",
  outside: "hors de tes bibliothèques",
  trimmed:
    "un dossier ou son nom finit par un point ou une espace, que la corbeille de Windows ne suit pas : à supprimer à la main",
  online_only: "seulement sur OneDrive : Kanade ne pourrait pas le remettre",
  kept_gone: "le morceau gardé n'est plus là",
  failed: "refusé par Windows",
};

/** What a sending to the bin did, line by line; `titles` names the tracks. */
export function trashLines(report: TrashReport, titles: Map<number, string>): string[] {
  const lines: string[] = [];
  if (report.trashed > 0) {
    const files =
      report.trashed > 1 ? `${formatNumber(report.trashed)} fichiers envoyés` : "1 fichier envoyé";
    lines.push(`${files} à la corbeille, ${formatSize(report.freed)} libérés.`);
  }
  for (const { id, refusal } of report.refused) {
    const why =
      refusal.code === "failed"
        ? `${REFUSALS.failed} (${told(refusal.message)})`
        : REFUSALS[refusal.code];
    lines.push(`« ${titles.get(id) ?? `n° ${String(id)}`} » laissé : ${why}.`);
  }
  return lines;
}

/** What an undo did. */
export function restoreText(report: RestoreReport): string {
  const back =
    report.restored === 0
      ? "Aucun fichier remis"
      : report.restored > 1
        ? `${formatNumber(report.restored)} fichiers remis à leur place`
        : "1 fichier remis à sa place";
  const missing =
    report.missing === 0
      ? ""
      : report.missing > 1
        ? ` ; ${formatNumber(report.missing)} ne sont plus dans la corbeille`
        : " ; 1 n'est plus dans la corbeille";
  return `${back}${missing}.`;
}
