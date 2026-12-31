// @vitest-environment jsdom
// The Réglages page (KAN-178) as a user meets it: its summary, its search,
// and the links « Réglages › … » that lead to a section.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import type { Settings } from "../lib/libraries";
import { SETTINGS_GROUPS } from "../lib/settingsSections";

let libraries: MockLibraries | undefined;
let scrolled: string[] = [];

function backend(overrides: Record<string, (args?: InvokeArgs) => unknown> = {}) {
  const saved: Settings[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.002 });
  const mock = libraries;
  mockIPC(
    (cmd, args?: InvokeArgs) => {
      if (cmd === "settings_set") saved.push((args as { settings: Settings }).settings);
      return cmd in overrides
        ? overrides[cmd](args)
        : handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return saved;
}

/** Kanade on its Réglages page. */
async function opened() {
  vi.resetModules();
  scrolled = [];
  // jsdom lays nothing out: only what is asked for is seen.
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.id);
  };
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const user = userEvent.setup();
  const page = (name: string) => openPage({ ...rtl, user }, name);
  await page("Réglages");
  const summary = rtl.within(rtl.screen.getByRole("navigation", { name: "Sommaire des réglages" }));
  return {
    ...rtl,
    user,
    page,
    summary,
    entry: (name: string) => user.click(summary.getByRole("button", { name })),
    /** The summary, and the entry it says one is at. */
    entries: () => summary.getAllByRole("button").map((button) => button.textContent),
    current: () => summary.queryByRole("button", { current: true })?.textContent,
    /** The titles of the sections shown. */
    shown: () => [...document.querySelectorAll(".settings-parts h2")].map((h) => h.textContent),
    search: rtl.screen.getByRole<HTMLInputElement>("searchbox", { name: "Rechercher un réglage" }),
  };
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

describe("Réglages (KAN-178)", () => {
  it("shows a group at a time, each section under the title its summary gives", async () => {
    backend();
    const app = await opened();
    const groups: string[] = SETTINGS_GROUPS.map(({ title }) => title);
    // It opens on the first section of the appearance, whose three are shown
    // one at a time (KAN-171).
    expect(app.current()).toBe("Thème");
    for (const { id, title, sections } of SETTINGS_GROUPS) {
      await app.entry(title);
      const titles: string[] = sections.map((section) => section.title);
      const apart = id === "appearance";
      expect(app.current()).toBe(apart ? titles[0] : title);
      expect(app.shown()).toEqual(apart ? [titles[0]] : titles);
      // Its sections under it, but when it says its only one already.
      const under = titles.length > 1 ? titles : [];
      expect(app.entries().filter((name) => !groups.includes(name))).toEqual(
        under.filter((name) => !groups.includes(name)),
      );
    }
    expect(scrolled).toEqual([]);
  });

  it("brings a section to the top, once per place, and « Précédent » goes back", async () => {
    backend();
    const app = await opened();
    await app.entry("Lecture et son");
    await app.entry("Égaliseur");
    expect(app.current()).toBe("Égaliseur");
    expect(scrolled).toEqual(["settings-equalizer"]);
    // From the summary, the keyboard stays there.
    expect(document.activeElement?.textContent).toBe("Égaliseur");
    await app.entry("Données et mises à jour");
    await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    expect(app.current()).toBe("Égaliseur");
    expect(app.shown()).toContain("Égaliseur");
  });

  it("keeps only what is looked for, and leads there", async () => {
    backend();
    const app = await opened();
    await app.user.type(app.search, "fondu");
    expect(app.shown()).toEqual(["Fondu enchaîné"]);
    expect(app.entries()).toEqual(["Lecture et son", "Fondu enchaîné"]);
    expect(app.current()).toBeUndefined();
    await app.user.clear(app.search);
    await app.user.type(app.search, "zzz");
    expect(app.screen.getByText("Aucun réglage pour « zzz ».")).toBeTruthy();
    // Escape empties it; once empty, it is the page's.
    await app.user.keyboard("{Escape}");
    expect(app.search.value).toBe("");
    expect(app.current()).toBe("Thème");
    await app.user.keyboard("{Escape}a{Backspace}");

    await app.user.type(app.search, "jeton");
    await app.entry("En ligne");
    expect(app.search.value).toBe("");
    expect(app.shown()).toContain("Recherche en ligne");
  });

  it("says why the settings cannot be read, their boxes left alone", async () => {
    backend({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      settings_get: () => Promise.reject({ code: "database", message: "fermée" }),
    });
    const app = await opened();
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
    const boxes: [string, RegExp][] = [
      ["Bibliothèque et listes", /^Scanner les bibliothèques/],
      ["Lecture et son", /^Suivre le morceau en cours/],
      ["En ligne", /^Chercher les tags/],
      ["Données et mises à jour", /^Vérifier tout seul/],
    ];
    for (const [group, name] of boxes) {
      await app.entry(group);
      expect(app.screen.getByRole("checkbox", { name })).toHaveProperty("disabled", true);
    }
  });

  it("is opened on its section by the texts that name one", async () => {
    backend();
    const app = await opened();
    await app.page("Musique");
    await app.user.keyboard("{F1}");
    const help = app.within(await app.screen.findByRole("dialog"));
    await app.user.click(help.getByRole("button", { name: "Réglages › Raccourcis clavier" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    const title = app.screen.getByRole("heading", { level: 2, name: "Raccourcis clavier" });
    expect(scrolled).toEqual(["settings-keys"]);
    // Come from another page, the keyboard starts there.
    await app.waitFor(() => {
      expect(document.activeElement?.contains(title)).toBe(true);
    });
  });

  it("leads to the settings kept where they act, which the lists follow", async () => {
    const saved = backend();
    const app = await opened();
    await app.entry("Bibliothèque et listes");
    await app.user.click(
      app.screen.getByRole("button", { name: "dans « Colonnes », au-dessus des morceaux" }),
    );
    await app.screen.findByRole("grid");
    const artists = () =>
      [...document.querySelectorAll('.track-body [role="row"]')].map((row) => row.textContent);
    await app.user.click(app.screen.getByRole("button", { name: "Artiste" }));
    const before = artists();
    await app.user.click(app.screen.getByRole("button", { name: "Colonnes" }));
    const panel = app.within(app.screen.getByRole("group", { name: "Colonnes de la liste" }));
    const box = panel.getByRole<HTMLInputElement>("checkbox", { name: /^Trier sans les articles/ });
    expect(box.checked).toBe(true);
    await app.user.click(box);
    expect(box.checked).toBe(false);
    expect(saved.map(({ ignoreArticles }) => ignoreArticles)).toEqual([false]);
    await app.waitFor(() => {
      expect(artists()).not.toEqual(before);
    });
  });

  it("puts such a box back, and says why, when it cannot be saved", async () => {
    backend({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      settings_set: () => Promise.reject({ code: "database", message: "fermée" }),
    });
    const app = await opened();
    await app.entry("Bibliothèque et listes");
    await app.user.click(app.screen.getByRole("button", { name: "sur l'onglet Artistes" }));
    const box = await app.screen.findByRole<HTMLInputElement>("checkbox", {
      name: "Ranger « A feat. B » sous A",
    });
    await app.user.click(box);
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
    expect(box.checked).toBe(true);
    await app.page("Réglages");
    await app.user.click(app.screen.getByRole("button", { name: "sur la page de chacune" }));
    const size = app.screen.getByRole("combobox", { name: /^Les listes automatiques/ });
    await app.user.selectOptions(size, "25 morceaux");
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
    expect(size).toHaveProperty("value", "50");
  });
});
