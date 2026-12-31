// @vitest-environment jsdom
// What a page is gone back to with (KAN-167), as a user meets it: its tab,
// its search, what was open, and its scroll. By « Précédent », Alt+←, or by
// the page's button; a list chosen anew opens on the track playing (KAN-163).
import { useRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE } from "../lib/appearance";
import { useKeptScroll, useOpenedPage } from "../lib/keptScroll";
import { NavigationContext, OUTSIDE } from "../lib/navigation";

let libraries: MockLibraries | undefined;

async function renderApp() {
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.004 });
  const mock = libraries;
  cacheAppearance(DEFAULT_APPEARANCE);
  mockIPC(
    (cmd, args) =>
      cmd === "appearance_get"
        ? DEFAULT_APPEARANCE
        : handleMockCommand(cmd, args, { libraries: mock }),
    { shouldMockEvents: true },
  );
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const user = userEvent.setup();
  const page = (name: RegExp) =>
    user.click(
      rtl
        .within(rtl.screen.getByRole("navigation", { name: "Pages" }))
        .getByRole("button", { name }),
    );
  const tab = (name: string) => user.click(rtl.screen.getByRole("tab", { name }));
  const back = () => user.click(rtl.screen.getByRole("button", { name: "Page précédente" }));
  const scroll = (list: HTMLElement, top: number) => {
    list.scrollTop = top;
    rtl.fireEvent.scroll(list);
  };
  return { ...rtl, user, page, tab, back, scroll };
}

type App = Awaited<ReturnType<typeof renderApp>>;

const chosenTab = (app: App) => app.screen.getByRole("tab", { selected: true }).textContent;
const field = (app: App, name = "Rechercher dans la musique") =>
  app.screen.findByRole<HTMLInputElement>("searchbox", { name });
const albums = (app: App) =>
  app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
const table = async (app: App, name = "Toute la musique") => {
  const grid = await app.screen.findByRole("grid", { name });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return grid;
};

afterEach(async () => {
  const rtl = await import("@testing-library/react");
  rtl.cleanup();
  cleanup();
  libraries?.dispose();
  libraries = undefined;
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Coming back to a page (KAN-167)", () => {
  it("finds the albums and their search again after the settings", async () => {
    const app = await renderApp();
    await table(app);
    await app.tab("Albums");
    const all = app.within(await albums(app)).getAllByRole("option").length;
    await app.user.type(await field(app), "soleil");
    await app.waitFor(async () => {
      const found = app.within(await albums(app)).getAllByRole("option");
      expect(found.length).toBeLessThan(all);
    });
    const names = app
      .within(await albums(app))
      .getAllByRole("option")
      .map((o) => o.getAttribute("aria-label"));
    await app.page(/^Réglages/);
    expect(app.screen.queryByRole("tab")).toBeNull();
    await app.page(/^Musique/);
    expect(chosenTab(app)).toBe("Albums");
    expect((await field(app)).value).toBe("soleil");
    expect(
      app
        .within(await albums(app))
        .getAllByRole("option")
        .map((o) => o.getAttribute("aria-label")),
    ).toEqual(names);
    // « Musique » again: all the music, on the same tab, the search kept.
    await app.page(/^Musique/);
    expect(chosenTab(app)).toBe("Albums");
    expect((await field(app)).value).toBe("soleil");
  });

  it("goes from an album to its grid, at the same height, and back into it", async () => {
    const app = await renderApp();
    await table(app);
    await app.page(/^Réglages/);
    await app.page(/^Musique/);
    await app.tab("Albums");
    const grid = await albums(app);
    app.scroll(grid, 300);
    const tile = app.within(grid).getAllByRole("option")[7];
    const { id } = tile;
    await app.user.click(tile);
    const album = (await app.screen.findByRole("article")).querySelector("h2")?.textContent;
    await app.back();
    const again = await albums(app);
    expect(again.scrollTop).toBe(300);
    expect(again.getAttribute("aria-activedescendant")).toBe(id);
    // The album again by Alt+→, then its grid by Alt+←, the keyboard on it.
    app.fireEvent.keyDown(document.body, { key: "ArrowRight", altKey: true });
    expect((await app.screen.findByRole("article")).querySelector("h2")?.textContent).toBe(album);
    app.fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true });
    const last = await albums(app);
    expect(last.scrollTop).toBe(300);
    expect(document.activeElement).toBe(last);
  });

  it("finds a list where it was left, unless it is chosen anew", async () => {
    const app = await renderApp();
    const list = await table(app);
    await app.user.dblClick(app.within(list).getAllByRole("row")[1]);
    await app.waitFor(() => {
      expect(app.within(list).getAllByRole("row")[1].className).toContain("current-track");
    });
    app.scroll(list, 3000);
    const row = app.within(list).getAllByRole("row")[20];
    await app.user.click(row);
    const { index } = row.dataset;
    expect(list.scrollTop).toBe(3000);
    await app.page(/^Réglages/);
    await app.page(/^Musique/);
    const returned = await table(app);
    expect(returned.scrollTop).toBe(3000);
    expect(app.within(returned).getByRole("row", { selected: true }).dataset.index).toBe(index);

    // Another library, then all the music chosen again: on the track playing.
    const libs = () =>
      app.within(app.screen.getByRole("navigation", { name: "Bibliothèques suivies" }));
    await app.user.click(libs().getByRole("button", { name: /^OneDrive/ }));
    await app.screen.findByRole("grid", { name: "OneDrive" });
    await app.user.click(libs().getByRole("button", { name: /^Toute/ }));
    expect((await table(app)).scrollTop).toBe(0);
    await app.back();
    await app.back();
    expect((await table(app)).scrollTop).toBe(3000);

    // A search starts at its first result, and leaves the list where it was.
    await app.user.type(await field(app), "e");
    await app.waitFor(async () => {
      expect((await table(app)).scrollTop).toBe(0);
    });
    await app.user.clear(await field(app));
    await app.waitFor(async () => {
      expect((await table(app)).scrollTop).toBe(3000);
    });
  });

  it("finds the favourites' search again", async () => {
    const app = await renderApp();
    const list = await table(app);
    for (const row of app.within(list).getAllByRole("row").slice(1, 4)) {
      const heart = app.within(row).getByRole("button", { name: "Favori" });
      if (heart.getAttribute("aria-pressed") !== "true") await app.user.click(heart);
    }
    await app.page(/^Favoris/);
    const search = await field(app, "Rechercher dans les favoris");
    await app.user.type(search, "zzz");
    await app.waitFor(() => {
      expect(app.screen.queryByRole("grid")).toBeNull();
    });
    await app.page(/^Statistiques/);
    await app.back();
    expect((await field(app, "Rechercher dans les favoris")).value).toBe("zzz");
    await app.user.click(app.screen.getAllByRole("button", { name: "Tout effacer" })[0]);
    expect(await table(app, "Favoris")).toBeTruthy();
  });
});

