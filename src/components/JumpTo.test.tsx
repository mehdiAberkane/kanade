// @vitest-environment jsdom
// Type to jump (KAN-115) as a user does it: « / », then the first letters
// of a title, in the tracks, the albums, the artists and the genres, with
// tracks made by hand so that each test knows what it finds.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

let nextId = 1;
function row(title: string, artist: string, album: string, genre: string): TrackRow {
  const id = nextId++;
  const path = `D:\\Musique\\${album}\\${title}.flac`;
  const tags: [string, string, null, string] = [title, artist, null, album];
  return [
    ...([id, 1, 0, null, path] as const),
    ...tags,
    ...([
      id,
      null,
      2000,
      genre,
      "FLAC",
      240_000,
      900,
      25_000_000,
      null,
      1_700_000_000_000,
    ] as const),
    ...([false, false, false, 0, null, null, null, null, null, null, null] as const),
    ...([0, 0, null, 0] as const),
  ];
}

/** In the order of the list: by artist, « The » aside. */
const SAMPLE = (): TrackRow[] => {
  nextId = 1;
  return [
    row("SOS", "Abba", "Gold", "Pop"),
    row("Étoile", "Air", "Moon Safari", "Électro"),
    row("The End", "The Beatles", "Abbey Road", "Rock"),
    row("Blue Train", "John Coltrane", "Blue Train", "Jazz"),
    row("So What", "Miles Davis", "Kind of Blue", "Jazz"),
    row("Blue in Green", "Miles Davis", "Kind of Blue", "Jazz"),
  ];
};

function backend() {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "tracks_list") return SAMPLE();
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  /** What the player was told. */
  return {
    told: () => calls.filter((c) => c.cmd === "audio_control").map((c) => c.args),
  };
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  await rtl.waitFor(() => {
    const grid = rtl.screen.getByRole("grid", { name: "Toute la musique" });
    expect(rtl.within(grid).getAllByRole("row")).toHaveLength(7);
  });
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The title of the row chosen. */
const chosen = (app: App) =>
  app.screen
    .getAllByRole("row", { selected: true })
    .map((r) => r.querySelector("[role=gridcell]")?.firstChild?.textContent);

/** The name of the album, the artist or the genre the keyboard is on. */
const option = () =>
  document.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("aria-label");

