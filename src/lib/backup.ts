// Everything the user made in Kanade, in one readable JSON file (KAN-42):
// written and read back by the Rust side (library/backup.rs), the files
// chosen in its dialogs. Before anything comes in, the user sees what each
// part would add or replace, and ticks the parts to bring in: nothing is
// written before « Importer ».
import { invoke } from "@tauri-apps/api/core";
import { count, errorText, formatNumber, scanDate, type LibraryError } from "./libraries";
import { announceMarks } from "./marks";

/** The parts of a backup, as the user ticks them. */
export interface Sections {
  libraries: boolean;
  settings: boolean;
  playlists: boolean;
  /** The favourites and ratings. */
  marks: boolean;
  /** The listens (KAN-48): counts, history, time played. */
  listens: boolean;
}

export type Section = keyof Sections;

export const SECTIONS: readonly { id: Section; title: string }[] = [
  { id: "libraries", title: "Bibliothèques" },
  { id: "settings", title: "Réglages" },
  { id: "playlists", title: "Listes de lecture" },
  { id: "marks", title: "Favoris et notes" },
  { id: "listens", title: "Écoutes" },
];

/** A setting a backup may hold. */
type SettingId =
  | "general"
  | "appearance"
  | "trackView"
  | "albumView"
  | "player"
  | "leveling"
  | "crossfade"
  | "equalizer"
  | "endless"
  | "alwaysPrevious"
  | "tidyTemplate"
  | "sendTemplate";

/** What bringing in parts of a backup would do, or did. */
export interface BackupPreview {
  exportedMs: number;
  /** The version of Kanade that wrote it. */
  app: string;
  /** The parts the file has something for. */
  holds: Sections;
  libraries: {
    added: { name: string; root: string }[];
    /** Folders already a library here, by its name. */
    already: string[];
    refused: { root: string; error: LibraryError }[];
  };
  settings: {
    replaced: SettingId[];
    same: SettingId[];
    /** A player that is not on this PC. */
    refused: SettingId[];
    /** Reports of the Santé page ignored, added to the ones here. */
    ignored: number;
  };
  playlists: {
    added: string[];
    /** Playlists of the same name here, whose tracks the file's replace. */
    replaced: string[];
    folders: number;
  };
  marks: {
    favorites: number;
    favoritesAlready: number;
    ratingsAdded: number;
    ratingsReplaced: number;
    ratingsSame: number;
  };
  listens: {
    /** Tracks whose plays, last play or skips the file's raise. */
    counts: number;
    /** Playbacks added to the history, and those already in it. */
    plays: number;
    playsAlready: number;
    /** Hours whose time played the file's raise. */
    hours: number;
  };
  tracks: {
    byPath: number;
    byTags: number;
    /** In a library, not in the index yet: found by its next scan. */
    atScan: number;
    missing: number;
    /** The first ones not found. */
    missingNamed: { title: string; artist: string | null }[];
  };
  history: { tags: number; tidyings: number };
}

/** What an export wrote. */
export interface Saved {
  libraries: number;
  playlists: number;
  favorites: number;
  ratings: number;
  /** Playbacks of the history (KAN-48). */
  listens: number;
}

/**
 * Said on the window once a backup was brought in: what reads the settings
 * once (the appearance, the Réglages page) reads them again.
 */
export const DATA_IMPORTED = "kanade-data-imported";

function announceImport(): void {
  window.dispatchEvent(new Event(DATA_IMPORTED));
}

const SETTING_NAMES: Record<SettingId, string> = {
  general: "les réglages de la bibliothèque et des mises à jour",
  appearance: "l'apparence",
  trackView: "les colonnes de la liste des morceaux",
  albumView: "l'affichage des albums",
  player: "le lecteur",
  leveling: "le volume égalisé",
  crossfade: "le fondu enchaîné",
  equalizer: "l'égaliseur",
  endless: "la file sans fin",
  alwaysPrevious: "le bouton « Précédent »",
  tidyTemplate: "le modèle de rangement",
  sendTemplate: "le modèle d'envoi vers un dossier",
};

/** Names a list shows at most; the others are counted. */
const NAMES_SHOWN = 20;