describe("The scroll of a page (KAN-167)", () => {
  /** What the place keeps, and the frames React's effects ask for. */
  function placed(kept: Record<string, unknown> = {}) {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
      frames.length = 0;
    });
    const navigation = {
      ...OUTSIDE,
      kept: (name: string) => kept[name],
      keep: (name: string, value: unknown) => {
        kept[name] = value;
      },
    };
    const next = () => {
      act(() => {
        frames.shift()?.(0);
      });
    };
    return { kept, frames, navigation, next };
  }

  /** The page's own scroller, `tall` pixels high in a window of 100. */
  function sized(tall: () => number) {
    let top = 0;
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(tall);
    vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(() => top);
    vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation((value) => {
      top = Math.max(0, Math.min(value, tall() - 100));
    });
    return { at: () => top };
  }

  function Page({ alone = false }: { alone?: boolean }) {
    const page = useRef<HTMLElement>(null);
    useKeptScroll(page, "page");
    const inside = (
      <div>
        <button type="button">Un choix</button>
      </div>
    );
    if (alone) return <article ref={page}>{inside}</article>;
    return (
      <main ref={page} style={{ overflowY: "auto" }}>
        {inside}
      </main>
    );
  }

  const show = (navigation: typeof OUTSIDE, id = 0) => (
    <NavigationContext.Provider value={{ ...navigation, id }}>
      <Page />
    </NavigationContext.Provider>
  );

  it("waits for the page to be tall enough again, then keeps what the user scrolls", () => {
    let tall = 150;
    const { at } = sized(() => tall);
    const { kept, frames, navigation, next } = placed({ page: 400 });
    render(show(navigation));
    expect(at()).toBe(50);
    // Its own scroll meanwhile is not the user's.
    fireEvent.scroll(screen.getByRole("main"));
    expect(kept.page).toBe(400);
    next();
    expect(at()).toBe(50);
    tall = 900;
    next();
    expect(at()).toBe(400);
    expect(frames).toHaveLength(0);
    screen.getByRole("main").scrollTop = 250;
    fireEvent.scroll(screen.getByRole("main"));
    expect(kept.page).toBe(250);
    // What scrolls inside the page is not the page.
    fireEvent.scroll(screen.getByRole("button"));
    expect(kept.page).toBe(250);
  });

  it("leaves the scroll to the user as soon as they take it, or after a while", () => {
    const { at } = sized(() => 150);
    const { kept, frames, navigation, next } = placed({ page: 400 });
    const view = render(show(navigation));
    expect(frames).toHaveLength(1);
    fireEvent.wheel(screen.getByRole("main"));
    expect(frames).toHaveLength(0);
    fireEvent.scroll(screen.getByRole("main"));
    expect(kept.page).toBe(at());

    // Another place, never tall enough: two seconds, no more.
    kept.page = 400;
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    view.rerender(show(navigation, 1));
    next();
    expect(frames).toHaveLength(1);
    clock = 3000;
    next();
    expect(frames).toHaveLength(0);
    expect(at()).toBe(50);
  });

  it("starts a page not seen yet at its top, and does nothing for one drawn alone", () => {
    const { at } = sized(() => 900);
    const { frames, navigation } = placed();
    render(show(navigation));
    expect(at()).toBe(0);
    expect(frames).toHaveLength(0);
    cleanup();
    render(
      <NavigationContext.Provider value={navigation}>
        <Page alone />
      </NavigationContext.Provider>,
    );
    fireEvent.scroll(screen.getByRole("article"));
    expect(frames).toHaveLength(0);
  });

  it("gives the keyboard to the way back, but not while a search is typed", () => {
    function Opened() {
      const page = useRef<HTMLElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      useOpenedPage(page, back, () => undefined);
      return (
        <article ref={page}>
          <button ref={back} type="button">
            Retour
          </button>
        </article>
      );
    }
    const { rerender } = render(<input aria-label="Recherche" />);
    screen.getByRole("textbox").focus();
    rerender(
      <>
        <input aria-label="Recherche" />
        <Opened />
      </>,
    );
    expect(document.activeElement).not.toBe(screen.getByRole("button"));
    cleanup();
    render(<Opened />);
    expect(document.activeElement).toBe(screen.getByRole("button"));
  });
});
