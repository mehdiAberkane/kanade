// @vitest-environment jsdom
// « Écrire les notes dans les fichiers… » (KAN-49) as a user meets it: from
// the track menu, an album, an artist, a playlist, and Réglages, then the
// writing, its report and its undo. The fake backend writes the fake
// tracks; some tests answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { chooseIn, openSubMenu } from "../dev/testMenus";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

/** The fake libraries, every track rated `stars` in Kanade. */
function backend(stars: number, overrides: Record<string, Override> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  const ids = (mock.handle("tracks_list") as TrackRow[]).map((row) => row[0]);
  mock.handle("tracks_mark", { ids, rating: stars });
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd] as Override | undefined;
      if (override) return override(args);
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

/** The rows of « Toute la musique », its heading row left out. */
async function rows(app: App) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

async function menuOn(app: App, row: HTMLElement) {
  await app.user.pointer({ keys: "[MouseRight]", target: row });
  return app.within(app.screen.getByRole("menu"));
}

/** Rates the row at `index` with the keys, as the list lets it. */
async function rate(app: App, index: number, stars: string) {
  await app.user.click((await rows(app))[index]);
  await app.user.keyboard(stars);
}

async function question(app: App) {
  return app.within(
    await app.screen.findByRole("dialog", { name: "Écrire les notes dans les fichiers" }),
  );
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

const report = (fields: Partial<TagReport> = {}): TagReport => ({
  written: 0,
  unchanged: 0,
  refused: [],
  moreRefused: 0,
  cancelled: false,
  ...fields,
});

/** The report of a change the fake backend wrote: slower under coverage. */
/** Written whole: the window gives way to a notice (KAN-176). */
const written = (app: App) =>
  app.screen.findByText(/^Notes enregistrées : /, undefined, { timeout: 5000 });

const ratingsCalls = (calls: { cmd: string; args: InvokeArgs | undefined }[]) =>
  calls.filter((c) => c.cmd === "tags_write_ratings").map((c) => c.args);

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Écrire les notes dans les fichiers", () => {
  it("writes the ratings of the tracks chosen from their menu, and undoes them", async () => {
    let finish: (written: TagReport) => void = () => undefined;
    const { calls } = backend(0, {
      tags_write_ratings: () =>
        new Promise<TagReport>((resolve) => {
          finish = resolve;
        }),
      tags_last_change: () => ({ id: 1, doneMs: 1, files: 2 }),
      tags_undo: () => report({ written: 2 }),
    });
    const app = await renderApp();
    // No rating yet: nothing to write.
    await menuOn(app, (await rows(app))[0]);
    expect((await openSubMenu(app, "Tags")).textContent).not.toMatch(/Écrire la note/);
    // Its own Escape, then the menu's.
    await app.user.keyboard("{Escape}{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();

    await rate(app, 0, "4");
    await rate(app, 1, "2");
    const [first, , third] = await rows(app);
    await app.user.click(first);
    await app.user.keyboard("{Shift>}");
    await app.user.click(third);
    await app.user.keyboard("{/Shift}");
    await menuOn(app, first);
    await chooseIn(app, "Tags", "Écrire les notes dans les fichiers…");
    const asked = await question(app);
    expect(
      asked.getByText("2 morceaux notés sur 3 : leur note sera écrite dans leurs fichiers."),
    ).toBeTruthy();
    await app.user.click(asked.getByRole("button", { name: "Écrire les notes" }));
    expect(await app.screen.findByRole("heading", { name: "Écriture des notes" })).toBeTruthy();
    // Only the rated ones are sent.
    const [sent] = ratingsCalls(calls) as { ids: number[] }[];
    expect(sent.ids).toHaveLength(2);

    finish(report({ written: 2 }));
    expect((await written(app)).textContent).toBe("Notes enregistrées : 2 fichiers modifiés.");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(await app.screen.findByText(/^Modification annulée : /)).toBeTruthy();
  });

  it("asks for one track, can be left, and says when the files are busy", async () => {
    const { calls } = backend(0, { tags_write_ratings: refuse({ code: "tags_busy" }) });
    const app = await renderApp();
    await rate(app, 0, "5");
    const name = "Écrire la note dans le fichier…";
    await menuOn(app, (await rows(app))[0]);
    await chooseIn(app, "Tags", name);
    let asked = await question(app);
    expect(asked.getByText(/^La note de « .+ » sera écrite dans son fichier\.$/)).toBeTruthy();
    await app.user.click(asked.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(ratingsCalls(calls)).toEqual([]);

    await menuOn(app, (await rows(app))[0]);
    await chooseIn(app, "Tags", name);
    asked = await question(app);
    await app.user.click(asked.getByRole("button", { name: "Écrire les notes" }));
    expect(await app.screen.findByRole("heading", { name: "Notes non écrites" })).toBeTruthy();
  });

  it("is offered on an album, an artist and a playlist", async () => {
    const { calls } = backend(3);
    const app = await renderApp();
    const write = "Écrire les notes dans les fichiers…";

    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[0]);
    await app.user.click(await app.screen.findByRole("button", { name: write }));
    let asked = await question(app);
    await app.user.click(asked.getByRole("button", { name: "Annuler" }));

    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    const artists = await app.screen.findByRole("listbox", { name: /Artistes/ });
    await app.user.click((await app.within(artists).findAllByRole("option"))[0]);
    await app.user.click(await app.screen.findByRole("button", { name: write }));
    asked = await question(app);
    await app.user.click(asked.getByRole("button", { name: "Annuler" }));

    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    const side = app.within(
      await app.screen.findByRole("navigation", { name: "Listes de lecture" }),
    );
    await app.user.click(await side.findByRole("button", { name: /Apéro jazz/ }));
    await app.user.click(await app.screen.findByRole("button", { name: write }));
    asked = await question(app);
    // Every track rated: no « sur ».
    expect(asked.getByText(/^\d+ morceaux notés : leur note sera écrite/)).toBeTruthy();
    await app.user.click(asked.getByRole("button", { name: "Écrire les notes" }));
    expect(await written(app)).toBeTruthy();
    expect(ratingsCalls(calls)).toHaveLength(1);
  });

  it("writes every rating from Réglages", async () => {
    const { calls } = backend(2);
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("button", { name: "Réglages" }));
    await app.user.click(app.screen.getByRole("button", { name: "Données et mises à jour" }));
    const heading = app.screen.getByRole("heading", {
      level: 2,
      name: "Favoris, notes et écoutes",
    });
    const marks = app.within(heading.parentElement as HTMLElement);
    await app.user.click(
      marks.getByRole("button", { name: "Écrire toutes les notes dans les fichiers…" }),
    );
    const asked = await question(app);
    expect(
      asked.getByText("La note de chaque morceau noté dans Kanade sera écrite dans son fichier."),
    ).toBeTruthy();
    await app.user.click(asked.getByRole("button", { name: "Écrire les notes" }));
    expect(await written(app)).toBeTruthy();
    expect(ratingsCalls(calls)).toEqual([{}]);
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });
});
