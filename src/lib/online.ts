// « Chercher les tags en ligne » (KAN-30): the editions MusicBrainz knows
// of an album, compared with the files on the Rust side (library/lookup.rs),
// and what writing one would change. The interface names an edition by its
// identifier and the fields to write: never a value. The same editions
// give the covers found online (KAN-69, CoverWindow).
import { invoke } from "@tauri-apps/api/core";
import { count, formatNumber, type Settings } from "./libraries";
import type { TagField } from "./tags";

/** An edition, as the Rust side lists it: best first. */
export interface EditionSummary {
  id: string;
  title: string;
  artist: string;
  /** « 1969 », « 1969-09 » or « 1969-09-26 ». */
  date: string | null;
  country: string | null;
  /** « Official », « Promotion », « Bootleg »… */
  status: string | null;
  formats: string[];
  discs: number;
  tracks: number;
  /** The files it has a track for, out of `files`. */
  matched: number;
  files: number;
  lengthGapMs: number | null;
  /** The release the files already name. */
  known: boolean;
  /** The images Cover Art Archive has of it (KAN-69). */
  covers: number;
}

/** A file's fields, as Kanade read them or as an edition would write them. */
export interface Shown {
  title: string | null;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  year: number | null;
  track: number | null;
  trackTotal: number | null;
  disc: number | null;
  discTotal: number | null;
}

export interface PreviewRow {
  id: number;
  before: Shown;
  /** null: no track of the edition for this file, which stays as it is. */
  after: Shown | null;
}

/** The editor's fields an edition writes: all but the genre. */
export type OnlineField = Exclude<TagField, "genre">;

export const ONLINE_FIELDS: { field: OnlineField; label: string }[] = [
  { field: "title", label: "Titre" },
  { field: "artist", label: "Artiste" },
  { field: "album", label: "Album" },
  { field: "albumArtist", label: "Artiste de l'album" },
  { field: "year", label: "Année" },
  { field: "track", label: "Piste" },
  { field: "disc", label: "Disque" },
];

/** What MusicBrainz and Cover Art Archive receive, said before the first search and in Réglages. */
export const ONLINE_EXPLANATION =
  "Kanade envoie à MusicBrainz (musicbrainz.org) le titre de l'album et le nom de son " +
  "artiste, ou l'identifiant MusicBrainz que les fichiers portent déjà. Pour une pochette, " +
  "Cover Art Archive (coverartarchive.org) reçoit l'identifiant de l'édition, et ses images " +
  "viennent d'Internet Archive (archive.org). Comme tout site web, ils voient aussi l'adresse " +
  "IP de ce PC. Rien d'autre ne part : les titres et les durées des morceaux sont comparés " +
  "ici, et rien n'est écrit avant que tu choisisses l'édition et ce qu'elle donne.";

/** Turns the search online on (Réglages › Recherche en ligne), the other settings kept. */
export async function turnOnlineOn(): Promise<void> {
  const settings = await invoke<Settings>("settings_get");
  await invoke("settings_set", { settings: { ...settings, onlineLookup: true } });
}

/** « 3 images ». */
export function coversText(edition: EditionSummary): string {
  return count(edition.covers, "image", "images");
}

/** Ticked at first: every field, the disc only for an album of several. */
export function firstFields(edition: EditionSummary): OnlineField[] {
  return ONLINE_FIELDS.map((f) => f.field).filter((f) => f !== "disc" || edition.discs > 1);
}

const STATUSES: Record<string, string> = {
  Official: "officielle",
  Promotion: "promotionnelle",
  Bootleg: "pirate",
  "Pseudo-Release": "traduction",
};

/** « 1969-09-26 · GB · CD · 2 disques · 17 pistes · pirate ». */
export function editionFacts(edition: EditionSummary): string {
  const status = edition.status === null ? null : (STATUSES[edition.status] ?? edition.status);
  return [
    edition.date,
    edition.country,
    edition.formats.join(", ") || null,
    edition.discs > 1 ? `${formatNumber(edition.discs)} disques` : null,
    count(edition.tracks, "piste", "pistes"),
    status === "officielle" ? null : status,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** « 12 morceaux sur 12 trouvés », « 1 morceau sur 3 trouvé ». */
export function matchText(edition: EditionSummary): string {
  const found = edition.matched > 1 ? "trouvés" : "trouvé";
  return `${count(edition.matched, "morceau", "morceaux")} sur ${formatNumber(edition.files)} ${found}`;
}

/** A field as the preview shows it: « 3/12 » for a track, empty for none. */
export function fieldText(shown: Shown, field: OnlineField): string {
  const numbered = (n: number | null, total: number | null) =>
    n === null ? "" : total === null ? String(n) : `${String(n)}/${String(total)}`;
  switch (field) {
    case "track":
      return numbered(shown.track, shown.trackTotal);
    case "disc":
      return numbered(shown.disc, shown.discTotal);
    case "year":
      return shown.year === null ? "" : String(shown.year);
    default:
      return shown[field] ?? "";
  }
}

/** Whether writing `field` changes the file: the totals count. */
export function changes(row: PreviewRow, field: OnlineField): boolean {
  return row.after !== null && fieldText(row.before, field) !== fieldText(row.after, field);
}

/** What « Écrire les tags » would do, in words. */
export function previewText(rows: PreviewRow[], fields: OnlineField[]): string {
  const matched = rows.filter((r) => r.after !== null).length;
  const changed = rows.filter((r) => fields.some((f) => changes(r, f))).length;
  const left = rows.length - matched;
  const parts = [
    changed === 0
      ? "Aucun champ coché ne change."
      : `${count(changed, "fichier change", "fichiers changent")} avec les champs cochés.`,
    `Les identifiants MusicBrainz s'ajoutent à ${count(matched, "fichier trouvé", "fichiers trouvés")}.`,
  ];
  if (left > 0) {
    parts.push(
      `${count(left, "morceau", "morceaux")} sans piste dans cette édition ${left > 1 ? "restent tels quels" : "reste tel quel"}.`,
    );
  }
  return parts.join(" ");
}
