// @vitest-environment jsdom
// The keys changed in the settings (KAN-216), as a user does it: one pressed
// in place of another, one already taken, the ready-made sets; they answer at
// once, and F1 and the buttons say them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(overrides: Partial<Record<string, Override>> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return {
    /** The keys last saved. */
    saved: () =>
      calls
        .filter((c) => c.cmd === "settings_set")
        .map((c) => (c.args as { settings: { keys: unknown } }).settings.keys)
        .pop(),
    /** What was sent to the player. */
    sent: () =>
      calls
        .filter((c) => c.cmd === "audio_control")
        .map((c) => (c.args as { control: { action: string } }).control.action),
  };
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

/** The settings of the keys, a track playing when `playing`. */
async function settings(app: App, playing = false) {
  if (playing) {
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
    });
    await app.user.dblClick(app.within(grid).getAllByRole("row")[2]);
    await app.screen.findByRole("region", { name: "Lecteur" });
  }
  await openPage(app, "Réglages");
  await app.user.click(app.screen.getByRole("button", { name: "Clavier" }));
  return app.within(await app.screen.findByRole("table", { name: "Raccourcis de la fenêtre" }));
}

type Table = Awaited<ReturnType<typeof settings>>;

const rowOf = (table: Table, does: string) =>
  table.getByRole("rowheader", { name: does }).parentElement as HTMLElement;

/** The keys of an action, as its buttons say them. */
const keysOf = (table: Table, does: string) =>
  Array.from(rowOf(table, does).querySelectorAll(".key-button")).map((b) => b.textContent);

const change = (app: App, table: Table, key: string, does: string) =>
  app.user.click(table.getByRole("button", { name: `${key} : changer cette touche (${does})` }));

