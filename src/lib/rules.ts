// Playlists by rule and automatic playlists (KAN-57): the rule as the Rust
// side keeps it (library/rules.rs), the form that edits it, and the words
// that say it. The Rust side works out the tracks of a rule: the
// interface never evaluates one, it shows what comes back.
import { formatDuration } from "./format";
import { parseTime } from "./keys";
import { count, formatNumber } from "./libraries";
import { MAX_RATING } from "./marks";
import { formatSize, formatTotalDuration } from "./tracks";

export type Order = "library" | "random" | "added" | "rating" | "folder";
export type LimitUnit = "tracks" | "minutes" | "megabytes";

interface Limit {
  unit: LimitUnit;
  value: number;
}

/** A folder a rule follows, with all those under it (KAN-129). */
export interface RuleFolder {
  /** Its library; any library's when left out. */
  library?: number;
  /** Its names from its library's root, « / » between them: compared, never opened. */
  folder: string;
}

/**
 * A rule as rules.rs sends it: a condition left out is none. Ongaku's
 * words (genre, years, durations, folder), then Kanade's.
 */
export interface Rule {
  genre?: string;
  artist?: string;
  yearFrom?: number;
  yearTo?: number;
  minSeconds?: number;
  maxSeconds?: number;
  formats?: string[];
  lossless?: boolean;
  library?: number;
  /** In one of these folders. */
  folders?: RuleFolder[];
  minRating?: number;
  minPlays?: number;
  /** 0 for the tracks never played. */
  maxPlays?: number;
  addedDays?: number;
  order: Order;
  limit?: Limit;
  /** What « Au hasard » draws from: another one reshuffles. */
  seed?: number;
}

/** Why the Rust side refused a rule (`invalid_rule`). */
export type RuleProblem = "empty" | "range" | "limit" | "rating" | "library" | "folders";

/** What a rule holds now, in all (`playlist_rule_preview`). */
export interface RulePreview {
  tracks: number;
  durationMs: number;
  size: number;
}

export type AutoKind =
  "recent" | "top" | "recentlyPlayed" | "neverPlayed" | "leastPlayed" | "rediscover" | "bestRated";

/** An automatic playlist: its tracks worked out each time the playlists are read. */
export interface AutoList {
  kind: AutoKind;
  name: string;
  tracks: number[];
}

/** The folders a rule may follow (rules.rs). */
export const MAX_FOLDERS = 100;
/** The largest limit, whatever its unit (rules.rs). */
export const MAX_LIMIT = 1_000_000;
/** The sizes of the automatic playlists, as Ongaku offers them (rules.rs). */
export const AUTO_SIZES = [25, 50, 100, 200];
/** The seeds of « Au hasard »: a u32 on the Rust side. */
const SEEDS = 2 ** 32;

/** A new seed: another order for « Au hasard ». */
export function newSeed(random: () => number = Math.random): number {
  return 1 + Math.floor(random() * (SEEDS - 1));
}

export const ORDERS: { id: Order; label: string }[] = [
  { id: "library", label: "Par artiste, album et piste" },
  { id: "random", label: "Au hasard" },
  { id: "added", label: "Les derniers ajoutés d'abord" },
  { id: "rating", label: "Les mieux notés d'abord" },
  { id: "folder", label: "Comme dans les dossiers" },
];

/** The limit's units in the form: those of the Rust side, and hours and Go. */
export type FormUnit = "tracks" | "minutes" | "hours" | "megabytes" | "gigabytes";

export const FORM_UNITS: { id: FormUnit; label: string; unit: LimitUnit; times: number }[] = [
  { id: "tracks", label: "morceaux", unit: "tracks", times: 1 },
  { id: "minutes", label: "minutes", unit: "minutes", times: 1 },
  { id: "hours", label: "heures", unit: "minutes", times: 60 },
  { id: "megabytes", label: "Mo", unit: "megabytes", times: 1 },
  { id: "gigabytes", label: "Go", unit: "megabytes", times: 1024 },
];

/** How the form says the plays: any, never, at least or at most so many. */
export type PlaysChoice = "" | "never" | "atLeast" | "atMost";

/** A folder of the form: its library's id ("" for any), its text as typed. */
export interface FolderRow {
  library: string;
  folder: string;
}

const NO_FOLDER: FolderRow = { library: "", folder: "" };

