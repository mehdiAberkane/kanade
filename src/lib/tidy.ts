// Tidying the files after their tags (KAN-29): the template's fields, what
// the preview and the report say. The Rust side reads the template, plans
// the moves from the tracks' ids and moves the files (tidy.rs): the
// interface never gives a path.
import { count } from "./libraries";
import { told } from "./windowsError";

/** The fields a template can hold, as the user types them (naming.rs). */
export const TEMPLATE_FIELDS = [
  { token: "{artiste de l'album}", label: "Artiste de l'album" },
  { token: "{artiste}", label: "Artiste" },
  { token: "{album}", label: "Album" },
  { token: "{année}", label: "Année" },
  { token: "{disque}", label: "Disque" },
  { token: "{piste}", label: "Piste" },
  { token: "{titre}", label: "Titre" },
  { token: "{genre}", label: "Genre" },
  { token: "{format}", label: "Format" },
  { token: "{nom du fichier}", label: "Nom du fichier" },
] as const;

/** The event of a tidying's progress (commands.rs). */
export const TIDY_PROGRESS = "tidy-progress";

export interface TidyProgress {
  done: number;
  total: number;
}

/** Why a file stays where it is. */
export type Left =
  | {
      reason:
        | "collision"
        | "exists"
        | "gone"
        | "damaged"
        | "changed"
        | "in_use"
        | "outside"
        | "link"
        | "album_left";
    }
  | { reason: "failed"; message: string };

/** A move of the preview: paths under the library's folder. */
export interface PreviewMove {
  /** The track; null for a neighbour (a cover, lyrics…). */
  id: number | null;
  library: string;
  from: string;
  to: string;
  left: Left | null;
}

export interface TidyPreview {
  moves: PreviewMove[];
  /** Tracks already where the template puts them: not listed. */
  unchanged: number;
}

type TidyLeft = Left & { id: number | null; name: string };

export interface TidyReport {
  /** Tracks moved, or put back. */
  moved: number;
  /** Other files that followed them. */
  neighbours: number;
  unchanged: number;
  left: TidyLeft[];
  moreLeft: number;
  foldersRemoved: number;
  cancelled: boolean;
}

/** The tidying an undo would undo. */
export interface TidyChange {
  id: number;
  doneMs: number;
  files: number;
}

export interface TidyState {
  /** The template last used, or the one proposed first. */
  template: string;
  templates: string[];
  last: TidyChange | null;
}

/** Why the Rust side cannot use a template (naming.rs). */
export type TemplateProblem =
  | { problem: "unknown_field"; name: string }
  | { problem: "unbalanced" | "no_file_name" | "no_title" };

export function templateProblemText(problem: TemplateProblem): string {
  switch (problem.problem) {
    case "unknown_field":
      return `« {${problem.name}} » n'est pas un champ : choisis-en un ci-dessous.`;
    case "unbalanced":
      return "Une accolade { } ou un crochet [ ] n'est pas fermé.";
    case "no_file_name":
      return "Le modèle doit finir par le nom du fichier, après le dernier \\.";
    case "no_title":
      return "Le nom du fichier doit contenir {titre}, {piste} ou {nom du fichier} : sinon les morceaux d'un album auraient tous le même nom.";
  }
}

/** Why a file stays; `undo`, when a tidying is put back. */
export function leftText(left: Left, undo = false): string {
  switch (left.reason) {
    case "collision":
      return "un autre fichier irait au même nom";
    case "exists":
      return "un fichier porte déjà ce nom";
    case "gone":
      return "fichier introuvable";
    case "damaged":
      return "fichier illisible : ses tags ne sont peut-être pas les siens";
    case "changed":
      return "modifié ailleurs depuis que Kanade l'a lu : relis la bibliothèque";
    case "in_use":
      return "ouvert par un autre programme : ferme-le et réessaie";
    case "outside":
      // Put back, a file of a library removed since (KAN-83).
      return undo
        ? "hors des bibliothèques suivies : ajoute de nouveau son dossier, puis réessaie"
        : "il sortirait du dossier de sa bibliothèque";
    case "link":
      return "un dossier du chemin est un lien ou une jonction, qui mènerait hors de sa bibliothèque";
    case "album_left":
      return "reste avec les morceaux de son album qui n'ont pas bougé";
    case "failed":
      return `Windows a refusé, fichier laissé en place (${told(left.message)})`;
  }
}

/** What the preview says: what moves, what stays, what is already tidy. */
export function previewText(preview: TidyPreview): string {
  const tracks = preview.moves.filter((m) => m.id !== null && m.left === null).length;
  const neighbours = preview.moves.filter((m) => m.id === null && m.left === null).length;
  const left = preview.moves.filter((m) => m.left !== null).length;
  if (tracks + neighbours + left === 0) {
    return preview.unchanged > 0
      ? "Tout est déjà rangé : rien à déplacer."
      : "Aucun fichier à ranger.";
  }
  const parts = [
    count(tracks, "morceau à déplacer", "morceaux à déplacer"),
    neighbours > 0 ? count(neighbours, "fichier voisin suit", "fichiers voisins suivent") : "",
    left > 0 ? count(left, "laissé en place", "laissés en place") : "",
    preview.unchanged > 0 ? count(preview.unchanged, "déjà rangé", "déjà rangés") : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

/** How many files the tidying would move. */
export function movable(preview: TidyPreview): number {
  return preview.moves.filter((m) => m.left === null).length;
}

/** The report's title: what came of the tidying, in a few words. */
export function reportTitle(report: TidyReport, undo: boolean): string {
  if (report.moved + report.neighbours > 0) return undo ? "Rangement annulé" : "Fichiers rangés";
  if (report.left.length + report.moreLeft > 0) {
    return undo ? "Rien n'a été remis en place" : "Aucun fichier déplacé";
  }
  return report.cancelled ? "Arrêté" : "Rien à ranger";
}

/** Whether every file asked went to its place: nothing to explain. */
export function isWhole(report: TidyReport): boolean {
  return !report.cancelled && report.left.length + report.moreLeft === 0;
}

/** « 12 morceaux déplacés · 3 fichiers voisins · 2 dossiers vides retirés · 1 laissé ». */
export function reportText(report: TidyReport, undo: boolean): string {
  const left = report.left.length + report.moreLeft;
  const parts = [
    count(
      report.moved,
      undo ? "morceau remis en place" : "morceau déplacé",
      undo ? "morceaux remis en place" : "morceaux déplacés",
    ),
    report.neighbours > 0 ? count(report.neighbours, "fichier voisin", "fichiers voisins") : "",
    report.unchanged > 0 ? count(report.unchanged, "déjà rangé", "déjà rangés") : "",
    report.foldersRemoved > 0
      ? count(report.foldersRemoved, "dossier vide retiré", "dossiers vides retirés")
      : "",
    left > 0 ? count(left, "laissé en place", "laissés en place") : "",
  ];
  const line = parts.filter(Boolean).join(" · ");
  return report.cancelled ? `Arrêté : ${line}` : line;
}