const box = (app: App) => app.screen.queryByRole("textbox", { name: /^Aller/ });

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  localStorage.clear();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("« / », then the first letters", () => {
  it("goes to a title, the list taking the keyboard back on Enter", async () => {
    const { told } = backend();
    const app = await renderApp();
    // From anywhere on the page: nothing has the keyboard yet.
    expect(box(app)).toBeNull();
    await app.user.keyboard("/");
    const field = app.screen.getByRole("textbox", { name: "Aller au titre" });
    expect(document.activeElement).toBe(field);
    // Nothing typed yet: no row chosen.
    expect(app.screen.queryAllByRole("row", { selected: true })).toHaveLength(0);

    // Each letter, the first row that starts so; b, s and z are letters here.
    await app.user.keyboard("s");
    expect(chosen(app)).toEqual(["SOS"]);
    await app.user.keyboard("o w");
    expect(chosen(app)).toEqual(["So What"]);
    expect(app.screen.getByText("So What", { selector: "[role=status]" })).toBeTruthy();
    await app.user.clear(field);
    expect(chosen(app)).toEqual(["So What"]);
    await app.user.keyboard("end");
    expect(chosen(app)).toEqual(["The End"]);
    expect(told()).toEqual([]);

    await app.user.keyboard("{Enter}");
    expect(box(app)).toBeNull();
    expect(chosen(app)).toEqual(["The End"]);
    expect(document.activeElement).toBe(app.screen.getByRole("grid"));
    // The letters are the player's again.
    await app.user.keyboard("b");
    expect(told()).toEqual([{ control: { action: "next" } }]);
  });

  it("goes to the next one and the one before with ↓ and ↑, round the list", async () => {
    backend();
    const app = await renderApp();
    await app.user.keyboard("/{ArrowDown}");
    expect(app.screen.queryAllByRole("row", { selected: true })).toHaveLength(0);
    await app.user.keyboard("blue");
    expect(chosen(app)).toEqual(["Blue Train"]);
    await app.user.keyboard("{ArrowDown}");
    expect(chosen(app)).toEqual(["Blue in Green"]);
    await app.user.keyboard("{ArrowDown}");
    expect(chosen(app)).toEqual(["Blue Train"]);
    await app.user.keyboard("{ArrowUp}");
    expect(chosen(app)).toEqual(["Blue in Green"]);
  });

  it("says when nothing starts so, the list staying where it is", async () => {
    backend();
    const app = await renderApp();
    await app.user.keyboard("/eto");
    expect(chosen(app)).toEqual(["Étoile"]);
    await app.user.keyboard("x");
    const said = app.screen.getByText("Rien ne commence ainsi");
    expect(said.getAttribute("role")).toBe("status");
    expect(box(app)?.getAttribute("aria-invalid")).toBe("true");
    expect(chosen(app)).toEqual(["Étoile"]);
    await app.user.keyboard("{Backspace}");
    expect(app.screen.queryByText("Rien ne commence ainsi")).toBeNull();
  });

  it("closes when something else is clicked, which keeps the keyboard", async () => {
    backend();
    const app = await renderApp();
    await app.user.keyboard("/so");
    const albums = app.screen.getByRole("tab", { name: "Albums" });
    await app.user.click(albums);
    expect(box(app)).toBeNull();
    expect(document.activeElement).toBe(albums);
  });

  it("takes the letter typed right after it: opened before the key is done with", async () => {
    backend();
    const { act } = await renderApp();
    // The list drawn may not listen to the key yet: its effects come after.
    await act(async () => {
      await Promise.resolve();
    });
    // As the window sees it, without the test waiting for React.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "/", code: "Slash", bubbles: true, cancelable: true }),
    );
    const active = document.activeElement;
    env.IS_REACT_ACT_ENVIRONMENT = true;
    expect(active?.closest(".jump-to")).toBeTruthy();
  });

  it("goes to an album, an artist, a genre, which Enter then opens", async () => {
    backend();
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    await app.screen.findByRole("listbox", { name: /Albums/ });
    await app.user.keyboard("/mo");
    expect(app.screen.getByRole("textbox", { name: "Aller à l'album" })).toBeTruthy();
    expect(option()).toMatch(/^Moon Safari, Air/);
    await app.user.keyboard("{Enter}");
    expect(document.activeElement).toBe(app.screen.getByRole("listbox"));
    await app.user.keyboard("{Enter}");
    expect(app.screen.getByRole("heading", { level: 2, name: "Moon Safari" })).toBeTruthy();

    await app.user.click(app.screen.getByRole("tab", { name: "Genres" }));
    await app.screen.findByRole("option", { name: /^Rock/ });
    await app.user.keyboard("/ele");
    expect(app.screen.getByRole("textbox", { name: "Aller au genre" })).toBeTruthy();
    expect(option()).toMatch(/^Électro/);

    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    await app.screen.findByRole("option", { name: /^Abba/ });
    await app.user.keyboard("/bea");
    expect(app.screen.getByRole("textbox", { name: "Aller à l'artiste" })).toBeTruthy();
    expect(option()).toMatch(/^The Beatles/);
    await app.user.keyboard("{Enter}{Enter}");
    expect(app.screen.getByRole("heading", { level: 2, name: "The Beatles" })).toBeTruthy();
    // On the artist's page, Escape closes the box, not the page.
    await app.user.keyboard("/end{Escape}");
    expect(box(app)).toBeNull();
    expect(chosen(app)).toEqual(["The End"]);
    expect(app.screen.getByRole("heading", { level: 2, name: "The Beatles" })).toBeTruthy();
  });

  it("does nothing where the page has no list", async () => {
    backend();
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
    await app.user.keyboard("/");
    expect(box(app)).toBeNull();
  });
});
