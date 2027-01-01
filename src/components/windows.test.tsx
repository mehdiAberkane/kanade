// @vitest-environment jsdom
// Every window and every question of Kanade (KAN-177), opened as a user
// opens it: its buttons in the one order, what has the focus, and both
// given back once Escape closes it. What opens one says so, with « … »
// (KAN-190). How they work is in Dialog.test.tsx; what each does, in its own
// tests.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openSubMenu } from "../dev/testMenus";
import type { Settings } from "../lib/libraries";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}) {
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0005 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      const override = overrides[cmd];
      if (override) return override(args);
      const answer = handleMockCommand(cmd, args, { libraries: mock, update: "available" });
      // No check by itself five seconds in: « Vérifier les mises à jour »
      // would be gone by the time a slow run comes to it.
      if (cmd !== "settings_get") return answer;
      return Promise.resolve(answer).then((settings) => ({
        ...(settings as Settings),
        checkUpdates: false,
      }));
    },
    { shouldMockEvents: true },
  );
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

const press = async (app: App, name: string | RegExp) => {
  // An entry of the menu just opened (« Plus », a sub-menu), if one is.
  const menu = app.screen.queryAllByRole("menu").pop();
  const [button] = menu
    ? await app.within(menu).findAllByRole("menuitem", { name })
    : await app.screen.findAllByRole("button", { name });
  const label = labelOf(button);
  await app.user.click(button);
  return label;
};

/** What a button or an entry of a menu is called, without its key. */
const labelOf = (button: HTMLElement) =>
  (button.querySelector(".menu-label") ?? button).textContent.trim();

interface Shown {
  role: string | null;
  buttons: (string | null)[];
  /** The button that takes something away. */
  red: string | null | undefined;
  focus: string | null | undefined;
}

/** The window of this title: its last row of buttons, and what has the focus. */
async function shows(app: App, title: RegExp, expected: Shown) {
  const name = { name: title };
  await app.waitFor(() => {
    const [window] = [
      ...app.screen.queryAllByRole("dialog", name),
      ...app.screen.queryAllByRole("alertdialog", name),
    ];
    expect(window, String(title)).toBeDefined();
    // One thing it is for, at most (KAN-199).
    expect(window.querySelectorAll(".btn-primary").length).toBeLessThan(2);
    const rows = [...window.querySelectorAll(".dialog-actions")];
    const at = document.activeElement as HTMLInputElement;
    expect(window.contains(at)).toBe(true);
    const shown: Shown = {
      role: window.getAttribute("role"),
      buttons: [...(rows.pop()?.querySelectorAll("button") ?? [])].map((b) => b.textContent),
      red: window.querySelector(".btn-danger")?.textContent,
      focus: at.type === "button" ? at.textContent : at.labels?.[0].textContent.trim(),
    };
    expect(shown, String(title)).toEqual(expected);
  });
}

/** Escape closes it, and the page has the keyboard back. */
async function leave(app: App) {
  await app.user.keyboard("{Escape}");
  expect(document.querySelector("[aria-modal]")).toBeNull();
}

const window = (buttons: string[], focus: string): Shown => ({
  role: "dialog",
  buttons,
  red: undefined,
  focus,
});
/** A question whose action takes something away. */
const question = (action: string): Shown => ({
  role: "alertdialog",
  buttons: ["Annuler", action],
  red: action,
  focus: "Annuler",
});

