// In-app updates: Kanade asks GitHub Releases, through Tauri's updater plugin
// (configured in src-tauri/tauri.conf.json, plugins.updater), whether a newer
// signed version exists. Once the user has read its notes and agreed, it
// copies the database, then downloads and installs the new version.
// The logic is a small store whose sources are passed in, so it is tested
// without Tauri; useUpdater.ts plugs in the real plugin.
import type { DownloadEvent } from "@tauri-apps/plugin-updater";

/** A newer version found on GitHub (the plugin's Update has this shape). */
export interface FoundUpdate {
  version: string;
  /** latest.json's notes: one merged pull request per line (release.yml). */
  body?: string;
  /** Downloads the installer and checks its signature. */
  download: (onEvent?: (event: DownloadEvent) => void) => Promise<void>;
  /** Starts the installer, which closes Kanade. */
  install: () => Promise<void>;
}

export interface UpdateSource {
  /** The newer version, or null when the installed one is the latest. */
  check: () => Promise<FoundUpdate | null>;
  /** Restarts Kanade once the new version is installed. */
  relaunch: () => Promise<void>;
  /** Copies the user's data first: the new version may change the database. */
  backup: () => Promise<void>;
  /** Whether the automatic checks are on (Réglages › Mises à jour). */
  automatic: () => Promise<boolean>;
  /** Keeps the version whose installer is about to start (KAN-133). */
  installing: (version: string) => Promise<void>;
  /** The version that did not install, told once; null when it did. */
  unfinished: () => Promise<string | null>;
}

export type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "checkFailed"; message: string }
  | { kind: "backingUp" }
  | { kind: "backupFailed"; message: string }
  /** progress: share downloaded, from 0 to 1; null while the size is unknown. */
  | { kind: "installing"; progress: number | null }
  | { kind: "installFailed"; message: string };