const field = (app: App) => app.screen.getByRole("textbox", { name: /^Nouvelle touche/ });

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Réglages › Raccourcis clavier, the keys of the window", () => {
  it("takes the next key pressed, which answers at once", async () => {
    const { saved, sent } = backend();
    const app = await renderApp();
    const table = await settings(app, true);
    await change(app, table, "B", "Morceau suivant");
    expect(document.activeElement).toBe(field(app));
    // Ctrl, on the way to Ctrl+N: nothing yet.
    await app.user.keyboard("{Control>}n{/Control}");
    expect(keysOf(table, "Morceau suivant")).toEqual(["Ctrl+N", "pavé 6"]);
    expect(document.activeElement?.textContent).toBe("Ctrl+N");
    await app.waitFor(() => {
      expect(saved()).toEqual({ next: ["ctrl+n", "pad6"] });
    });
    expect(app.screen.getByText("1 action a ses propres touches.")).toBeTruthy();

    // None of the keys pressed there was the player's; now B is not either.
    expect(sent()).toEqual([]);
    await app.user.keyboard("b");
    expect(sent()).toEqual([]);
    await app.user.keyboard("{Control>}n{/Control}");
    expect(sent()).toEqual(["next"]);

    // F1 lists the keys in use, those without one left out.
    await change(app, table, "V", "Stop");
    await app.user.click(table.getByRole("button", { name: "Retirer" }));
    expect(keysOf(table, "Stop")).toEqual([]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ajouter une touche (Stop)");
    await app.user.keyboard("{F1}");
    const help = app.within(await app.screen.findByRole("dialog", { name: "Raccourcis clavier" }));
    expect(help.getByText("Ctrl+N")).toBeTruthy();
    expect(help.getByText("Arrêt en fondu")).toBeTruthy();
    expect(help.queryByText("Stop")).toBeNull();
  });

  it("says a key is taken before it takes it, and refuses the lists' own", async () => {
    const { saved } = backend();
    const app = await renderApp();
    const table = await settings(app);
    await change(app, table, "V", "Stop");
    await app.user.keyboard("{Enter}");
    expect(table.getByRole("status").textContent).toMatch(/^« Entrée » sert à ouvrir ou lire/);
    expect(table.queryByRole("button", { name: "La prendre" })).toBeNull();
    await app.user.keyboard("b");
    expect(table.getByRole("status").textContent).toBe("« B » sert déjà : Morceau suivant.");
    expect(field(app)).toHaveProperty("value", "B");
    expect(keysOf(table, "Morceau suivant")).toEqual(["B", "pavé 6"]);

    // Échap changes nothing; the keyboard is back on the key.
    await app.user.keyboard("{Escape}");
    expect(keysOf(table, "Stop")).toEqual(["V"]);
    expect(document.activeElement?.textContent).toBe("V");
    await app.user.keyboard("{Enter}b{Tab}");
    expect(document.activeElement?.textContent).toBe("La prendre");
    await app.user.keyboard("{Enter}");
    expect(keysOf(table, "Stop")).toEqual(["B"]);
    expect(keysOf(table, "Morceau suivant")).toEqual(["pavé 6"]);
    await app.waitFor(() => {
      expect(saved()).toEqual({ stop: ["b"], next: ["pad6"] });
    });

    // « Annuler », and a click elsewhere, leave it as it was too.
    await change(app, table, "B", "Stop");
    await app.user.click(table.getByRole("button", { name: "Annuler" }));
    expect(document.activeElement?.textContent).toBe("B");
    await change(app, table, "B", "Stop");
    await app.user.click(app.screen.getByRole("searchbox", { name: "Rechercher un réglage" }));
    expect(app.screen.queryByRole("textbox", { name: /^Nouvelle touche/ })).toBeNull();
    expect(keysOf(table, "Stop")).toEqual(["B"]);
  });

  it("gives an action up to four keys", async () => {
    backend();
    const app = await renderApp();
    const table = await settings(app);
    const more = () =>
      table.queryByRole("button", { name: "Ajouter une touche (Morceau suivant)" });
    for (const key of ["n", "{F8}"]) {
      await app.user.click(more() as HTMLElement);
      await app.user.keyboard(key);
    }
    expect(keysOf(table, "Morceau suivant")).toEqual(["B", "pavé 6", "N", "F8"]);
    expect(document.activeElement?.textContent).toBe("F8");
    expect(more()).toBeNull();
    // One of its own pressed in the place of another: it has it once.
    await change(app, table, "N", "Morceau suivant");
    await app.user.keyboard("b");
    expect(keysOf(table, "Morceau suivant")).toEqual(["pavé 6", "B", "F8"]);
  });

  it("has two ready-made sets, and gives the user's own keys back", async () => {
    const { saved, sent } = backend();
    const app = await renderApp();
    const table = await settings(app, true);
    const usual = app.screen.getByRole("radio", { name: /^Courant/ });
    const winamp = app.screen.getByRole("radio", { name: /^Winamp/ });
    const reset = app.screen.getByRole("button", { name: "Remettre les touches d'origine" });
    expect(winamp).toHaveProperty("checked", true);
    expect(reset).toHaveProperty("disabled", true);
    await app.user.click(usual);
    expect(keysOf(table, "Pause, reprise")).toEqual(["Espace"]);
    expect(usual).toHaveProperty("checked", true);
    await app.user.keyboard("{Control>}{ArrowRight}{/Control}");
    expect(sent()).toEqual(["next"]);
    // Nothing of the user's was lost: no notice.
    expect(app.screen.queryByText(/^Touches du jeu/)).toBeNull();

    // From a list and a tab too: they leave Ctrl and an arrow to the player.
    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    await app.user.keyboard("{Control>}{ArrowRight}{/Control}");
    expect(sent()).toEqual(["next", "next"]);
    expect(app.screen.getByRole("tab", { name: "Albums", selected: true })).toBeTruthy();
    for (const tab of ["Albums", "Artistes"]) {
      await app.user.click(app.screen.getByRole("tab", { name: tab }));
      const list = await app.screen.findByRole("listbox", { name: new RegExp(`^${tab}`) });
      list.focus();
      await app.user.keyboard("{Control>}{ArrowDown}{/Control}");
    }
    await app.user.click(app.screen.getByRole("tab", { name: "Morceaux" }));
    (await app.screen.findByRole("grid", { name: "Toute la musique" })).focus();
    await app.user.keyboard("{Control>}{ArrowDown}{/Control}");
    expect(sent().slice(2)).toEqual(["volume", "volume", "volume"]);

    const again = await settings(app);
    await change(app, again, "Espace", "Pause, reprise");
    await app.user.keyboard("p");
    await app.user.click(
      app.screen.getByRole("button", { name: "Remettre les touches d'origine" }),
    );
    expect(keysOf(again, "Pause, reprise")).toEqual(["Espace", "C"]);
    await app.waitFor(() => {
      expect(saved()).toEqual({});
    });
    const notice = (await app.screen.findByText("Touches du jeu « Winamp ».")).closest(
      ".toast",
    ) as HTMLElement;
    await app.user.click(app.within(notice).getByRole("button", { name: "Annuler" }));
    expect(await app.screen.findByText("Tes touches sont revenues.")).toBeTruthy();
    expect(keysOf(again, "Pause, reprise")).toEqual(["P"]);
    await app.user.click(app.screen.getByRole("button", { name: "Rétablir" }));
    await app.waitFor(() => {
      expect(keysOf(again, "Pause, reprise")).toEqual(["Espace", "C"]);
    });
  });

  it("keeps the keys there were when they cannot be saved", async () => {
    const refused = { code: "database", message: "fermée" };
    backend({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
      settings_set: () => Promise.reject(refused),
    });
    const app = await renderApp();
    const table = await settings(app);
    await change(app, table, "B", "Morceau suivant");
    await app.user.keyboard("n");
    expect(await app.screen.findByRole("alert")).toBeTruthy();
    expect(keysOf(table, "Morceau suivant")).toEqual(["B", "pavé 6"]);
    await app.user.click(app.screen.getByRole("radio", { name: /^Courant/ }));
    await app.waitFor(() => {
      expect(app.screen.getByRole("radio", { name: /^Winamp/ })).toHaveProperty("checked", true);
    });
  });
});

