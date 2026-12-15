// The playlists by rule and the automatic playlists (KAN-57) of the fake
// backend, worked out from the sample tracks as library/rules.rs does: the
// preview and the component tests show the tracks a rule holds.
import { splitFeaturing } from "../lib/featuring";
import { namesOf } from "../lib/names";
import type { AutoKind, AutoList, Rule, RulePreview, RuleProblem } from "../lib/rules";
import { MAX_FOLDERS, MAX_LIMIT } from "../lib/rules";
import { byCode, collator, type TrackRow } from "../lib/tracks";

const DAY_MS = 86_400_000;
const MEGABYTE = 1024 * 1024;
const LOSSLESS = ["FLAC", "WAV", "AIFF", "APE", "WavPack"];
/** The present tracks: neither missing nor unreadable (rules.rs, `rule_tracks`). */
const PRESENT = 0;

/** Without case nor accents, as rules.rs compares texts. */
function fold(text: string | null): string {
  return (text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** A folder's names, without case, between « \ ». */
const folderKey = (folder: string) =>
  folder
    .split(/[\\/]/)
    .map((name) => name.trim())
    .filter(Boolean)
    .join("\\")
    .toLowerCase();

/** The names of a track's path under its library's root: its folders, then its file. */
function partsOf(row: TrackRow, roots: Map<number, string>): string[] {
  const root = roots.get(row[1]) ?? "";
  return row[4].slice(root.length + 1).split("\\");
}

/** The folder of a track, relative to its library's root. */
const folderOf = (row: TrackRow, roots: Map<number, string>) =>
  folderKey(partsOf(row, roots).slice(0, -1).join("\\"));

/** Which of the rule's folders holds the track: the first that does, else -1. */
function followed(rule: Rule, row: TrackRow, roots: Map<number, string>): number {
  const at = folderOf(row, roots);
  return (rule.folders ?? []).findIndex(({ library, folder }) => {
    const wanted = folderKey(folder);
    return (
      (library === undefined || row[1] === library) &&
      (at === wanted || at.startsWith(`${wanted}\\`))
    );
  });
}

/** Two paths of a library as « Lire » of the folders' view plays them. */
function byPath(a: string[], b: string[]): number {
  let i = 0;
  while (i < a.length - 1 && i < b.length - 1 && a[i].toLowerCase() === b[i].toLowerCase()) i += 1;
  // A file right here goes before the folders beside it.
  const inside = Number(a.length - 1 > i) - Number(b.length - 1 > i);
  // « Été » and « Ete » sort alike: told apart, never mixed.
  return inside || collator.compare(a[i], b[i]) || byCode(a[i].toLowerCase(), b[i].toLowerCase());
}

function within(value: number, from: number | undefined, to: number | undefined): boolean {
  return (!from || value >= from) && (!to || value <= to);
}

function meets(rule: Rule, row: TrackRow, roots: Map<number, string>, now: number): boolean {
  if (rule.genre) {
    const wanted = fold(rule.genre);
    if (!namesOf(row[12]).some((g) => fold(g) === wanted)) return false;
  }
  if (rule.artist) {
    const wanted = fold(rule.artist);
    // Each of them, with or without its guest, or the whole tag.
    const names = [row[6], row[7]].flatMap((tag) => [
      tag,
      ...namesOf(tag).flatMap((name) => {
        const { main, guest } = splitFeaturing(name);
        return [name, main, guest];
      }),
    ]);
    if (!names.some((name) => fold(name) === wanted)) return false;
  }
  if ((rule.yearFrom || rule.yearTo) && !(row[11] && within(row[11], rule.yearFrom, rule.yearTo))) {
    return false;
  }
  if (rule.minSeconds || rule.maxSeconds) {
    const seconds = row[14] === null ? 0 : Math.floor(row[14] / 1000);
    if (!seconds || !within(seconds, rule.minSeconds, rule.maxSeconds)) return false;
  }
  if (rule.formats && !rule.formats.some((f) => f.toLowerCase() === row[13].toLowerCase())) {
    return false;
  }
  const lossless = row[27] ?? LOSSLESS.includes(row[13]);
  if (rule.lossless !== undefined && lossless !== rule.lossless) return false;
  if (rule.library !== undefined && row[1] !== rule.library) return false;
  if (rule.folders?.length && followed(rule, row, roots) < 0) return false;
  if (rule.minRating && row[22] < rule.minRating) return false;
  if (!within(row[30], rule.minPlays, undefined)) return false;
  if (rule.maxPlays !== undefined && row[30] > rule.maxPlays) return false;
  return !rule.addedDays || (row[17] !== null && row[17] >= now - rule.addedDays * DAY_MS);
}

/** Numbers unknown last, as rules.rs orders a library. */
const known = (n: number | null) => n ?? Number.MAX_SAFE_INTEGER;

/** The same draw for a seed and an id, until the seed changes. */
function draw(seed: number, id: number): number {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(id, 0xc2b2ae35);
  x ^= x >>> 16;
  return Math.imul(x, 0x27d4eb2f) >>> 0;
}

const byTitle = (a: TrackRow, b: TrackRow) => fold(a[5]).localeCompare(fold(b[5]));

function ordered(rule: Rule, rows: TrackRow[], roots: Map<number, string>): TrackRow[] {
  const sorted = [...rows];
  switch (rule.order) {
    case "library":
      return sorted.sort(
        (a, b) =>
          fold(a[7] ?? a[6]).localeCompare(fold(b[7] ?? b[6])) ||
          fold(a[8]).localeCompare(fold(b[8])) ||
          known(a[10]) - known(b[10]) ||
          known(a[9]) - known(b[9]) ||
          byTitle(a, b),
      );
    case "random":
      return sorted.sort((a, b) => draw(rule.seed ?? 0, a[0]) - draw(rule.seed ?? 0, b[0]));
    case "added":
      return sorted.sort((a, b) => Number(b[17]) - Number(a[17]) || byTitle(a, b));
    case "rating":
      return sorted.sort((a, b) => b[22] - a[22] || b[30] - a[30] || byTitle(a, b));
    case "folder":
      return sorted.sort(
        (a, b) =>
          followed(rule, a, roots) - followed(rule, b, roots) ||
          a[1] - b[1] ||
          byPath(partsOf(a, roots), partsOf(b, roots)),
      );
  }
}

function limited(rule: Rule, rows: TrackRow[]): TrackRow[] {
  const { limit } = rule;
  if (!limit) return rows;
  if (limit.unit === "tracks") return rows.slice(0, limit.value);
  const most = limit.unit === "minutes" ? limit.value * 60_000 : limit.value * MEGABYTE;
  const weight = (row: TrackRow) => (limit.unit === "minutes" ? (row[14] ?? 0) : row[16]);
  let sum = 0;
  const kept: TrackRow[] = [];
  for (const row of rows) {
    sum += weight(row);
    if (sum > most) break;
    kept.push(row);
  }
  return kept;
}

/** The rows a rule holds, in its order, up to its limit. */
export function selectRows(
  rule: Rule,
  rows: TrackRow[],
  roots: Map<number, string>,
  now: number,
): TrackRow[] {
  const met = rows.filter((row) => row[2] === PRESENT && meets(rule, row, roots, now));
  return limited(rule, ordered(rule, met, roots));
}

export function preview(
  rule: Rule,
  rows: TrackRow[],
  roots: Map<number, string>,
  now: number,
): RulePreview {
  const held = selectRows(rule, rows, roots, now);
  return {
    tracks: held.length,
    durationMs: held.reduce((sum, row) => sum + (row[14] ?? 0), 0),
    size: held.reduce((sum, row) => sum + row[16], 0),
  };
}

/** Why rules.rs would refuse a rule; null when it keeps it. */
export function problemOf(rule: Rule, libraries: number[]): RuleProblem | null {
  const reversed = (from = 0, to = 0) => from > 0 && to > 0 && from > to;
  if (
    reversed(rule.yearFrom, rule.yearTo) ||
    reversed(rule.minSeconds, rule.maxSeconds) ||
    (rule.maxPlays !== undefined && (rule.minPlays ?? 0) > rule.maxPlays)
  ) {
    return "range";
  }
  if ((rule.minRating ?? 0) > 5) return "rating";
  if (rule.limit && (rule.limit.value < 1 || rule.limit.value > MAX_LIMIT)) return "limit";
  const said = Object.keys(rule).filter((k) => !["order", "limit", "seed"].includes(k));
  if (said.length === 0 && !rule.limit) return "empty";
  if ((rule.folders?.length ?? 0) > MAX_FOLDERS) return "folders";
  const named = [rule.library, ...(rule.folders ?? []).map((f) => f.library)];
  if (named.some((id) => id !== undefined && !libraries.includes(id))) return "library";
  return null;
}

const NAMES: Record<AutoKind, (size: number) => string> = {
  recent: () => "Ajouts récents",
  top: (size) => `Top ${String(size)}`,
  recentlyPlayed: () => "Écoutés récemment",
  neverPlayed: () => "Jamais écoutés",
  leastPlayed: () => "Les moins écoutés",
  rediscover: () => "Redécouvertes",
  bestRated: () => "Mieux notés",
};

/** The automatic playlists of rules.rs, in its order; a date unknown counts as 0. */
export function automatic(rows: TrackRow[], size: number, now: number): AutoList[] {
  const present = rows.filter((row) => row[2] === PRESENT);
  const forgotten = now - 30 * DAY_MS;
  const lists: [AutoKind, TrackRow[], (a: TrackRow, b: TrackRow) => number][] = [
    ["recent", present.filter((r) => r[17] !== null), (a, b) => Number(b[17]) - Number(a[17])],
    [
      "top",
      present.filter((r) => r[30] > 0),
      (a, b) => b[30] - a[30] || Number(b[31]) - Number(a[31]),
    ],
    [
      "recentlyPlayed",
      present.filter((r) => r[31] !== null),
      (a, b) => Number(b[31]) - Number(a[31]),
    ],
    ["neverPlayed", present.filter((r) => r[30] === 0), (a, b) => Number(b[17]) - Number(a[17])],
    [
      "leastPlayed",
      present.filter((r) => r[30] > 0),
      (a, b) => a[30] - b[30] || Number(a[31]) - Number(b[31]),
    ],
    [
      "rediscover",
      present.filter((r) => r[21] && Number(r[31]) <= forgotten),
      (a, b) => Number(a[31]) - Number(b[31]),
    ],
    ["bestRated", present.filter((r) => r[22] > 0), (a, b) => b[22] - a[22] || b[30] - a[30]],
  ];
  return lists.map(([kind, held, order]) => ({
    kind,
    name: NAMES[kind](size),
    tracks: held
      .sort((a, b) => order(a, b) || byTitle(a, b))
      .slice(0, size)
      .map((row) => row[0]),
  }));
}
