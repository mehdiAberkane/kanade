// @vitest-environment jsdom
// The folders as a user sees them (KAN-112): the « Dossiers » tab of the
// music page, from the libraries' roots down to an album's folder and back
// up, with tracks made by hand so that each test knows where they are.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

let nextId = 1;
/** A track at `path` (D:\\Musique: library 1, C:\\Users\\you\\OneDrive\\Musique: 2, E:\\Musique: 3). */
function row(fields: {
  path: string;
  title: string;
  artist: string | null;
  album: string | null;
  albumArtist?: string | null;
  year?: number | null;
  track?: number;
  library?: number;
  genre?: string | null;
}): TrackRow {
  const id = nextId++;
  return [
    id,
    fields.library ?? 1,
    0,
    null,
    fields.path,
    fields.title,
    fields.artist,
    fields.albumArtist ?? null,
    fields.album,
    fields.track ?? id,
    null,
    fields.year === undefined ? 2000 : fields.year,
    fields.genre === undefined ? "Jazz" : fields.genre,
    "FLAC",
    240_000,
    900,
    25_000_000,
    null,
    1_700_000_000_000,
    false,
    false,
    false,
    0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    0,
    0,
    null,
    0,
  ];
}

const M = String.raw`D:\Musique`;
const ONE = String.raw`C:\Users\you\OneDrive\Musique`;

const SAMPLE = (): TrackRow[] => {
  nextId = 1;
  return [
    row({
      path: `${M}\\Miles Davis\\1959 - Kind of Blue\\02 - Freddie.flac`,
      title: "Freddie",
      artist: "Miles Davis",
      album: "Kind of Blue",
      track: 2,
    }),
    row({
      path: `${M}\\Miles Davis\\1959 - Kind of Blue\\01 - So What.flac`,
      title: "So What",
      artist: "Miles Davis",
      album: "Kind of Blue",
      track: 1,
    }),
    row({
      path: `${M}\\Miles Davis\\1958 - Milestones\\01 - Milestones.flac`,
      title: "Milestones",
      artist: "Miles Davis",
      album: "Milestones",
      track: 1,
    }),
    // The same folder written another way: one folder, as on the disk.
    row({
      path: `${M}\\MILES DAVIS\\Bonus.flac`,
      title: "Bonus",
      artist: "Miles Davis",
      album: null,
    }),
    row({
      path: `${M}\\Air\\Moon Safari\\Kelly.flac`,
      title: "Kelly",
      artist: "Air",
      album: "Moon Safari",
    }),
    row({ path: `${M}\\Loose.flac`, title: "Loose", artist: "Air", album: null }),
    row({
      path: `${ONE}\\Abba\\Gold\\SOS.mp3`,
      title: "SOS",
      artist: "Abba",
      album: "Gold",
      library: 2,
    }),
  ];
};

/** The fake Rust side; `overrides` answer some commands differently. */
function backend(
  options: { tracks?: () => TrackRow[]; overrides?: Record<string, Override> } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  const tracks = options.tracks ?? SAMPLE;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "tracks_list") return tracks();
      if (cmd === "track_cover") return new Uint8Array(0);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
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

/** The folders tab, once its folders are drawn. */
async function folders(app: App) {
  await app.user.click(await app.screen.findByRole("tab", { name: "Dossiers" }));
  return app.screen.findByRole("region", { name: "Dossiers" });
}

