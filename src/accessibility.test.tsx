// @vitest-environment jsdom
// What the keyboard and a screen reader get (KAN-191): the right name on a
// link, the selection read out, the title of a page taken by the keyboard, a
// button's words shown to it, and room to aim at a heart.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { handleMockCommand } from "./dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "./dev/mockLibraries";
import { openPage, openTab } from "./dev/testPages";

let libraries: MockLibraries | undefined;

async function renderApp() {
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0005 });
  const mock = libraries;
  mockIPC((cmd, args) => handleMockCommand(cmd, args, { libraries: mock }), {
    shouldMockEvents: true,
  });
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("./App");
  rtl.render(<App />);
  const app = { ...rtl, user: userEvent.setup({ advanceTimers }) };
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(4);
  });
  return { ...app, grid };
}

afterEach(async () => {
  vi.useRealTimers();
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

/** A test may stop the time: the user's own goes on with it. */
function advanceTimers(ms: number) {
  if (vi.isFakeTimers()) vi.advanceTimersByTime(ms);
}

/** What the live region of the list shown says. */
const said = () => document.querySelector("[aria-live=polite].sr-only")?.textContent;
const focused = () => document.activeElement?.textContent;
const tip = () => document.querySelector(".focus-tip")?.textContent;

describe("the keyboard and the screen readers (KAN-191)", () => {
  it("has the tracks chosen read out, once there are several", async () => {
    const app = await renderApp();
    const [, first, , third] = app.within(app.grid).getAllByRole("row");
    await app.user.click(first);
    expect(said()).toBe("");
    await app.user.keyboard("{Shift>}");
    await app.user.click(third);
    await app.user.keyboard("{/Shift}");
    expect(said()).toBe("3 morceaux sélectionnés");

    // The tracks of an album too.
    await openTab(app, "Albums");
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.dblClick(app.within(albums).getAllByRole("option")[0]);
    const tracks = await app.screen.findByRole("grid", { name: /^Pistes/ });
    tracks.focus();
    await app.user.keyboard("{Control>}a{/Control}");
    expect(said()).toMatch(/^\d+ morceaux sélectionnés$/);
  });

  it("puts the keyboard on the title of the page opened", async () => {
    const app = await renderApp();
    // As Kanade opens, nothing is taken.
    expect(document.activeElement).toBe(document.body);
    await openPage(app, "Statistiques");
    expect(focused()).toBe("Statistiques");
    await openPage(app, "Favoris");
    expect(focused()).toBe("Favoris");
    await app.user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(focused()).toBe("Statistiques");

    // One who asked for the search is typing: left there.
    await app.user.keyboard("j");
    const field = await app.screen.findByRole("searchbox");
    await app.waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
  });

  it("finds the keyboard again when what had it left with its place", async () => {
    const app = await renderApp();
    await openTab(app, "Albums");
    const tab = app.screen.getByRole("tab", { name: "Albums" });
    // The tab chosen is still there: it keeps it.
    expect(document.activeElement).toBe(tab);
    tab.blur();
    await openTabQuietly(app);
    expect(focused()).toBe("Toute la musique");
  });

  it("shows a button's words under the keyboard, a moment after", async () => {
    const app = await renderApp();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { TIP_MS } = await import("./components/FocusTips");
    const wait = (ms: number) => app.act(() => vi.advanceTimersByTimeAsync(ms));
    const columns = app.screen.getByRole("button", { name: "Colonnes" });

    // Clicked, the browser says it.
    await app.user.pointer({ keys: "[MouseLeft]", target: columns });
    await wait(TIP_MS);
    expect(tip()).toBeUndefined();
    await app.user.keyboard("{Escape}");

    await app.user.tab({ shift: true });
    await app.user.tab();
    expect(document.activeElement).toBe(columns);
    expect(tip()).toBeUndefined();
    await wait(TIP_MS);
    expect(tip()).toBe("Choisir les colonnes et leur ordre");
    // For the eye only: a screen reader has the button's own.
    expect(document.querySelector(".focus-tip")?.getAttribute("aria-hidden")).toBe("true");

    // Gone with a key, a scroll, or the focus.
    await app.user.keyboard("{Escape}");
    expect(tip()).toBeUndefined();
    await app.user.tab({ shift: true });
    await app.user.tab();
    await wait(TIP_MS);
    expect(tip()).toBe("Choisir les colonnes et leur ordre");
    app.fireEvent.scroll(app.grid);
    expect(tip()).toBeUndefined();
    await app.user.tab({ shift: true });
    await app.user.tab();
    app.act(() => {
      columns.blur();
    });
    await wait(TIP_MS);
    expect(tip()).toBeUndefined();
  });

  it("knows that the keys lead a list, until the next click (KAN-203)", async () => {
    const app = await renderApp();
    const root = document.documentElement;
    const { user } = app;
    await user.click(app.within(app.grid).getAllByRole("row")[1]);
    expect(root.dataset.keys).toBeUndefined();
    await user.keyboard("j");
    expect(root.dataset.keys).toBeUndefined();
    await user.keyboard("{ArrowDown}");
    expect(root.dataset.keys).toBe("");
    await user.click(app.within(app.grid).getAllByRole("row")[1]);
    expect(root.dataset.keys).toBeUndefined();
  });

  it("says nothing a button already shows, and goes beside an entry of a menu", async () => {
    const app = await renderApp();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { TIP_MS } = await import("./components/FocusTips");
    const wait = (ms: number) => app.act(() => vi.advanceTimersByTimeAsync(ms));
    await app.user.keyboard("{Shift}");
    const plain = document.body.appendChild(document.createElement("button"));
    plain.textContent = plain.title = "Lire";
    app.act(() => {
      plain.focus();
    });
    await wait(TIP_MS);
    expect(tip()).toBeUndefined();
    plain.remove();

    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.within(app.grid).getAllByRole("row")[1],
    });
    const mix = app.screen.getByRole("menuitem", { name: "Lancer un mix" });
    await app.user.keyboard("{ArrowDown}");
    while (document.activeElement !== mix) await app.user.keyboard("{ArrowDown}");
    mix.getBoundingClientRect = () => new DOMRect(100, 50, 200, 30);
    await wait(TIP_MS);
    expect(tip()).toBe(mix.title);
    const { left, top } = (document.querySelector(".focus-tip") as HTMLElement).style;
    expect([left, top]).toEqual(["300px", "50px"]);
  });
});

/** Alt+←, the keyboard nowhere. */
async function openTabQuietly(app: Awaited<ReturnType<typeof renderApp>>) {
  await app.user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
}
