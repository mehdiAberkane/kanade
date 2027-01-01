// @vitest-environment jsdom
// The colour of a cover on its page and on « En cours » (KAN-221), in the whole
// App. jsdom draws no cover: here, a cover's address and its colour say the
// track it is of.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { createMockAppearance, type MockAppearance } from "../dev/mockAppearance";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import { cacheAppearance, DEFAULT_APPEARANCE, type Appearance } from "../lib/appearance";
import { tintOf } from "../lib/coverTint";
import type { TrackRow } from "../lib/tracks";

type CoverTintModule = typeof import("../lib/coverTint");

let libraries: MockLibraries | undefined;
let appearance: MockAppearance;
let rows: TrackRow[];
/** Holds the next colours back, as slow pictures would. */
let held: Promise<void> | undefined;

const colourOf = (id: number) => `#${(0x301830 + id * 0x010207).toString(16)}`;
const root = document.documentElement;
const tint = (place: "page" | "now") => root.style.getPropertyValue(`--${place}-tint`);
/** What the cover of this track gives, with this look. */
const given = (id: number, look: Partial<Appearance> = {}) =>
  tintOf(
    colourOf(id),
    { ...DEFAULT_APPEARANCE, ...look },
    look.theme === "light" ? "light" : "dark",
  );

/** As kept by the Rust side, before Kanade starts. */
function saved(change: Partial<Appearance>) {
  const kept = { ...DEFAULT_APPEARANCE, ...change };
  appearance.handle("appearance_set", { appearance: kept });
  cacheAppearance(kept);
}

async function renderApp() {
  vi.resetModules();
  vi.doMock("../lib/coverTint", async (original) => ({
    ...(await original<CoverTintModule>()),
    coverColour: async (url: string) => {
      await held;
      return colourOf(Number(url.split("-")[1]));
    },
  }));
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** Plays this track in the built-in player. */
async function play(app: App, id: number) {
  const { invoke } = await import("@tauri-apps/api/core");
  await app.act(async () => {
    await invoke("audio_add", { ids: [id], mode: "play", allowOnline: true });
  });
}

beforeEach(() => {
  appearance = createMockAppearance();
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  rows = mock.handle("tracks_list", undefined) as TrackRow[];
  const covered = new Set(rows.filter((r) => r[19]).map((r) => r[0]));
  held = undefined;
  mockIPC(
    (cmd, args) => {
      // As many bytes as the track's number: its address tells it.
      if (cmd === "track_cover") {
        const { id } = args as { id: number };
        return new Uint8Array(covered.has(id) ? id : 0);
      }
      return handleMockCommand(cmd, args, { libraries: mock, appearance });
    },
    { shouldMockEvents: true },
  );
  mockWindows("main");
  URL.createObjectURL = (blob: Blob) => `blob:cover-${String(blob.size)}`;
  URL.revokeObjectURL = () => undefined;
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.doUnmock("../lib/coverTint");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
  for (const name of root.getAttributeNames())
    if (name.startsWith("data-") || name === "style") root.removeAttribute(name);
});

/** Opens the page of an album with a cover, from the grid; gives its cover's track. */
async function openAlbum(app: App) {
  await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
  const grid = await app.screen.findByRole("listbox", { name: /^Albums/ });
  const picture = await app.waitFor(() => {
    const found = grid.querySelector<HTMLImageElement>("img[src^='blob:cover-']");
    if (!found) throw new Error("no cover yet");
    return found;
  });
  await app.user.click(picture);
  await app.screen.findByRole("navigation", { name: "Fil d'Ariane" });
  return Number(picture.src.split("-")[1]);
}

describe("the colour of a cover", () => {
  it("is asked for in Réglages, then is on the page of an album until it is left", async () => {
    const app = await renderApp();
    await openAlbum(app);
    expect(root.dataset.tint).toBeUndefined();
    expect(tint("page")).toBe("");

    await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
    await app.user.click(await app.screen.findByRole("button", { name: /^Couleur principale / }));
    const box = app.screen.getByRole("checkbox", { name: "Teinter selon la pochette" });
    expect(box).toHaveProperty("checked", false);
    await app.user.click(box);
    expect(root.dataset.tint).toBe("cover");
    await app.waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ coverTint: true });
    });
    // No page with a cover there.
    expect(tint("page")).toBe("");

    await openPage(app, "Musique");
    const id = await app.waitFor(() => {
      const src = document.querySelector<HTMLImageElement>(".group-picture img")?.src;
      if (!src) throw new Error("no cover yet");
      return Number(src.split("-")[1]);
    });
    await app.waitFor(() => {
      expect(tint("page")).toBe(given(id));
    });
    // The buttons keep the main colour.
    expect(root.style.getPropertyValue("--accent")).toBe("#a78bfa");

    await app.user.keyboard("{Escape}");
    await app.waitFor(() => {
      expect(tint("page")).toBe("");
    });
  });

  it("is on the head of a playlist, of the theme shown", async () => {
    saved({ coverTint: true, theme: "light" });
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("button", { name: /^Dîner/ }));
    const id = await app.waitFor(() => {
      const src = document.querySelector<HTMLImageElement>(".group-picture img")?.src;
      if (!src) throw new Error("no cover yet");
      return Number(src.split("-")[1]);
    });
    await app.waitFor(() => {
      expect(tint("page")).toBe(given(id, { theme: "light" }));
    });
    // An empty one has none.
    await app.user.click(app.screen.getByRole("button", { name: /^Découvertes/ }));
    await app.waitFor(() => {
      expect(tint("page")).toBe("");
    });
  });

  it("goes from one track to the next on « En cours », the last one kept meanwhile", async () => {
    saved({ coverTint: true });
    const app = await renderApp();
    await app.screen.findByRole("tab", { name: "Albums" });
    const [first, second] = rows.filter((r) => r[2] === 0 && r[19]).map((r) => r[0]);
    const bare = rows.find((r) => r[2] === 0 && !r[19])?.[0] ?? 0;
    await play(app, first);
    await app.waitFor(() => {
      expect(tint("now")).toBe(given(first));
    });

    let come = () => {};
    held = new Promise((resolve) => (come = resolve));
    await play(app, second);
    await app.waitFor(() => {
      expect(
        document.querySelector<HTMLImageElement>(".now-column-cover")?.src.endsWith(`-${second}`),
      ).toBe(true);
    });
    expect(tint("now")).toBe(given(first));
    come();
    await app.waitFor(() => {
      expect(tint("now")).toBe(given(second));
    });

    // A track without a cover: the panel's own colour again.
    await play(app, bare);
    await app.waitFor(() => {
      expect(tint("now")).toBe("");
    });
  });

  it("leaves a page in high contrast as it is", async () => {
    saved({ coverTint: true, highContrast: true });
    const app = await renderApp();
    await play(app, rows.find((r) => r[2] === 0 && r[19])?.[0] ?? 0);
    await openAlbum(app);
    expect(root.dataset.tint).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([tint("page"), tint("now")]).toEqual(["", ""]);
  });
});