/** The rule as the form edits it: what is typed, as typed. */
export interface RuleForm {
  genre: string;
  artist: string;
  yearFrom: string;
  yearTo: string;
  /** « 2:30 », or seconds. */
  minLength: string;
  maxLength: string;
  formats: string[];
  lossless: "" | "yes" | "no";
  /** A library's id; "" for any. */
  library: string;
  /** One at least, blank when the rule follows none. */
  folders: FolderRow[];
  minRating: number;
  plays: PlaysChoice;
  playsCount: string;
  addedDays: string;
  order: Order;
  limited: boolean;
  limitValue: string;
  limitUnit: FormUnit;
  seed: number;
}

/** A new rule's form: nothing chosen, at most 50 tracks offered. */
export const EMPTY_FORM: RuleForm = {
  genre: "",
  artist: "",
  yearFrom: "",
  yearTo: "",
  minLength: "",
  maxLength: "",
  formats: [],
  lossless: "",
  library: "",
  folders: [NO_FOLDER],
  minRating: 0,
  plays: "",
  playsCount: "",
  addedDays: "",
  order: "library",
  limited: false,
  limitValue: "50",
  limitUnit: "tracks",
  seed: 0,
};

const shown = (n: number | undefined) => (n ? String(n) : "");

/** The limit in the largest unit of the form that says it whole. */
function formLimit(limit: Limit): { value: number; unit: FormUnit } {
  const larger = FORM_UNITS.find(
    (u) => u.unit === limit.unit && u.times > 1 && limit.value % u.times === 0,
  );
  const unit = larger ?? FORM_UNITS.find((u) => u.unit === limit.unit && u.times === 1);
  // Every Rust unit has its own entry in FORM_UNITS.
  const chosen = unit as (typeof FORM_UNITS)[number];
  return { value: limit.value / chosen.times, unit: chosen.id };
}

function playsOf(rule: Rule): { plays: PlaysChoice; playsCount: string } {
  if (rule.maxPlays === 0) return { plays: "never", playsCount: "" };
  // Both bounds never come from this form: the lower one is kept.
  if (rule.minPlays) return { plays: "atLeast", playsCount: String(rule.minPlays) };
  if (rule.maxPlays !== undefined) return { plays: "atMost", playsCount: String(rule.maxPlays) };
  return { plays: "", playsCount: "" };
}

/** The form of a rule kept. */
export function formOf(rule: Rule): RuleForm {
  const limit = rule.limit ? formLimit(rule.limit) : null;
  return {
    genre: rule.genre ?? "",
    artist: rule.artist ?? "",
    yearFrom: shown(rule.yearFrom),
    yearTo: shown(rule.yearTo),
    minLength: rule.minSeconds ? formatDuration(rule.minSeconds) : "",
    maxLength: rule.maxSeconds ? formatDuration(rule.maxSeconds) : "",
    formats: rule.formats ?? [],
    lossless: rule.lossless === undefined ? "" : rule.lossless ? "yes" : "no",
    library: rule.library === undefined ? "" : String(rule.library),
    folders: rule.folders?.map((f) => ({ library: shown(f.library), folder: f.folder })) ?? [
      NO_FOLDER,
    ],
    minRating: rule.minRating ?? 0,
    ...playsOf(rule),
    addedDays: shown(rule.addedDays),
    order: rule.order,
    limited: limit !== null,
    limitValue: limit ? String(limit.value) : EMPTY_FORM.limitValue,
    limitUnit: limit ? limit.unit : EMPTY_FORM.limitUnit,
    seed: rule.seed ?? 0,
  };
}

/** A whole number typed, 0 when empty; null when it is none. */
function whole(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  return /^\d{1,7}$/.test(trimmed) ? Number(trimmed) : null;
}

/** A duration typed (« 3:30 », « 210 »), in seconds; 0 when empty, null when not understood. */
function seconds(text: string): number | null {
  if (text.trim() === "") return 0;
  const ms = parseTime(text);
  return ms === null ? null : ms / 1000;
}

const reversed = (from: number, to: number) => from > 0 && to > 0 && from > to;