/** « a », « a et b », « a, b et c ». */
export function joinWords(words: string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} et ${words[words.length - 1]}`;
}

/** « Jazz, Rock », or the first ones and « et 12 autres ». */
function names(list: string[]): string {
  if (list.length <= NAMES_SHOWN) return list.join(", ");
  return `${list.slice(0, NAMES_SHOWN).join(", ")} et ${formatNumber(list.length - NAMES_SHOWN)} autres`;
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What the export wrote, said after it. */
export function savedText(saved: Saved): string {
  const parts = [
    count(saved.libraries, "bibliothèque", "bibliothèques"),
    count(saved.playlists, "liste de lecture", "listes de lecture"),
    count(saved.favorites, "favori", "favoris"),
    count(saved.ratings, "note", "notes"),
    count(saved.listens, "écoute", "écoutes"),
  ];
  return `Sauvegarde enregistrée : ${joinWords(parts)}, avec tes réglages.`;
}

/** « Sauvegarde du 28 nov. 2026, 19:30, faite par Kanade 0.9.0. » */
export function originText(preview: BackupPreview, timeZone?: string): string {
  const when = preview.exportedMs > 0 ? ` du ${scanDate(preview.exportedMs, timeZone)}` : "";
  const by = preview.app ? `, faite par Kanade ${preview.app}` : "";
  return `Sauvegarde${when}${by}.`;
}

/** What bringing in one part would do, line by line; none when nothing changes. */
export function sectionLines(preview: BackupPreview, section: Section): string[] {
  switch (section) {
    case "libraries": {
      const { added, already, refused } = preview.libraries;
      return [
        ...added.map((l) => `Ajoutée : ${l.name} (${l.root})`),
        ...(already.length > 0 ? [`Déjà là : ${names(already)}`] : []),
        ...refused.map((r) => {
          // Most reasons name the folder already.
          const why = errorText(r.error);
          return why.includes(r.root) ? `Laissée. ${why}` : `Laissée : ${r.root}. ${why}`;
        }),
        // KAN-82: the preview looks at no disk.
        ...(added.length > 0
          ? ["Les dossiers sont cherchés sur ce PC à l'import : un dossier absent sera laissé."]
          : []),
      ];
    }
    case "settings": {
      const { replaced, same, refused, ignored } = preview.settings;
      const named = (ids: SettingId[]) => joinWords(ids.map((id) => SETTING_NAMES[id]));
      const lines: string[] = [];
      if (replaced.length > 0) lines.push(`Remplacés : ${named(replaced)}.`);
      if (same.length > 0) lines.push(`Déjà pareils : ${named(same)}.`);
      if (refused.includes("player")) {
        lines.push("Le lecteur de la sauvegarde n'est pas installé sur ce PC : celui d'ici reste.");
      }
      if (ignored > 0) {
        lines.push(
          `${count(ignored, "signalement ignoré de la page Santé ajouté", "signalements ignorés de la page Santé ajoutés")}.`,
        );
      }
      return lines;
    }
    case "playlists": {
      const { added, replaced, folders } = preview.playlists;
      const lines: string[] = [];
      if (added.length > 0) {
        lines.push(`${count(added.length, "liste ajoutée", "listes ajoutées")} : ${names(added)}.`);
      }
      if (replaced.length > 0) {
        lines.push(
          `${count(replaced.length, "liste remplacée", "listes remplacées")} par celle du même nom : ${names(replaced)}.`,
        );
      }
      if (folders > 0) {
        lines.push(`${count(folders, "dossier de listes créé", "dossiers de listes créés")}.`);
      }
      return lines;
    }
    case "marks": {
      const m = preview.marks;
      const lines: string[] = [];
      if (m.favorites + m.favoritesAlready > 0) {
        const already =
          m.favoritesAlready > 0 ? ` (${formatNumber(m.favoritesAlready)} déjà là)` : "";
        lines.push(`${count(m.favorites, "favori ajouté", "favoris ajoutés")}${already}.`);
      }
      const ratings = [
        m.ratingsAdded > 0 ? count(m.ratingsAdded, "note ajoutée", "notes ajoutées") : "",
        m.ratingsReplaced > 0 ? count(m.ratingsReplaced, "note remplacée", "notes remplacées") : "",
        m.ratingsSame > 0 ? count(m.ratingsSame, "déjà pareille", "déjà pareilles") : "",
      ].filter(Boolean);
      if (ratings.length > 0) lines.push(`${capitalized(joinWords(ratings))}.`);
      return lines;
    }
    case "listens": {
      const l = preview.listens;
      const lines: string[] = [];
      if (l.counts > 0) {
        lines.push(
          `Écoutes, passages ou dernière écoute plus récents dans la sauvegarde : ${count(l.counts, "morceau", "morceaux")}.`,
        );
      }
      if (l.plays + l.playsAlready > 0) {
        const already = l.playsAlready > 0 ? ` (${formatNumber(l.playsAlready)} déjà là)` : "";
        lines.push(
          `${count(l.plays, "écoute ajoutée", "écoutes ajoutées")} à l'historique${already}.`,
        );
      }
      if (l.hours > 0) {
        lines.push(
          `Temps d'écoute complété sur ${count(l.hours, "heure", "heures")} de l'historique.`,
        );
      }
      return lines;
    }
  }
}