export interface UpdaterState {
  /** Version found on GitHub, newer than the installed one. */
  available: string | null;
  /** What that version brings, a line per change (releaseNotes). */
  notes: string[];
  status: UpdateStatus;
  /**
   * Version whose installer closed Kanade without installing it (refused,
   * cancelled, stuck): said at the next launch, as Kanade cannot follow it.
   */
  unfinished: string | null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createUpdater(source: UpdateSource) {
  let state: UpdaterState = {
    available: null,
    notes: [],
    status: { kind: "idle" },
    unfinished: null,
  };
  let found: FoundUpdate | null = null;
  const listeners = new Set<() => void>();

  const set = (change: Partial<UpdaterState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const busy = () =>
    state.status.kind === "checking" ||
    state.status.kind === "backingUp" ||
    state.status.kind === "installing";

  const lookup = async () => {
    found = await source.check();
    const available = found?.version ?? null;
    if (available !== state.available) set({ available, notes: releaseNotes(found?.body) });
    return found;
  };

  // Arrow functions, not methods: the screens pass them around on their own
  // (useSyncExternalStore, onClick), without the object.
  return {
    getState: () => state,

    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * The automatic check, unless the settings turn it off (when they cannot
     * be read, it runs): silent when it fails, the next one will try again.
     */
    checkInBackground: async () => {
      if (busy()) return;
      const on = await source.automatic().catch(() => true);
      if (!on || busy()) return;
      try {
        await lookup();
      } catch {
        // Offline or GitHub unreachable: nothing to show.
      }
    },

    /** At launch: whether the last update started did not install. */
    askUnfinished: async () => {
      const unfinished = await source.unfinished().catch(() => null);
      // Told once by the Rust side: a second answer takes nothing back.
      if (unfinished) set({ unfinished });
    },

    /**
     * The check asked for with the button: it says what it found, and
     * answers whether there is a version to install.
     */
    checkNow: async (): Promise<boolean> => {
      if (busy()) return false;
      set({ status: { kind: "checking" } });
      try {
        const update = await lookup();
        set({ status: update ? { kind: "idle" } : { kind: "upToDate" } });
        return update !== null;
      } catch (e) {
        set({ status: { kind: "checkFailed", message: errorText(e) } });
        return false;
      }
    },

    /**
     * Copies the database, then downloads and installs the version found and
     * restarts Kanade. Nothing is downloaded when the copy fails.
     */
    install: async () => {
      const update = found;
      if (!update || busy()) return;
      set({ status: { kind: "backingUp" } });
      try {
        await source.backup();
      } catch (e) {
        set({ status: { kind: "backupFailed", message: errorText(e) } });
        return;
      }
      let total = 0;
      let done = 0;
      let shown = -1;
      set({ status: { kind: "installing", progress: null } });
      try {
        await update.download((event) => {
          if (event.event === "Started") {
            total = event.data.contentLength ?? 0;
          } else if (event.event === "Progress") {
            done += event.data.chunkLength;
            // Thousands of chunks: refresh the screen at each whole percent only.
            const percent = total > 0 ? Math.min(Math.floor((done / total) * 100), 100) : -1;
            if (percent > shown) {
              shown = percent;
              set({ status: { kind: "installing", progress: percent / 100 } });
            }
          } else {
            set({ status: { kind: "installing", progress: 1 } });
          }
        });
        // Between the two: from here, Kanade may not come back by itself.
        // Not kept, the next launch only has nothing to say.
        await source.installing(update.version).catch(() => {});
        try {
          await update.install();
        } catch (e) {
          // Said right here: not again at the next launch.
          await source.unfinished().catch(() => null);
          throw e;
        }
        // On Windows the installer closes Kanade and starts the new version
        // itself; the restart covers the case where it did not.
        await source.relaunch();
      } catch (e) {
        set({ status: { kind: "installFailed", message: errorText(e) } });
      }
    },
  };
}

/** French puts a non-breaking space before "%". */
export const NBSP = String.fromCharCode(0xa0);

/** The line shown next to the button, or null when there is nothing to say. */
export function statusLine(
  status: UpdateStatus,
): { text: string; tone: "info" | "ok" | "error"; detail?: string } | null {
  switch (status.kind) {
    case "idle":
    case "checking":
      return null;
    case "upToDate":
      return { text: "✓ Kanade est à jour", tone: "ok" };
    case "backingUp":
      return { text: "Sauvegarde des données…", tone: "info" };
    case "backupFailed":
      return {
        text: "⚠ Sauvegarde des données impossible : rien n'a été installé.",
        tone: "error",
        detail: status.message,
      };
    case "checkFailed":
      return {
        text: `⚠ ${checkFailureText(status.message)}`,
        tone: "error",
        detail: status.message,
      };
    case "installing":
      if (status.progress === null) return { text: "Téléchargement…", tone: "info" };
      if (status.progress >= 1) return { text: "Installation…", tone: "info" };
      return { text: `Téléchargement… ${Math.round(status.progress * 100)}${NBSP}%`, tone: "info" };
    case "installFailed":
      return {
        text: "⚠ La mise à jour a échoué, réessaie.",
        tone: "error",
        detail: status.message,
      };
  }
}

/**
 * Why the check failed, in words. Before the first release, GitHub answers
 * 404 for latest.json, which the plugin reports as "Could not fetch a valid
 * release JSON from the remote".
 */
export function checkFailureText(message: string): string {
  if (/valid release JSON/i.test(message))
    return "Aucune version publiée sur GitHub pour l'instant.";
  return "Impossible de joindre GitHub, réessaie plus tard.";
}

/**
 * The release notes as lines: one merged pull request each, without the list
 * marks, nor the pull request numbers that only GitHub links.
 */
export function releaseNotes(body: string | undefined): string[] {
  return (body ?? "")
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^[-*]\s+/, "")
        .replace(/\s*\(#\d+\)$/, ""),
    )
    .filter((line) => line !== "");
}