/** The rule a form gives, or why it gives none. */
export function ruleOf(form: RuleForm): { rule: Rule } | { problem: string } {
  const yearFrom = whole(form.yearFrom);
  const yearTo = whole(form.yearTo);
  if (yearFrom === null || yearTo === null) return { problem: "Une année s'écrit en chiffres." };
  if (reversed(yearFrom, yearTo)) return { problem: "La première année est après la dernière." };
  const minSeconds = seconds(form.minLength);
  const maxSeconds = seconds(form.maxLength);
  if (minSeconds === null || maxSeconds === null) {
    return { problem: "Une durée s'écrit 3:30, ou en secondes (210)." };
  }
  if (reversed(minSeconds, maxSeconds)) {
    return { problem: "La durée minimale dépasse la durée maximale." };
  }
  const counted = form.plays === "atLeast" || form.plays === "atMost";
  const plays = counted ? whole(form.playsCount) : 0;
  if (plays === null) return { problem: "Un nombre d'écoutes s'écrit en chiffres." };
  const rows = form.folders.map((row) => ({ ...row, folder: row.folder.trim() }));
  if (rows.some((row) => row.folder === "" && row.library !== "")) {
    return { problem: "Écris le dossier à suivre dans cette bibliothèque, ou retire sa ligne." };
  }
  const addedDays = whole(form.addedDays);
  if (addedDays === null) return { problem: "Un nombre de jours s'écrit en chiffres." };
  const rule: Rule = { order: form.order };
  const text = (value: string) => value.trim() || undefined;
  rule.genre = text(form.genre);
  rule.artist = text(form.artist);
  rule.yearFrom = yearFrom || undefined;
  rule.yearTo = yearTo || undefined;
  rule.minSeconds = minSeconds || undefined;
  rule.maxSeconds = maxSeconds || undefined;
  if (form.formats.length > 0) rule.formats = form.formats;
  if (form.lossless !== "") rule.lossless = form.lossless === "yes";
  if (form.library !== "") rule.library = Number(form.library);
  const folders = rows
    .filter((row) => row.folder !== "")
    .map(({ library, folder }) => (library ? { library: Number(library), folder } : { folder }));
  if (folders.length > 0) rule.folders = folders;
  rule.minRating = form.minRating || undefined;
  if (form.plays === "never") rule.maxPlays = 0;
  if (form.plays === "atLeast") rule.minPlays = plays || undefined;
  if (form.plays === "atMost") rule.maxPlays = plays;
  rule.addedDays = addedDays || undefined;
  if (form.limited) {
    const unit = FORM_UNITS.find((u) => u.id === form.limitUnit) ?? FORM_UNITS[0];
    const value = (whole(form.limitValue) ?? 0) * unit.times;
    if (value < 1 || value > MAX_LIMIT) {
      return { problem: "La limite s'écrit en chiffres, à partir de 1." };
    }
    rule.limit = { unit: unit.unit, value };
  }
  if (form.order === "random" && form.seed > 0) rule.seed = form.seed;
  // Left out rather than undefined: the rule sent is the rule kept.
  const kept = Object.fromEntries(
    Object.entries(rule).filter(([, value]) => value !== undefined),
  ) as unknown as Rule;
  if (!hasCondition(kept) && !kept.limit) {
    return {
      problem:
        "Choisis au moins une condition ou une limite : sans elles, la liste prendrait toute la musique.",
    };
  }
  return { rule: kept };
}

function hasCondition(rule: Rule): boolean {
  return conditions(rule, () => undefined).length > 0;
}

/** What the Rust side's refusal of a rule means. */
export function problemText(problem: RuleProblem): string {
  switch (problem) {
    case "empty":
      return "Cette règle n'a ni condition ni limite : elle prendrait toute la musique.";
    case "range":
      return "Un début est après sa fin (années, durées ou écoutes).";
    case "limit":
      return `Une limite va de 1 à ${formatNumber(MAX_LIMIT)}.`;
    case "rating":
      return `Une note va de 0 à ${String(MAX_RATING)} étoiles.`;
    case "library":
      return "Cette bibliothèque n'existe plus : choisis-en une autre.";
    case "folders":
      return `Une liste suit ${String(MAX_FOLDERS)} dossiers au plus.`;
  }
}

function years(from: number | undefined, to: number | undefined): string | null {
  if (from && to) {
    if (from === to) return `de ${String(from)}`;
    if (from % 10 === 0 && to === from + 9) return `des années ${String(from)}`;
    return `de ${String(from)} à ${String(to)}`;
  }
  if (from) return `de ${String(from)} ou après`;
  if (to) return `de ${String(to)} ou avant`;
  return null;
}

function lengths(min: number | undefined, max: number | undefined): string | null {
  if (min && max) return `durée de ${formatDuration(min)} à ${formatDuration(max)}`;
  if (min) return `durée de ${formatDuration(min)} ou plus`;
  if (max) return `durée de ${formatDuration(max)} ou moins`;
  return null;
}

function plays(min: number | undefined, max: number | undefined): string | null {
  if (max === 0) return "jamais écoutés";
  if (min && max !== undefined)
    return `écoutés de ${formatNumber(min)} à ${count(max, "fois", "fois")}`;
  if (min) return `écoutés au moins ${count(min, "fois", "fois")}`;
  if (max !== undefined) return `écoutés au plus ${count(max, "fois", "fois")}`;
  return null;
}

