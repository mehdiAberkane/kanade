// @vitest-environment jsdom
// The interface as a user sees it: rendered in a simulated DOM (jsdom), with
// the Rust side answered by mockIPC. The answers come from the fake backend
// of the browser preview (src/dev/mockBackend.ts), except the version, which
// each test sets itself.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  handleMockCommand,
  MOCK_NEXT_VERSION,
  type DatabaseScenario,
  type UpdateScenario,
} from "./dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "./dev/mockLibraries";
import { NOTICE_MS } from "./components/UpdateNotice";
import { CHECK_EVERY_MS } from "./lib/useUpdater";

const VERSION = "1.2.3";

let libraries: MockLibraries | undefined;

/**
 * Installs the fake Rust side; returns what the test wants to watch.
 * `overrides` answer some commands in place of the fake backend.
 */
function backend(
  scenario: UpdateScenario = "none",
  version: string | Error = VERSION,
  database: DatabaseScenario = "ready",
  overrides: Partial<Record<string, () => unknown>> = {},
) {
  const calls: string[] = [];
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.01 });
  mockIPC(
    (cmd, args) => {
      calls.push(cmd);
      const override = overrides[cmd];
      if (override) return override();
      if (cmd === "app_version") {
        if (version instanceof Error) throw version;
        return version;
      }
      // jsdom cannot navigate: the restart is only recorded.
      if (cmd === "plugin:process|restart") return null;
      return handleMockCommand(cmd, args, { update: scenario, database, libraries });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

/**
 * A fresh App for each test: the updater is one per module, so its state
 * would carry over. React, Testing Library and App are imported again
 * together, so they share the same React.
 */
async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("./App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

/** The Réglages page, on a group of its summary (KAN-178). */
async function openSettings(group = "Données et mises à jour") {
  const app = await renderApp();
  await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
  await app.user.click(app.screen.getByRole("button", { name: group }));
  return app;
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.useRealTimers();
  // The version announced is kept in the window's storage (KAN-51).
  localStorage.clear();
  // The listeners stop once their promise settles: before the mocks go.
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("App", () => {
  it("opens on the tracks", async () => {
    backend();
    const { screen } = await renderApp();
    // The médiathèque titles the page with what it shows (KAN-66).
    expect(screen.getByRole("heading", { level: 1, name: "Toute la musique" })).toBeTruthy();
    expect(await screen.findByRole("grid", { name: "Toute la musique" })).toBeTruthy();
  });

  it("shows a placeholder for the version in the settings when the Rust side fails", async () => {
    const { calls } = backend("none", new Error("backend unavailable"));
    const { screen, user, waitFor } = await renderApp();
    await waitFor(() => {
      expect(calls).toContain("app_version");
    });
    await user.click(screen.getByRole("button", { name: "Réglages" }));
    await user.click(screen.getByRole("button", { name: "Données et mises à jour" }));
    expect(screen.getByText("…")).toBeTruthy();
  });

  it("switches between the library and the settings from the top bar", async () => {
    backend();
    const { screen, user, within } = await renderApp();
    const pages = within(screen.getByRole("navigation", { name: "Pages" }));
    const settings = pages.getByRole("button", { name: "Réglages" });
    await user.click(settings);
    expect(screen.getByRole("heading", { name: "Réglages" })).toBeTruthy();
    expect(settings.getAttribute("aria-current")).toBe("page");
    await user.click(pages.getByRole("button", { name: "Bibliothèques" }));
    expect(screen.getByRole("heading", { name: "Bibliothèques" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Musique" }));
    expect(screen.getByRole("heading", { level: 1, name: "Toute la musique" })).toBeTruthy();
  });
});

describe("Settings › Mises à jour", () => {
  it("shows the installed version", async () => {
    backend();
    const { screen } = await openSettings();
    expect(await screen.findByText(`v${VERSION}`)).toBeTruthy();
  });

  it("says Kanade is up to date when GitHub has nothing newer", async () => {
    const { calls } = backend("none");
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    expect(await screen.findByText("✓ Kanade est à jour")).toBeTruthy();
    expect(calls).toContain("plugin:updater|check");
  });

  it.each([
    ["unpublished", "⚠ Aucune version publiée sur GitHub pour l'instant."],
    ["offline", "⚠ Impossible de joindre GitHub, réessaie plus tard."],
  ] as const)("explains a failed check (%s)", async (scenario, message) => {
    backend(scenario);
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("offers the newer version, shows its notes, then backs up, downloads and restarts", async () => {
    const { calls } = backend("available");
    const { screen, user, waitFor, within } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    const install = await screen.findByRole("button", {
      name: `Installer la version ${MOCK_NEXT_VERSION}…`,
    });
    // The top bar offers it too.
    expect(screen.getByRole("button", { name: `⬆ ${MOCK_NEXT_VERSION} disponible` })).toBeTruthy();

    // Nothing installs before the user has seen the notes and said yes.
    await user.click(install);
    const dialog = screen.getByRole("dialog", {
      name: `Kanade ${MOCK_NEXT_VERSION} est disponible`,
    });
    expect(within(dialog).getByText(`Version installée : v${VERSION}`)).toBeTruthy();
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "KAN-38: show the notes of an update and back up the data before it installs",
      "KAN-3: the list of tracks",
    ]);
    expect(calls).not.toContain("backup_before_update");
    const confirm = within(dialog).getByRole("button", { name: "Installer et redémarrer" });
    expect(document.activeElement).toBe(confirm);

    await user.click(confirm);
    expect(await screen.findAllByText(/^Téléchargement…/)).not.toHaveLength(0);
    expect(within(dialog).getByRole("button", { name: "Plus tard" })).toHaveProperty(
      "disabled",
      true,
    );
    await waitFor(
      () => {
        expect(calls).toContain("plugin:process|restart");
      },
      { timeout: 3000 },
    );
    // The data is copied first, then the update comes down.
    expect(calls.indexOf("backup_before_update")).toBeGreaterThan(-1);
    expect(calls.indexOf("backup_before_update")).toBeLessThan(
      calls.indexOf("plugin:updater|download"),
    );
    // The version is kept once it is here, before the installer starts.
    expect(calls.slice(calls.indexOf("plugin:updater|download"))).toEqual([
      "plugin:updater|download",
      "update_installing",
      "plugin:updater|install",
      "plugin:process|restart",
    ]);
  });

  it("closes the update window with « Plus tard » or Escape, focus back on its button", async () => {
    const { calls } = backend("available");
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    const install = await screen.findByRole("button", { name: /^Installer la version/ });

    await user.click(install);
    await user.click(screen.getByRole("button", { name: "Plus tard" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(install);

    await user.click(install);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).not.toContain("plugin:updater|download");
  });

  it("keeps the focus inside the update window", async () => {
    backend("available");
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    await user.click(await screen.findByRole("button", { name: /^Installer la version/ }));
    const later = screen.getByRole("button", { name: "Plus tard" });
    const confirm = screen.getByRole("button", { name: "Installer et redémarrer" });
    await user.tab();
    expect(document.activeElement).toBe(later);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(confirm);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(later);
    // Focus gone out of the window (a click outside): Tab brings it back in.
    (document.activeElement as HTMLElement).blur();
    await user.tab();
    expect(document.activeElement).toBe(later);
    (document.activeElement as HTMLElement).blur();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(later);
  });

  it("can neither be closed nor left while the data is being copied", async () => {
    backend("available", VERSION, "ready", {
      backup_before_update: () => new Promise(() => {}),
    });
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    await user.click(await screen.findByRole("button", { name: /^Installer la version/ }));
    await user.click(screen.getByRole("button", { name: "Installer et redémarrer" }));
    expect(await screen.findAllByText("Sauvegarde des données…")).not.toHaveLength(0);
    // The button clicked is now disabled: the browser may move the focus
    // from it to the page at any time. Either way, Tab goes nowhere else.
    const confirm = screen.getByRole("button", { name: "Installer et redémarrer" });
    await user.keyboard("{Escape}");
    await user.tab();
    await user.tab({ shift: true });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect([confirm, document.body]).toContain(document.activeElement);
  });

  it("shows a placeholder for the installed version in the update window too", async () => {
    backend("available", new Error("backend unavailable"));
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    await user.click(await screen.findByRole("button", { name: /^Installer la version/ }));
    expect(screen.getByText("Version installée : …")).toBeTruthy();
  });

  it("installs nothing when the data cannot be copied, and says so", async () => {
    const { calls } = backend("available", VERSION, "ready", {
      backup_before_update: () =>
        // The real command rejects with a LibraryError, not an Error.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        Promise.reject({ code: "database", message: "disk full" }),
    });
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    await user.click(await screen.findByRole("button", { name: /^Installer la version/ }));
    await user.click(screen.getByRole("button", { name: "Installer et redémarrer" }));
    const line = await screen.findAllByText(
      "⚠ Sauvegarde des données impossible : rien n'a été installé.",
    );
    expect(line[0]?.getAttribute("title")).toBe("Erreur de la base de Kanade : disk full");
    expect(calls).not.toContain("plugin:updater|download");
    // Still open, to try again or close.
    expect(screen.getByRole("button", { name: "Plus tard" })).toHaveProperty("disabled", false);
  });

  it("says when a version has no notes", async () => {
    backend("none", VERSION, "ready", {
      "plugin:updater|check": () => ({
        rid: 1,
        currentVersion: VERSION,
        version: MOCK_NEXT_VERSION,
        rawJson: {},
      }),
    });
    const { screen, user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Vérifier les mises à jour" }));
    await user.click(await screen.findByRole("button", { name: /^Installer la version/ }));
    expect(screen.getByText("Pas de détail pour cette version.")).toBeTruthy();
  });

  it("turns the automatic check off and on", async () => {
    const { calls } = backend();
    const { screen, user, waitFor } = await openSettings();
    const box = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: "Vérifier tout seul, au lancement puis toutes les heures",
    });
    await waitFor(() => {
      expect(box.checked).toBe(true);
    });
    await user.click(box);
    expect(box.checked).toBe(false);
    expect(calls).toContain("settings_set");
    expect(await libraries?.handle("settings_get")).toMatchObject({ checkUpdates: false });
  });
});

/** A section of the Réglages page, by its title, to look inside it. */
function settingsSection(app: Awaited<ReturnType<typeof renderApp>>, title: string) {
  const heading = app.screen.getByRole("heading", { level: 2, name: title });
  return app.within(heading.parentElement as HTMLElement);
}

describe("Favourites and ratings in a file", () => {
  it("exports them, and imports a file, saying what was found", async () => {
    const { calls } = backend();
    const app = await openSettings();
    const marks = settingsSection(app, "Favoris, notes et écoutes");
    await app.user.click(marks.getByRole("button", { name: "Exporter…" }));
    expect(await marks.findByText(/morceaux enregistrés dans le fichier\.$/)).toBeTruthy();
    await app.user.click(marks.getByRole("button", { name: "Importer…" }));
    expect(
      await marks.findByText("3 morceaux retrouvés sur 4 ; 1 introuvable dans tes bibliothèques."),
    ).toBeTruthy();
    expect(calls.filter((c) => c === "tracks_mark")).toHaveLength(4);
    // KAN-48: the listens of the file, merged.
    expect(calls.filter((c) => c === "tracks_merge_counts")).toHaveLength(1);
  });

  it("says nothing when the dialog is closed, and why a file is refused", async () => {
    let refused = false;
    backend("none", VERSION, "ready", {
      marks_export: () => null,
      marks_import: () =>
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        refused ? Promise.reject({ code: "not_marks_file" }) : null,
    });
    const app = await openSettings();
    const marks = settingsSection(app, "Favoris, notes et écoutes");
    await app.user.click(marks.getByRole("button", { name: "Exporter…" }));
    await app.user.click(marks.getByRole("button", { name: "Importer…" }));
    expect(marks.queryByRole("status")).toBeNull();
    refused = true;
    await app.user.click(marks.getByRole("button", { name: "Importer…" }));
    expect((await marks.findByRole("alert")).textContent).toMatch(/^Ce fichier ne contient pas/);
  });
});

describe("A backup of everything (KAN-42)", () => {
  it("exports it and says what went in", async () => {
    backend();
    const app = await openSettings();
    const backup = settingsSection(app, "Sauvegarde des données");
    await app.user.click(backup.getByRole("button", { name: "Exporter…" }));
    expect((await backup.findByRole("status")).textContent).toMatch(
      /^Sauvegarde enregistrée : 3 bibliothèques, 6 listes de lecture, .+ favoris, .+ notes et .+ écoutes, avec tes réglages\.$/,
    );
  });

  it("shows what an import would do, part by part, and brings in the parts ticked", async () => {
    const { calls } = backend();
    const app = await openSettings();
    const { user, within } = app;
    const backup = settingsSection(app, "Sauvegarde des données");
    await user.click(backup.getByRole("button", { name: "Importer…" }));
    const dialog = within(
      await app.screen.findByRole("dialog", { name: "Importer une sauvegarde" }),
    );
    // At 18:30 UTC, whatever the time zone of the PC running the tests.
    expect(
      dialog.getByText(/^Sauvegarde du 28 nov\. 2026, \d\d:30, faite par Kanade 0\.9\.0\.$/),
    ).toBeTruthy();
    const libraries = dialog.getByRole("list", { name: "Bibliothèques" });
    expect(
      within(libraries)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "Ajoutée : Vinyles numérisés (E:\\Vinyles)",
      "Ajoutée : Ancien disque (F:\\Ancien disque\\Musique)",
      "Déjà là : Musique",
      "Laissée. Dossier réseau : \\\\NAS-SALON\\Musique. Une sauvegarde n'ajoute pas de dossier " +
        "réseau : s'il est à toi, ajoute-le depuis la page Bibliothèques.",
      // KAN-82: the preview looks at no disk.
      "Les dossiers sont cherchés sur ce PC à l'import : un dossier absent sera laissé.",
    ]);
    expect(dialog.getByRole("list", { name: "Morceaux introuvables" }).textContent).toContain(
      "Blue in Green — Miles Davis",
    );
    // KAN-48: the listens, their own part.
    expect(dialog.getByRole("checkbox", { name: "Écoutes" })).toBeTruthy();
    expect(dialog.getByText("1 840 écoutes ajoutées à l'historique (96 déjà là).")).toBeTruthy();
    expect(
      dialog.getByText(/^L'historique \(9 modifications de tags et 2 rangements\)/),
    ).toBeTruthy();

    // Without its libraries, the tracks of the one it would add are nowhere.
    await user.click(dialog.getByRole("checkbox", { name: "Bibliothèques" }));
    expect(await dialog.findByText("Laissé tel quel ici.")).toBeTruthy();
    expect(dialog.queryByRole("list", { name: "Bibliothèques" })).toBeNull();
    expect(await dialog.findByText(/et 22 introuvables\.$/)).toBeTruthy();

    const readBefore = calls.filter((c) => c === "settings_get").length;
    await user.click(dialog.getByRole("button", { name: "Importer" }));
    expect((await backup.findByRole("status")).textContent).toBe(
      "Sauvegarde importée : 4 réglages, 3 listes de lecture, 38 favoris, 17 notes et 1 840 écoutes.",
    );
    expect(app.screen.queryByRole("dialog")).toBeNull();
    // The settings, the player and the appearance are read again.
    expect(calls.filter((c) => c === "settings_get").length).toBeGreaterThan(readBefore);
    expect(calls.lastIndexOf("players_list")).toBeGreaterThan(calls.indexOf("backup_import"));
    expect(calls.lastIndexOf("appearance_get")).toBeGreaterThan(calls.indexOf("backup_import"));
  });

  it("lets the backup go on Escape, and says why a file is refused", async () => {
    const { calls } = backend();
    const app = await openSettings();
    const backup = settingsSection(app, "Sauvegarde des données");
    await app.user.click(backup.getByRole("button", { name: "Importer…" }));
    const dialog = await app.screen.findByRole("dialog", { name: "Importer une sauvegarde" });
    // Tab goes round inside the window.
    const first = app.within(dialog).getByRole("checkbox", { name: "Bibliothèques" });
    expect(document.activeElement).toBe(first);
    await app.user.tab({ shift: true });
    expect(document.activeElement?.textContent).toBe("Annuler");
    await app.user.tab();
    expect(document.activeElement).toBe(first);
    (document.activeElement as HTMLElement).blur();
    await app.user.tab();
    expect(document.activeElement).toBe(first);
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(calls).toContain("backup_close");
    expect(calls).not.toContain("backup_import");
    // The fake reads, turn by turn, a backup of another PC and of a newer Kanade.
    await app.user.click(backup.getByRole("button", { name: "Importer…" }));
    expect((await backup.findByRole("alert")).textContent).toBe(
      "Cette sauvegarde vient d'une version plus récente de Kanade (format 3) : mets Kanade à jour pour l'importer.",
    );
  });

  it("offers only the parts the file has, and says what goes wrong", async () => {
    const { previewOf } = await import("./dev/mockBackup");
    const read = previewOf({
      libraries: true,
      settings: true,
      playlists: true,
      marks: false,
      listens: false,
    });
    read.holds.libraries = false;
    read.holds.playlists = false;
    read.holds.settings = false;
    read.holds.listens = false;
    // Its favourites and ratings are all here already.
    read.tracks = { byPath: 0, byTags: 0, atScan: 0, missing: 0, missingNamed: [] };
    read.history = { tags: 0, tidyings: 0 };
    const refuse = (code: string) =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject({ code, message: "disque plein" });
    let closed = true;
    backend("none", VERSION, "ready", {
      backup_export: () => null,
      backup_open: () => (closed ? null : read),
      backup_preview: () => refuse("no_backup_read"),
      backup_import: () => refuse("io"),
      // Not let go: kept until the next one is read, the window closes anyway.
      backup_close: () => refuse("database"),
    });
    const app = await openSettings();
    const backup = settingsSection(app, "Sauvegarde des données");
    // Dialogs closed: nothing said.
    await app.user.click(backup.getByRole("button", { name: "Exporter…" }));
    await app.user.click(backup.getByRole("button", { name: "Importer…" }));
    expect(backup.queryByRole("status")).toBeNull();
    expect(app.screen.queryByRole("dialog")).toBeNull();

    closed = false;
    await app.user.click(backup.getByRole("button", { name: "Importer…" }));
    const dialog = app.within(await app.screen.findByRole("dialog"));
    const box = (name: string) => dialog.getByRole<HTMLInputElement>("checkbox", { name });
    expect(box("Bibliothèques").disabled).toBe(true);
    expect(box("Bibliothèques").checked).toBe(false);
    expect(dialog.getAllByText("Rien dans cette sauvegarde.")).toHaveLength(4);
    expect(box("Favoris et notes").checked).toBe(true);
    expect(dialog.getByText("Rien ne change : tout est déjà là.")).toBeTruthy();
    expect(dialog.queryByText(/^Morceaux :/)).toBeNull();
    expect(dialog.queryByText(/^L'historique/)).toBeNull();

    await app.user.click(dialog.getByRole("button", { name: "Importer" }));
    expect((await dialog.findByRole("alert")).textContent).toBe("Erreur de fichier : disque plein");
    await app.user.click(box("Favoris et notes"));
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "Aucune sauvegarde à importer : choisis de nouveau le fichier.",
    );
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Importer" }).disabled).toBe(true);
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the answer to the last parts ticked, and stays open while it imports", async () => {
    const { previewOf } = await import("./dev/mockBackup");
    const all = { libraries: true, settings: true, playlists: true, marks: true, listens: true };
    /** The answers held back, given once the last one is in. */
    const held: (() => void)[] = [];
    let asked = 0;
    let finish: (done: unknown) => void = () => undefined;
    backend("none", VERSION, "ready", {
      backup_open: () => previewOf(all),
      backup_preview: () => {
        asked += 1;
        const stale = previewOf(all);
        stale.marks.favorites = 999;
        // The first two answers come after the third: they are dropped.
        if (asked === 1) {
          return new Promise((resolve) =>
            held.push(() => {
              resolve(stale);
            }),
          );
        }
        if (asked === 2) {
          return new Promise((_, reject) =>
            held.push(() => {
              // The Rust side rejects with its error, not an Error.
              // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
              reject({ code: "no_backup_read" });
            }),
          );
        }
        const last = previewOf({ ...all, settings: false });
        last.marks.favorites = 7;
        return last;
      },
      backup_import: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const app = await openSettings();
    const backup = settingsSection(app, "Sauvegarde des données");
    await app.user.click(backup.getByRole("button", { name: "Importer…" }));
    const dialog = app.within(await app.screen.findByRole("dialog"));
    const box = (name: string) => dialog.getByRole<HTMLInputElement>("checkbox", { name });
    await app.user.click(box("Bibliothèques"));
    await app.user.click(box("Réglages"));
    await app.user.click(box("Bibliothèques"));
    expect(await dialog.findByText("7 favoris ajoutés (82 déjà là).")).toBeTruthy();
    for (const answer of held) answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dialog.queryByRole("alert")).toBeNull();
    expect(dialog.queryByText(/^999 favoris/)).toBeNull();
    expect(dialog.getByText("7 favoris ajoutés (82 déjà là).")).toBeTruthy();

    await app.user.click(dialog.getByRole("button", { name: "Importer" }));
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Importation…" }).disabled).toBe(
      true,
    );
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByRole("dialog")).toBeTruthy();
    finish(previewOf({ ...all, libraries: false, settings: false }));
    expect((await backup.findByRole("status")).textContent).toBe(
      "Sauvegarde importée : 3 listes de lecture, 38 favoris, 17 notes et 1 840 écoutes.",
    );
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Lecture", () => {
  it("chooses the player, picks another program, and tries it (KAN-45)", async () => {
    const { calls } = backend();
    const { screen, user, waitFor, within } = await openSettings("Lecture et son");
    const group = await screen.findByRole("radiogroup", { name: "Lire avec" });
    const choice = (name: RegExp) => within(group).getByRole<HTMLInputElement>("radio", { name });
    // Kanade's own by default (KAN-8).
    await waitFor(() => {
      expect(choice(/^Lecteur intégré de Kanade/).checked).toBe(true);
    });
    expect(group.textContent).toContain(
      "Aujourd'hui VLC : C:\\Program Files\\VideoLAN\\VLC\\vlc.exe",
    );
    await user.click(choice(/^foobar2000/));
    await waitFor(() => {
      expect(choice(/^foobar2000/).checked).toBe(true);
    });
    await user.click(screen.getByRole("button", { name: "Autre programme…" }));
    await waitFor(() => {
      expect(choice(/^MusicBee/).checked).toBe(true);
    });
    await user.click(screen.getByRole("button", { name: "Essayer" }));
    expect(await screen.findByText("MusicBee démarre.")).toBeTruthy();
    await user.click(choice(/^Lecteur par défaut de Windows/));
    await waitFor(() => {
      expect(choice(/^Lecteur par défaut de Windows/).checked).toBe(true);
    });
    await user.click(choice(/^Lecteur intégré de Kanade/));
    await waitFor(() => {
      expect(choice(/^Lecteur intégré de Kanade/).checked).toBe(true);
    });
    expect(calls.filter((c) => c === "player_set")).toHaveLength(3);
  });

  it("says when the player chosen is gone, and why a choice was refused", async () => {
    const musicbee = {
      id: "musicbee",
      name: "MusicBee",
      path: String.raw`C:\Program Files (x86)\MusicBee\MusicBee.exe`,
      enqueue: true,
    };
    backend("none", VERSION, "ready", {
      players_list: () => ({
        chosen: { kind: "program", player: musicbee, available: false },
        detected: [],
      }),
      player_pick: () => null,
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      player_set: () => Promise.reject({ code: "player_not_found" }),
    });
    const { screen, user, within } = await openSettings("Lecture et son");
    expect(await screen.findByText(/^MusicBee est introuvable/)).toBeTruthy();
    const group = screen.getByRole("radiogroup", { name: "Lire avec" });
    // Not found again, still offered: it is the one chosen.
    expect(within(group).getByRole<HTMLInputElement>("radio", { name: /^MusicBee/ }).checked).toBe(
      true,
    );
    expect(group.textContent).toContain("Celui qui ouvre les fichiers dans l'Explorateur");
    await user.click(screen.getByRole("button", { name: "Autre programme…" }));
    await user.click(within(group).getByRole("radio", { name: /^Lecteur par défaut/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Ce lecteur est introuvable : il a peut-être été désinstallé ou déplacé.",
    );
  });

  it("says when the players cannot be read", async () => {
    backend("none", VERSION, "ready", {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      players_list: () => Promise.reject({ code: "database", message: "fermée" }),
    });
    const { screen } = await openSettings("Lecture et son");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
    expect(screen.getByRole("button", { name: "Essayer" })).toHaveProperty("disabled", true);
  });

  it("evens out the loudness by ReplayGain, as chosen (KAN-63)", async () => {
    const { calls } = backend();
    const { screen, user, waitFor, within, fireEvent } = await openSettings("Lecture et son");
    const group = await screen.findByRole("radiogroup", { name: "Volume égalisé" });
    const mode = (name: RegExp) => within(group).getByRole<HTMLInputElement>("radio", { name });
    // Automatic by default, −6 dB for the tracks without ReplayGain.
    await waitFor(() => {
      expect(mode(/^Automatique/).checked).toBe(true);
    });
    const preamp = screen.getByRole<HTMLInputElement>("slider", { name: /^Préamplification/ });
    const fallback = screen.getByRole<HTMLInputElement>("slider", {
      name: /^Morceaux sans ReplayGain/,
    });
    expect(fallback.value).toBe("-6");
    expect(fallback.parentElement?.textContent).toContain("−6,00 dB");
    const sent = () => calls.filter((c) => c === "audio_control").length;

    // A slider moved: shown at once, sent once, when it stops.
    fireEvent.change(preamp, { target: { value: "2.5" } });
    fireEvent.change(preamp, { target: { value: "3" } });
    expect(preamp.parentElement?.textContent).toContain("+3,00 dB");
    expect(sent()).toBe(0);
    await waitFor(() => {
      expect(sent()).toBe(1);
    });
    await user.click(mode(/^Par album/));
    await waitFor(() => {
      expect(sent()).toBe(2);
    });
    expect(mode(/^Par album/).checked).toBe(true);
    expect(preamp.value).toBe("3");
    // Off: nothing to set.
    await user.click(mode(/^Désactivé/));
    expect(preamp.disabled).toBe(true);
    expect(fallback.disabled).toBe(true);
    await waitFor(() => {
      expect(sent()).toBe(3);
    });

    // Left before it was sent: sent all the same.
    await user.click(mode(/^Par morceau/));
    fireEvent.change(fallback, { target: { value: "-4" } });
    await user.click(screen.getByRole("button", { name: "Musique" }));
    await waitFor(() => {
      expect(sent()).toBe(4);
    });
    await user.click(screen.getByRole("button", { name: "Réglages" }));
    const again = await screen.findByRole<HTMLInputElement>("slider", {
      name: /^Morceaux sans ReplayGain/,
    });
    await waitFor(() => {
      expect(again.value).toBe("-4");
    });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /^Par morceau/ }).checked).toBe(
      true,
    );
  });

  it("blends the tracks for as long as chosen, an album's left gapless (KAN-92)", async () => {
    const { calls } = backend();
    const { screen, user, waitFor, fireEvent } = await openSettings("Lecture et son");
    const length = await screen.findByRole<HTMLInputElement>("slider", { name: /^Durée/ });
    const gapless = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Enchaîner sans fondu les morceaux qui se suivent dans leur album",
    });
    // Two seconds by default, an album's tracks gapless.
    await waitFor(() => {
      expect(length.value).toBe("2");
    });
    expect(length.getAttribute("aria-valuetext")).toBe("2 s");
    expect(gapless.checked).toBe(true);
    const sent = () => calls.filter((c) => c === "audio_control").length;

    fireEvent.change(length, { target: { value: "5.5" } });
    expect(length.parentElement?.textContent).toContain("5,5 s");
    await waitFor(() => {
      expect(sent()).toBe(1);
    });
    await user.click(gapless);
    await waitFor(() => {
      expect(sent()).toBe(2);
    });
    expect(gapless.checked).toBe(false);
    // None: nothing to leave gapless.
    fireEvent.change(length, { target: { value: "0" } });
    expect(length.parentElement?.textContent).toContain("Désactivé");
    expect(gapless.disabled).toBe(true);
    await waitFor(() => {
      expect(sent()).toBe(3);
    });
  });

  it("shapes the sound by a preset or band by band (KAN-92)", async () => {
    const { calls } = backend();
    const { screen, user, waitFor, within, fireEvent } = await openSettings("Lecture et son");
    const on = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: "Activer l'égaliseur",
    });
    const preset = screen.getByRole<HTMLSelectElement>("combobox", { name: /^Préréglage/ });
    const bands = within(screen.getByRole("group", { name: "Bandes de l'égaliseur" }));
    const band = (name: string) => bands.getByRole<HTMLInputElement>("slider", { name });
    // Off, and flat, by default.
    await waitFor(() => {
      expect(on.disabled).toBe(false);
    });
    expect(on.checked).toBe(false);
    expect(preset.value).toBe("flat");
    expect(bands.getAllByRole("slider")).toHaveLength(10);
    expect(band("31 Hz").getAttribute("aria-valuetext")).toBe("0 dB");
    const sent = () => calls.filter((c) => c === "audio_control").length;

    // A preset turns it on, its bands set.
    await user.selectOptions(preset, "bass");
    await waitFor(() => {
      expect(sent()).toBe(1);
    });
    expect(on.checked).toBe(true);
    expect(band("31 Hz").value).toBe("6");
    expect(band("31 Hz").getAttribute("aria-valuetext")).toBe("+6 dB");
    expect(within(preset).queryByRole("option", { name: "Personnalisé" })).toBeNull();
    // A band moved by hand: « Personnalisé ».
    fireEvent.change(band("16 kHz"), { target: { value: "-4.5" } });
    expect(preset.value).toBe("custom");
    expect(band("16 kHz").getAttribute("aria-valuetext")).toBe("−4,5 dB");
    await waitFor(() => {
      expect(sent()).toBe(2);
    });
    await user.click(on);
    await waitFor(() => {
      expect(sent()).toBe(3);
    });
    expect(on.checked).toBe(false);
    // Left and come back: as the player keeps it.
    await user.click(screen.getByRole("button", { name: "Musique" }));
    await user.click(screen.getByRole("button", { name: "Réglages" }));
    const again = await screen.findByRole<HTMLSelectElement>("combobox", { name: /^Préréglage/ });
    await waitFor(() => {
      expect(again.value).toBe("custom");
    });
  });

  it("says why the loudness setting was refused", async () => {
    backend("none", VERSION, "ready", {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      audio_control: () => Promise.reject({ code: "database", message: "verrouillée" }),
    });
    const { screen, user, waitFor, within } = await openSettings("Lecture et son");
    const group = await screen.findByRole("radiogroup", { name: "Volume égalisé" });
    const byTrack = within(group).getByRole<HTMLInputElement>("radio", { name: /^Par morceau/ });
    await waitFor(() => {
      expect(byTrack.disabled).toBe(false);
    });
    await user.click(byTrack);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : verrouillée",
    );
    // The crossfade and the equalizer too (KAN-92), each in its own part.
    await user.click(
      screen.getByRole("checkbox", {
        name: "Enchaîner sans fondu les morceaux qui se suivent dans leur album",
      }),
    );
    await user.click(screen.getByRole("checkbox", { name: "Activer l'égaliseur" }));
    await waitFor(() => {
      expect(screen.getAllByRole("alert")).toHaveLength(3);
    });
  });
});

describe("Database banner", () => {
  it("stays hidden when the database opened normally", async () => {
    const { calls } = backend();
    const { screen, waitFor } = await renderApp();
    await waitFor(() => {
      expect(calls).toContain("database_status");
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing when the status cannot be read", async () => {
    let asked = false;
    mockIPC((cmd, args) => {
      if (cmd === "database_status") {
        asked = true;
        throw new Error("no such command");
      }
      return handleMockCommand(cmd, args);
    });
    const { screen, waitFor } = await renderApp();
    await waitFor(() => {
      expect(asked).toBe(true);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells a restoration from a backup, and can be closed", async () => {
    backend("none", VERSION, "restored");
    const { screen, user } = await renderApp();
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("restaurée depuis la sauvegarde du 23 novembre 2026");
    await user.click(screen.getByRole("button", { name: "J'ai compris" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells a fresh start when no backup could be read", async () => {
    backend("none", VERSION, "empty");
    const { screen } = await renderApp();
    expect((await screen.findByRole("alert")).textContent).toContain("repart d'une base vide");
  });

  it("keeps an error on screen, with no way to close it", async () => {
    backend("none", VERSION, "newer");
    const { screen } = await renderApp();
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("version plus récente de Kanade");
    expect(screen.queryByRole("button", { name: "J'ai compris" })).toBeNull();
  });
});

describe("Automatic update check", () => {
  it("offers a newer version in the top bar a few seconds after launch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    backend("available");
    const { screen, act } = await renderApp();
    expect(screen.queryByRole("button", { name: /disponible$/ })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    vi.useRealTimers();
    expect(
      await screen.findByRole("button", { name: `⬆ ${MOCK_NEXT_VERSION} disponible` }),
    ).toBeTruthy();
  });

  it("says a newer version once, at the bottom right, and lets it go by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    backend("available");
    const first = await renderApp();
    await first.act(() => vi.advanceTimersByTimeAsync(5_000));
    const said = `Kanade ${MOCK_NEXT_VERSION} est disponible.`;
    expect(first.screen.getByText(said)).toBeTruthy();
    await first.act(() => vi.advanceTimersByTimeAsync(NOTICE_MS));
    expect(first.screen.queryByText(said)).toBeNull();
    // The top bar's button stays.
    expect(
      first.screen.getByRole("button", { name: `⬆ ${MOCK_NEXT_VERSION} disponible` }),
    ).toBeTruthy();
    first.cleanup();

    // Kanade started again: the same version is not announced twice.
    const again = await renderApp();
    await again.act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(again.screen.queryByText(said)).toBeNull();
    expect(again.screen.getByRole("button", { name: /disponible$/ })).toBeTruthy();
  });

  it("opens the notes from the notice, or closes it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    backend("available");
    const { screen, act, cleanup } = await renderApp();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    vi.useRealTimers();
    const { default: userEvent } = await import("@testing-library/user-event");
    await userEvent.click(screen.getByRole("button", { name: "Voir les nouveautés" }));
    expect(screen.getByRole("button", { name: "Installer et redémarrer" })).toBeTruthy();
    expect(screen.queryByText(/est disponible\.$/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Plus tard" }));

    localStorage.clear();
    cleanup();
    libraries?.dispose();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    backend("available");
    const next = await renderApp();
    await next.act(() => vi.advanceTimersByTimeAsync(5_000));
    vi.useRealTimers();
    await userEvent.click(next.screen.getByRole("button", { name: "Fermer" }));
    expect(next.screen.queryByText(/est disponible\.$/)).toBeNull();
  });

  it("still says a newer version when the window's storage is refused", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const refused = () => {
      throw new Error("storage refused");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refused);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refused);
    backend("available");
    const { screen, act } = await renderApp();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByText(`Kanade ${MOCK_NEXT_VERSION} est disponible.`)).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("says that the last update did not install, and tries again", async () => {
    const { calls } = backend("unfinished");
    const { screen, user } = await renderApp();
    const said = `La mise à jour vers Kanade ${MOCK_NEXT_VERSION} ne s'est pas installée.`;
    expect(await screen.findByText(said)).toBeTruthy();
    expect(calls).not.toContain("plugin:updater|check");
    // Looked for now, then shown with its notes: nothing installs alone.
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("button", { name: "Installer et redémarrer" })).toBeTruthy();
    expect(screen.queryByText(said)).toBeNull();
    expect(calls).not.toContain("plugin:updater|download");
  });

  it("keeps that notice until it is closed, in the place of the new version's", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    backend("unfinished");
    const { screen, act, fireEvent } = await renderApp();
    await act(() => vi.advanceTimersByTimeAsync(5_000 + NOTICE_MS));
    expect(screen.getByText(/ne s'est pas installée\.$/)).toBeTruthy();
    expect(screen.queryByText(/est disponible\.$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByText(/ne s'est pas installée\.$/)).toBeNull();
    expect(screen.queryByText(/est disponible\.$/)).toBeNull();
    // The top bar's button stays.
    expect(screen.getByRole("button", { name: /disponible$/ })).toBeTruthy();
  });

  it("says why the update cannot be tried again", async () => {
    backend("offline", VERSION, "ready", { update_unfinished: () => MOCK_NEXT_VERSION });
    const { screen, user } = await renderApp();
    await user.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(
      await screen.findByText("⚠ Impossible de joindre GitHub, réessaie plus tard."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Réessayer" })).toHaveProperty("disabled", false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("checks every hour, and when the window comes back an hour later", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    const { calls } = backend("none");
    const { act } = await renderApp();
    const checks = () => calls.filter((c) => c === "plugin:updater|check").length;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(checks()).toBe(1);
    // Back soon after: no check.
    await act(() => {
      window.dispatchEvent(new Event("focus"));
      return vi.advanceTimersByTimeAsync(0);
    });
    expect(checks()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(CHECK_EVERY_MS));
    expect(checks()).toBe(2);
    // The PC slept two hours, its timers with it: back, it checks.
    vi.setSystemTime(Date.now() + 2 * CHECK_EVERY_MS);
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      return vi.advanceTimersByTimeAsync(0);
    });
    expect(checks()).toBe(3);
  });

  it("does not check when the settings turn it off", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const { calls } = backend("available");
    await libraries?.handle("settings_set", { settings: { checkUpdates: false } });
    const { act } = await renderApp();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(calls).toContain("settings_get");
    expect(calls).not.toContain("plugin:updater|check");
  });

  it("installs from the top bar button, which then shows the progress", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const { calls } = backend("available");
    const { screen, act, waitFor } = await renderApp();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    vi.useRealTimers();
    const { default: userEvent } = await import("@testing-library/user-event");
    await userEvent.click(await screen.findByRole("button", { name: /disponible$/ }));
    await userEvent.click(screen.getByRole("button", { name: "Installer et redémarrer" }));
    // The button gives way to the progress, in the top bar.
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /disponible$/ })).toBeNull();
    });
    expect(screen.getAllByText(/^(Sauvegarde des données|Téléchargement)…/)).not.toHaveLength(0);
    await waitFor(
      () => {
        expect(calls).toContain("plugin:process|restart");
      },
      { timeout: 3000 },
    );
  });
});