describe("the windows and the questions of Kanade (KAN-177)", () => {
  it("opened from a track's menu", async () => {
    backend();
    const app = await renderApp();
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(2);
    });
    const [, row] = app.within(grid).getAllByRole("row");
    const windows: [item: string | [string, RegExp], title: RegExp, expected: Shown][] = [
      [["Tags", /^Modifier/], /^Modifier les tags$/, window(["Annuler", "Enregistrer"], "Titre")],
      [
        ["Tags", /^Chercher/],
        /^Chercher les tags en ligne$/,
        window(["Annuler", "Activer et chercher"], "Activer et chercher"),
      ],
      [["Tags", /^Historique/], /^Historique des tags$/, window(["Fermer"], "Fermer")],
      [["Pochette", /^Voir et changer/], /^Pochette · /, window(["Fermer"], "Choisir une image…")],
      [
        ["Fichier", /^Ranger/],
        /^Ranger les fichiers$/,
        window(
          ["Annuler", "Ranger"],
          "{artiste de l'album}\\[{année} - ]{album}\\[{piste} - ]{titre}",
        ),
      ],
      [
        ["Fichier", /^Analyser/],
        /^Analyser le volume : /,
        window(["Annuler", "Analyser"], "Réanalyser aussi ceux qui ont déjà leur ReplayGain"),
      ],
      [
        ["Envoyer", /^Vers un dossier/],
        /^Envoyer vers un dossier : /,
        window(["Annuler", "Envoyer"], "Choisir le dossier…"),
      ],
      ["Mettre à la corbeille…", /^Mettre à la corbeille$/, question("Envoyer à la corbeille")],
      [["Fichier", /^Exclure/], /^Exclure le dossier « .+ » \?$/, question("Exclure")],
    ];
    for (const [item, title, expected] of windows) {
      await app.user.pointer({ keys: "[MouseRight]", target: row });
      const entry = typeof item === "string" ? item : item[1];
      if (typeof item !== "string") await openSubMenu(app, item[0]);
      expect(await press(app, entry)).toMatch(/…$/);
      await shows(app, title, expected);
      await leave(app);
      expect(document.activeElement, String(item)).toBe(grid);
    }
  });

  it("opened from the pages", async () => {
    backend();
    const app = await renderApp();
    const windows: [path: (string | RegExp)[], title: RegExp, expected: Shown][] = [
      [["Bibliothèques", "Retirer…"], /^Retirer « .+ » de Kanade \?$/, question("Retirer")],
      [
        ["Listes", /^Longues écoutes/, "Plus", "Figer…"],
        /^Figer « Longues écoutes » \?$/,
        { ...window(["Annuler", "Figer"], "Figer"), role: "alertdialog" },
      ],
      [
        ["Listes", /^Longues écoutes/, "Plus", "Exporter en liste M3U8…"],
        /^Exporter « Longues écoutes » en liste M3U8$/,
        window(["Annuler", "Choisir le fichier…"], "Choisir le fichier…"),
      ],
      [
        ["Réglages", "Revenir à l'apparence par défaut…"],
        /^Revenir à l'apparence par défaut$/,
        question("Tout remettre"),
      ],
      [
        ["Réglages", "Données et mises à jour", "Importer…"],
        /^Importer une sauvegarde$/,
        window(["Annuler", "Importer"], "Bibliothèques"),
      ],
      [
        [
          "Réglages",
          "Données et mises à jour",
          "Vérifier les mises à jour",
          /^Installer la version/,
        ],
        /^Kanade .+ est disponible$/,
        window(["Plus tard", "Installer et redémarrer"], "Installer et redémarrer"),
      ],
    ];
    for (const [path, title, expected] of windows) {
      let label = "";
      for (const step of path) label = await press(app, step);
      expect(label).toMatch(/…$/);
      // The entry of a menu is gone: its button has the keyboard back.
      const opener = path.includes("Plus") ? "Plus" : path[path.length - 1];
      await shows(app, title, expected);
      await leave(app);
      const name = document.activeElement?.textContent ?? "";
      expect(typeof opener === "string" ? name === opener : opener.test(name), name).toBe(true);
    }
  });

  it("opened from the keyboard, or by what plays", async () => {
    backend({ audio_add: () => ({ online: 1, leftOut: [], windows: null, added: [] }) });
    const app = await renderApp();
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.user.keyboard("{F1}");
    await shows(app, /^Raccourcis clavier$/, window(["Fermer"], "Fermer"));
    await leave(app);
    await app.user.keyboard("{Control>}k{/Control}");
    await shows(app, /^Palette de commandes$/, window([], "Aller à une page, un réglage…"));
    await leave(app);
    const [, row] = await app.within(grid).findAllByRole("row");
    await app.user.dblClick(row);
    await shows(app, /^Fichiers sur OneDrive$/, {
      ...window(["Annuler", "Les lire"], "Les lire"),
      role: "alertdialog",
    });
    await leave(app);
  });
});