/** Folders that the summary names; past them, only their count. */
const NAMED_FOLDERS = 3;

/** « dossiers « Rock/Live » (Musique) ou « Jazz » (Musique) ». */
function foldersText(
  folders: RuleFolder[],
  libraryName: (id: number) => string | undefined,
): string {
  const said = folders.slice(0, NAMED_FOLDERS).map(({ library, folder }) => {
    const where =
      library === undefined ? "" : ` (${libraryName(library) ?? "bibliothèque retirée depuis"})`;
    return `« ${folder} »${where}`;
  });
  const more = folders.length - said.length;
  if (more > 0) said.push(more > 1 ? `${formatNumber(more)} autres` : "un autre");
  return `${folders.length > 1 ? "dossiers" : "dossier"} ${said.join(" ou ")}`;
}

/** Each condition of a rule, in words; `libraryName` names a library by its id. */
function conditions(rule: Rule, libraryName: (id: number) => string | undefined): string[] {
  const said = [
    rule.genre && `genre « ${rule.genre} »`,
    rule.artist && `artiste « ${rule.artist} »`,
    years(rule.yearFrom, rule.yearTo),
    lengths(rule.minSeconds, rule.maxSeconds),
    rule.formats?.length && rule.formats.join(" ou "),
    rule.lossless !== undefined && (rule.lossless ? "sans perte" : "avec perte"),
    rule.library !== undefined &&
      `bibliothèque « ${libraryName(rule.library) ?? "retirée depuis"} »`,
    rule.folders?.length && foldersText(rule.folders, libraryName),
    rule.minRating && `${count(rule.minRating, "étoile", "étoiles")} ou plus`,
    plays(rule.minPlays, rule.maxPlays),
    rule.addedDays && `ajoutés depuis ${count(rule.addedDays, "jour", "jours")}`,
  ];
  return said.filter((s): s is string => typeof s === "string" && s !== "");
}

const ORDER_WORDS: Record<Order, string> = {
  library: "par artiste, album et piste",
  random: "au hasard",
  added: "les derniers ajoutés d'abord",
  rating: "les mieux notés d'abord",
  folder: "comme dans les dossiers",
};

function limitText(limit: Limit): string {
  const { value, unit } = formLimit(limit);
  const amount = {
    tracks: () => count(value, "morceau", "morceaux"),
    minutes: () => `${formatNumber(value)} min`,
    hours: () => `${formatNumber(value)} h`,
    megabytes: () => `${formatNumber(value)} Mo`,
    gigabytes: () => `${formatNumber(value)} Go`,
  }[unit]();
  return `${amount} au plus`;
}

/**
 * A rule in a line: « Genre « Rock » · des années 1990 · au hasard · 50
 * morceaux au plus ».
 */
export function ruleSummary(rule: Rule, libraryName: (id: number) => string | undefined): string {
  const said = conditions(rule, libraryName);
  const parts = [said.length > 0 ? said.join(", ") : "tous les morceaux", ORDER_WORDS[rule.order]];
  if (rule.limit) parts.push(limitText(rule.limit));
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** What a rule holds now: « 120 morceaux · 7 h 32 min · 1,2 Go ». */
export function previewText(preview: RulePreview): string {
  if (preview.tracks === 0) return "Aucun morceau ne répond à cette règle pour l'instant.";
  return [
    count(preview.tracks, "morceau", "morceaux"),
    formatTotalDuration(preview.durationMs),
    formatSize(preview.size),
  ].join(" · ");
}

/** What each automatic playlist holds. */
export const AUTO_TEXTS: Record<AutoKind, string> = {
  recent: "Les derniers morceaux arrivés dans tes bibliothèques.",
  top: "Les morceaux les plus écoutés avec le lecteur de Kanade.",
  recentlyPlayed: "Les derniers morceaux écoutés avec le lecteur de Kanade.",
  neverPlayed:
    "Les morceaux jamais écoutés avec le lecteur de Kanade, les derniers arrivés d'abord.",
  leastPlayed: "Les morceaux écoutés le moins souvent.",
  rediscover: "Tes favoris pas écoutés depuis 30 jours, les plus oubliés d'abord.",
  bestRated: "Les morceaux les mieux notés, puis les plus écoutés.",
};

/** The decades of these years, the latest first: 1990 for the 90s. */
export function decades(years: (number | null)[]): number[] {
  const found = new Set<number>();
  for (const year of years) if (year && year > 0) found.add(Math.floor(year / 10) * 10);
  return [...found].sort((a, b) => b - a);
}
