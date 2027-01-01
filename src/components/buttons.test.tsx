// @vitest-environment jsdom
// The main button of a zone (KAN-199, docs/interface.md): one at most, on
// each page as a user opens it. How a button looks is in styles.test.ts,
// those of the windows in windows.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage, openTab } from "../dev/testPages";
import { SETTINGS_GROUPS } from "../lib/settingsSections";

let libraries: MockLibraries | undefined;

async function renderApp(scenario: "sample" | "empty") {
  libraries = createMockLibraries({ scenario, stepMs: 5, trackScale: 0.02 });
  const mock = libraries;
  mockIPC((cmd, args) => handleMockCommand(cmd, args, { libraries: mock, update: "available" }), {
    shouldMockEvents: true,
  });
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

/** What stands on its own in a page: its bar, a card, a form, a row of a list. */
const ZONES = [
  "main",
  ".topbar",
  ".now-playing",
  ".toast",
  ".empty",
  ".settings-section",
  ".library-card",
  ".health-issue",
  ".dup-group",
  "form",
].join(", ");

/** The names of the main buttons shown; fails when two are in one zone. */
function mainButtons(page: string): string[] {
  const zones = new Map<Element | null, string[]>();
  for (const button of document.querySelectorAll(".btn-primary, .play-big")) {
    const zone = button.closest(ZONES);
    const name = button.getAttribute("aria-label") ?? button.textContent;
    zones.set(zone, [...(zones.get(zone) ?? []), name]);
  }
  for (const names of zones.values()) expect([page, names]).toEqual([page, [names[0]]]);
  // A notice (an update found) comes when it comes: not the page's.
  return [...zones].flatMap(([zone, names]) => (zone?.matches(".toast") ? [] : names));
}

describe("the main button of a zone (KAN-199)", () => {
  it("is alone in it on every page", async () => {
    const app = await renderApp("sample");
    const { screen, user } = app;
    await screen.findByRole("grid", { name: "Toute la musique" });
    expect(mainButtons("Musique")).toEqual(["Lire « Toute la musique »"]);

    await openTab(app, "Albums");
    const albums = await screen.findByRole("listbox", { name: /album/i });
    const [album] = await app.within(albums).findAllByRole("option");
    await user.click(album);
    await screen.findByRole("navigation", { name: "Fil d'Ariane" });
    expect(mainButtons("Un album")).toHaveLength(1);

    for (const page of ["Favoris", "Bibliothèques", "Listes", "Doublons", "Statistiques"]) {
      await openPage(app, page);
      await screen.findByRole("heading", { level: 1 });
      mainButtons(page);
    }

    await openPage(app, "Santé");
    await user.click(
      await screen.findByRole("button", { name: /Album écrit de plusieurs façons/ }),
    );
    await screen.findByRole("button", { name: /^Corriger les/ });
    expect(mainButtons("Santé")).toHaveLength(1);

    await openPage(app, "Réglages");
    for (const { title } of SETTINGS_GROUPS) {
      await user.click(await screen.findByRole("button", { name: title }));
      mainButtons(title);
    }
  });

  it("is the first step without a library", async () => {
    const { screen, ...app } = await renderApp("empty");
    await screen.findByRole("heading", { level: 1, name: "Bienvenue dans Kanade" });
    expect(mainButtons("Musique")).toContain("Ajouter un dossier…");
    await openPage({ screen, ...app }, "Bibliothèques");
    await screen.findByRole("heading", { level: 1, name: "Bibliothèques" });
    expect(mainButtons("Bibliothèques")).toContain("Ajouter un dossier…");
  });
});
