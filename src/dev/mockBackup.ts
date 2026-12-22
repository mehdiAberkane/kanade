// The fake backup of Kanade's data (KAN-42), for the browser preview and
// the component tests. An export says what the sample libraries hold. An
// import reads, turn by turn, the backup of another PC and one written by a
// newer Kanade, which is refused. The preview follows the parts ticked;
// importing says the libraries changed, as the Rust side does, without
// changing the fake libraries. As there (KAN-82), the preview looks for no
// folder: the import finds one missing.
import type { InvokeArgs } from "@tauri-apps/api/core";
import type { BackupPreview, Saved, Sections } from "../lib/backup";
import type { LibraryError } from "../lib/libraries";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a backup command");

const ALL: Sections = {
  libraries: true,
  settings: true,
  playlists: true,
  marks: true,
  listens: true,
};

function refuse(error: LibraryError): Promise<never> {
  // The Rust side rejects with the error itself, not an Error.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error);
}

/** A share of the other PC, never looked for. */
const NAS = {
  root: String.raw`\\NAS-SALON\Musique`,
  error: { code: "network_root", root: String.raw`\\NAS-SALON\Musique` },
} as const;

/** The folder of a library the import does not find on this PC. */
const GONE = {
  root: String.raw`F:\Ancien disque\Musique`,
  error: {
    code: "root_unavailable",
    root: String.raw`F:\Ancien disque\Musique`,
    message: "Le chemin d’accès spécifié est introuvable. (os error 3)",
  },
} as const;

/** Bringing in all of the backup of another PC, as the preview sees it. */
export function sampleBackup(): BackupPreview {
  return {
    // 28 November 2026, 18:30 UTC.
    exportedMs: Date.UTC(2026, 10, 28, 18, 30),
    app: "0.9.0",
    holds: { ...ALL },
    libraries: {
      added: [
        { name: "Vinyles numérisés", root: String.raw`E:\Vinyles` },
        { name: "Ancien disque", root: String.raw`F:\Ancien disque\Musique` },
      ],
      already: ["Musique"],
      refused: [NAS],
    },
    settings: {
      replaced: ["appearance", "trackView", "leveling", "crossfade"],
      same: ["general", "albumView", "equalizer", "endless", "alwaysPrevious", "tidyTemplate"],
      refused: ["player"],
      ignored: 12,
    },
    playlists: { added: ["Road trip", "Calme du dimanche"], replaced: ["Années 80"], folders: 1 },
    marks: {
      favorites: 38,
      favoritesAlready: 82,
      ratingsAdded: 14,
      ratingsReplaced: 3,
      ratingsSame: 28,
    },
    listens: { counts: 212, plays: 1840, playsAlready: 96, hours: 310 },
    tracks: {
      byPath: 1204,
      byTags: 37,
      atScan: 18,
      missing: 4,
      missingNamed: [
        { title: "Blue in Green", artist: "Miles Davis" },
        { title: "Naima", artist: "John Coltrane" },
        { title: "Gnossienne n° 1", artist: "Erik Satie" },
        { title: "Interlude", artist: null },
      ],
    },
    history: { tags: 9, tidyings: 2 },
  };
}

/** Bringing in these parts of it: a part left out changes nothing. */
export function previewOf(sections: Sections): BackupPreview {
  const all = sampleBackup();
  const named = sections.marks || sections.listens || sections.playlists || sections.settings;
  return {
    ...all,
    libraries: sections.libraries ? all.libraries : { added: [], already: [], refused: [] },
    settings: sections.settings
      ? all.settings
      : { replaced: [], same: [], refused: [], ignored: 0 },
    playlists: sections.playlists ? all.playlists : { added: [], replaced: [], folders: 0 },
    marks: sections.marks
      ? all.marks
      : { favorites: 0, favoritesAlready: 0, ratingsAdded: 0, ratingsReplaced: 0, ratingsSame: 0 },
    listens: sections.listens ? all.listens : { counts: 0, plays: 0, playsAlready: 0, hours: 0 },
    tracks: !named
      ? { byPath: 0, byTags: 0, atScan: 0, missing: 0, missingNamed: [] }
      : sections.libraries
        ? all.tracks
        : // Without the library added, its tracks are nowhere here.
          { ...all.tracks, atScan: 0, missing: all.tracks.missing + all.tracks.atScan },
  };
}

/** What importing these parts did: one folder was not on this PC. */
export function importedOf(sections: Sections): BackupPreview {
  const done = previewOf(sections);
  if (!sections.libraries) return done;
  return {
    ...done,
    libraries: {
      ...done.libraries,
      added: done.libraries.added.filter((l) => l.root !== GONE.root),
      refused: [...done.libraries.refused, GONE],
    },
  };
}

export function createMockBackup(saved: () => Saved, changed: () => void) {
  let reads = 0;
  /** A backup read and not let go yet. */
  let staged = false;

  function handle(cmd: string, args?: InvokeArgs): unknown {
    const sections = (args as { sections?: Sections } | undefined)?.sections ?? ALL;
    switch (cmd) {
      case "backup_export":
        // The save dialog: saved.
        return saved();
      case "backup_open":
        // The open dialog: another PC's backup, then a newer Kanade's.
        reads += 1;
        if (reads % 2 === 0) return refuse({ code: "backup_too_new", version: 3 });
        staged = true;
        return previewOf(ALL);
      case "backup_preview":
        return staged ? previewOf(sections) : refuse({ code: "no_backup_read" });
      case "backup_import":
        if (!staged) return refuse({ code: "no_backup_read" });
        staged = false;
        changed();
        return importedOf(sections);
      case "backup_close":
        staged = false;
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle };
}