/** Where the tracks the parts name land here; null when they name none. */
export function tracksText(preview: BackupPreview): string | null {
  const t = preview.tracks;
  const parts = [
    t.byPath > 0
      ? count(t.byPath, "retrouvé à son emplacement", "retrouvés à leur emplacement")
      : "",
    t.byTags > 0
      ? count(
          t.byTags,
          "retrouvé par ses tags et sa durée",
          "retrouvés par leurs tags et leur durée",
        )
      : "",
    t.atScan > 0
      ? count(
          t.atScan,
          "retrouvé au prochain scan de sa bibliothèque",
          "retrouvés au prochain scan de leur bibliothèque",
        )
      : "",
    t.missing > 0 ? count(t.missing, "introuvable", "introuvables") : "",
  ].filter(Boolean);
  return parts.length > 0 ? `Morceaux : ${joinWords(parts)}.` : null;
}

/** The tracks not found, named: « Titre — Artiste », then how many more. */
export function missingLines(preview: BackupPreview): string[] {
  const { missing, missingNamed } = preview.tracks;
  const lines = missingNamed.map((t) => (t.artist ? `${t.title} — ${t.artist}` : t.title));
  if (missing > missingNamed.length) {
    lines.push(`… et ${formatNumber(missing - missingNamed.length)} autres`);
  }
  return lines;
}

/** The history the file keeps, which is not brought in; null without one. */
export function historyText(preview: BackupPreview): string | null {
  const { tags, tidyings } = preview.history;
  const parts = [
    tags > 0 ? count(tags, "modification de tags", "modifications de tags") : "",
    tidyings > 0 ? count(tidyings, "rangement", "rangements") : "",
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `L'historique (${joinWords(parts)}) reste dans le fichier pour mémoire : il ne s'importe pas.`;
}

/** What an import did, said after it. */
export function importedText(done: BackupPreview): string {
  const replacedSettings = done.settings.replaced.length;
  const ratings = done.marks.ratingsAdded + done.marks.ratingsReplaced;
  const parts = [
    done.libraries.added.length > 0
      ? count(done.libraries.added.length, "bibliothèque", "bibliothèques")
      : "",
    replacedSettings > 0 ? count(replacedSettings, "réglage", "réglages") : "",
    done.playlists.added.length + done.playlists.replaced.length > 0
      ? count(
          done.playlists.added.length + done.playlists.replaced.length,
          "liste de lecture",
          "listes de lecture",
        )
      : "",
    done.marks.favorites > 0 ? count(done.marks.favorites, "favori", "favoris") : "",
    ratings > 0 ? count(ratings, "note", "notes") : "",
    done.listens.plays > 0
      ? count(done.listens.plays, "écoute", "écoutes")
      : done.listens.counts + done.listens.hours > 0
        ? "des compteurs d'écoute"
        : "",
  ].filter(Boolean);
  // KAN-82: a folder the preview did not look for may be missing here.
  const { refused } = done.libraries;
  const left =
    refused.length > 0
      ? ` ${count(refused.length, "bibliothèque laissée", "bibliothèques laissées")} : ${joinWords(refused.map((r) => r.root))}.`
      : "";
  if (parts.length === 0) {
    return left ? `Rien d'importé.${left}` : "Rien à importer : tout était déjà là.";
  }
  const scan =
    done.tracks.atScan > 0
      ? " Les morceaux pas encore dans l'index arrivent avec le scan de leur bibliothèque."
      : "";
  return `Sauvegarde importée : ${joinWords(parts)}.${left}${scan}`;
}

/** Whether at least one part is ticked. */
export function anyTicked(sections: Sections): boolean {
  return (
    sections.libraries ||
    sections.settings ||
    sections.playlists ||
    sections.marks ||
    sections.listens
  );
}

/**
 * Saves everything in a file the user picks; what to say, or null when the
 * dialog was closed.
 */
export async function exportBackup(): Promise<string | null> {
  const saved = await invoke<Saved | null>("backup_export");
  return saved && savedText(saved);
}

/**
 * Reads a backup the user picks, kept on the Rust side; what bringing in
 * all of it would do, or null when the dialog was closed.
 */
export function openBackup(): Promise<BackupPreview | null> {
  return invoke<BackupPreview | null>("backup_open");
}

/** What bringing in these parts of the backup read would do. */
export function previewBackup(sections: Sections): Promise<BackupPreview> {
  return invoke<BackupPreview>("backup_preview", { sections });
}

/** Brings in these parts of the backup read; what was done. */
export async function importBackup(sections: Sections): Promise<BackupPreview> {
  const done = await invoke<BackupPreview>("backup_import", { sections });
  announceImport();
  announceMarks();
  return done;
}

/** The backup read is let go. */
export async function closeBackup(): Promise<void> {
  await invoke("backup_close");
}