/** The folders listed, each with its line. */
const listed = (app: App) =>
  app
    .within(app.screen.getByRole("region", { name: "Dossiers" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

/** Opens a folder listed. */
const open = (app: App, name: string) =>
  app.user.click(app.within(app.screen.getByRole("region", { name: "Dossiers" })).getByText(name));

/** The path above the folder: each folder, the last one the folder shown. */
const trail = (app: App) =>
  app
    .within(app.screen.getByRole("navigation", { name: "Dossiers ouverts" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Folders", () => {
  it("starts from the libraries' roots, by name, with what they hold", async () => {
    backend();
    const app = await renderApp();
    await folders(app);
    expect(listed(app)).toEqual([
      "Musique2 dossiers · 6 morceaux",
      "OneDrive1 dossier · 1 morceau",
    ]);
    // The page's own title and « Lire »: no header of its own, no path.
    expect(app.screen.queryByRole("navigation", { name: "Dossiers ouverts" })).toBeNull();
    expect(app.screen.getByRole("article", { name: "Dossiers : Toute la musique" })).toBeTruthy();
    // Escape has nowhere to go up to.
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByRole("article", { name: "Dossiers : Toute la musique" })).toBeTruthy();
  });

  it("goes down to an album's folder, and back up by the path or Escape", async () => {
    backend();
    const app = await renderApp();
    await folders(app);
    await open(app, "Musique");
    expect(trail(app)).toEqual(["Toute la musique", "Musique"]);
    const library = app.screen.getByRole("article", { name: "Musique" });
    expect(app.within(library).getByText("Bibliothèque")).toBeTruthy();
    expect(app.within(library).getByText(M)).toBeTruthy();
    // Its folders, the case aside; its own track below them.
    expect(listed(app)).toEqual(["Air1 dossier · 1 morceau", "Miles Davis2 dossiers · 4 morceaux"]);
    expect(
      app
        .within(app.screen.getByRole("grid", { name: "Morceaux du dossier Musique" }))
        .getAllByRole("row"),
    ).toHaveLength(2);
    await open(app, "Miles Davis");
    await open(app, "1959 - Kind of Blue");
    expect(trail(app)).toEqual([
      "Toute la musique",
      "Musique",
      "Miles Davis",
      "1959 - Kind of Blue",
    ]);
    const album = app.screen.getByRole("article", { name: "1959 - Kind of Blue" });
    expect(document.activeElement).toBe(app.within(album).getByRole("heading", { level: 2 }));
    expect(app.within(album).getByText("Dossier")).toBeTruthy();
    expect(app.within(album).getByText("2 morceaux")).toBeTruthy();
    expect(app.screen.queryByRole("region", { name: "Dossiers" })).toBeNull();
    // Escape: one folder up, the keyboard on the folder left.
    await app.user.keyboard("{Escape}");
    expect(trail(app)).toEqual(["Toute la musique", "Musique", "Miles Davis"]);
    expect(document.activeElement?.textContent).toBe("1959 - Kind of Blue2 morceaux");
    // The path: straight to the top, the keyboard on the library left.
    await app.user.click(app.screen.getByRole("button", { name: "Toute la musique" }));
    expect(listed(app)).toHaveLength(2);
    expect(document.activeElement?.textContent).toBe("Musique2 dossiers · 6 morceaux");
  });

  it("closes the track menu with Escape without leaving the folder", async () => {
    backend();
    const app = await renderApp();
    await folders(app);
    await open(app, "Musique");
    const table = app.screen.getByRole("grid", { name: "Morceaux du dossier Musique" });
    app.fireEvent.contextMenu(app.within(table).getAllByRole("row")[1]);
    expect(app.screen.getByRole("menu")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    await app.user.keyboard("{ArrowDown}");
    expect(trail(app)).toEqual(["Toute la musique", "Musique"]);
  });

  it("plays a folder in the Explorer's order, from the folder; a root from its library", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await folders(app);
    await open(app, "Musique");
    await open(app, "Miles Davis");
    const folder = app.screen.getByRole("article", { name: "Miles Davis" });
    await app.user.click(app.within(folder).getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "audio_add")).toHaveLength(1);
    });
    // Its own track first, then each folder by name, each by file name.
    expect(calls.find((c) => c.cmd === "audio_add")?.args).toMatchObject({
      ids: [4, 3, 2, 1],
      origin: { kind: "directory", name: "Miles Davis" },
    });
    await app.user.click(
      app
        .within(app.screen.getByRole("navigation", { name: "Dossiers ouverts" }))
        .getByRole("button", { name: "Musique" }),
    );
    const library = app.screen.getByRole("article", { name: "Musique" });
    await app.user.click(app.within(library).getByRole("button", { name: "Lire" }));
    await app.waitFor(() => {
      expect(calls.filter((c) => c.cmd === "audio_add")).toHaveLength(2);
    });
    expect(calls.filter((c) => c.cmd === "audio_add")[1].args).toMatchObject({
      ids: [6, 5, 4, 3, 2, 1],
      origin: { kind: "library", id: 1 },
    });
  });

  it("starts from a library's root when one is shown", async () => {
    backend();
    const app = await renderApp();
    const libs = app.within(
      await app.screen.findByRole("navigation", { name: "Bibliothèques suivies" }),
    );
    await app.user.click(await libs.findByRole("button", { name: /^Musique/ }));
    await folders(app);
    expect(app.screen.getByRole("article", { name: "Dossiers : Musique" })).toBeTruthy();
    expect(listed(app)).toEqual(["Air1 dossier · 1 morceau", "Miles Davis2 dossiers · 4 morceaux"]);
    await open(app, "Air");
    expect(trail(app)).toEqual(["Musique", "Air"]);
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByRole("article", { name: "Dossiers : Musique" })).toBeTruthy();
  });

  it("shows a hundred folders at a time, and enough to come back to the one left", async () => {
    const many = () => {
      nextId = 1;
      return Array.from({ length: 230 }, (_, i) => {
        const name = `Band ${String(1000 + i)}`;
        return row({ path: `${M}\\${name}\\t.flac`, title: "t", artist: name, album: null });
      });
    };
    backend({ tracks: many });
    const app = await renderApp();
    await folders(app);
    await open(app, "Musique");
    expect(listed(app)).toHaveLength(100);
    await app.user.click(
      app.screen.getByRole("button", { name: "Afficher 100 dossiers de plus (130 restants)" }),
    );
    await app.user.click(
      app.screen.getByRole("button", { name: "Afficher les 30 derniers dossiers" }),
    );
    expect(listed(app)).toHaveLength(230);
    await open(app, "Band 1150");
    await app.user.keyboard("{Escape}");
    expect(listed(app)).toHaveLength(200);
    expect(document.activeElement?.textContent).toBe("Band 11501 morceau");
  });

  it("goes up to the nearest folder still there when a scan takes the one open away", async () => {
    let list = SAMPLE();
    backend({ tracks: () => list });
    const app = await renderApp();
    await folders(app);
    await open(app, "Musique");
    await open(app, "Miles Davis");
    await open(app, "1958 - Milestones");
    list = list.filter((r) => !r[4].includes("Milestones"));
    await app.act(() => emit("libraries-changed"));
    await app.waitFor(() => {
      expect(trail(app)).toEqual(["Toute la musique", "Musique", "Miles Davis"]);
    });
    list = list.filter((r) => r[1] !== 1);
    await app.act(() => emit("libraries-changed"));
    await app.waitFor(() => {
      expect(listed(app)).toEqual(["OneDrive1 dossier · 1 morceau"]);
    });
  });
});