describe("the keys in use", () => {
  it("are those of the last launch, then the settings', on the buttons and the Scène", async () => {
    localStorage.setItem("kanade.keys", JSON.stringify({ stage: ["f8"], search: [] }));
    backend({
      settings_get: () => ({
        ...(libraries?.handle("settings_get") as object),
        keys: { stage: ["f9"], stopAfter: [], search: ["ctrl+e"] },
      }),
    });
    const app = await renderApp();
    const pill = await app.screen.findByText("Ctrl+E");
    expect(pill.title).toBe("Ctrl+E : revenir à la recherche");
    const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
    await app.waitFor(() => {
      expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
    });
    await app.user.dblClick(app.within(grid).getAllByRole("row")[2]);
    const scene = await app.screen.findByRole("button", { name: "Scène" });
    expect(scene.title).toBe("Scène : la musique en plein écran (F9)");
    (document.activeElement as HTMLElement).blur();
    await app.user.keyboard("{F9}");
    const out = await app.screen.findByRole("button", { name: "Quitter la Scène" });
    expect(out.title).toBe("Quitter la Scène (F9 ou Échap)");
    await app.user.keyboard("{F9}");
    await app.waitFor(() => {
      expect(app.screen.queryByRole("button", { name: "Quitter la Scène" })).toBeNull();
    });
    expect(JSON.parse(localStorage.getItem("kanade.keys") ?? "")).toEqual({
      stage: ["f9"],
      stopAfter: [],
      search: ["ctrl+e"],
    });
  });

  it("are on each button of the player that has one (KAN-181)", async () => {
    localStorage.setItem("kanade.keys", JSON.stringify({ toggle: ["p"], repeat: [] }));
    backend({
      settings_get: () => ({
        ...(libraries?.handle("settings_get") as object),
        keys: { toggle: ["p"], repeat: [] },
      }),
    });
    const app = await renderApp();
    await settings(app, true);
    const player = app.screen.getByRole("region", { name: "Lecteur" });
    const tips = [...player.querySelectorAll<HTMLElement>(".now-buttons button")].map(
      (button) => button.title,
    );
    expect(tips).toEqual([
      "Lecture aléatoire (S)",
      "Précédent (Z)",
      "Pause (P)",
      "Suivant (B)",
      // None given: the button alone.
      "Répéter : non",
    ]);
  });

  it("are on the search's field without Ctrl too", async () => {
    localStorage.setItem("kanade.keys", JSON.stringify({ search: ["f4"] }));
    backend({
      settings_get: () => ({
        ...(libraries?.handle("settings_get") as object),
        keys: { search: ["f4"] },
      }),
    });
    const app = await renderApp();
    expect((await app.screen.findByText("F4")).title).toBe("F4 : revenir à la recherche");
  });

  it("are Winamp's when the browser keeps nothing, or something else", async () => {
    for (const kept of ["{", "[]"]) {
      localStorage.setItem("kanade.keys", kept);
      vi.resetModules();
      const { renderHook, act } = await import("@testing-library/react");
      const { useKeys, setKeys } = await import("../lib/useKeys");
      const { SETS, giveKey, takeKey } = await import("../lib/keys");
      backend();
      const { result, unmount } = renderHook(() => useKeys());
      expect(result.current.map).toEqual(SETS.winamp);
      expect(result.current.all("search")).toBe("J · Ctrl+F");
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("no storage");
      });
      await act(() => setKeys(giveKey(SETS.winamp, "stop", "n", "v")));
      expect(result.current.hint("Stop", "stop")).toBe("Stop (N)");
      await act(() => setKeys(takeKey(result.current.map, "stop", "n")));
      expect(result.current.hint("Stop", "stop")).toBe("Stop");
      vi.restoreAllMocks();
      unmount();
    }
  });
});
