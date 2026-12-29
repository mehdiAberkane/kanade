// @vitest-environment jsdom
// The Santé page (KAN-28) as a user meets it: the whole App, the fake
// libraries of the preview, and tracks made by hand, so that each test
// knows what the checks find.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockDuplicates } from "../dev/mockDuplicates";
import { mockHealthDetails } from "../dev/mockHealth";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { ONLY_ID3V1, type HealthDetails } from "../lib/healthDetails";
import { LIBRARY_EVENTS } from "../lib/libraries";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;
let nextId = 1;

/** A present track; `fields` says what differs from a well tagged one. */
function row(
  fields: {
    title?: string;
    artist?: string | null;
    album?: string | null;
    track?: number | null;
    genre?: string | null;
    status?: number;
    cover?: boolean;
    untitled?: boolean;
    format?: string;
    size?: number;
    /** The album's folder, when not named after the album. */
    folder?: string;
  } = {},
): TrackRow {
  const id = nextId++;
  const title = fields.title ?? `Titre ${String(id)}`;
  return [
    id,
    1,
    fields.status ?? 0,
    null,
    `D:\\Musique\\${fields.folder ?? fields.album ?? "Album"}\\${title}.flac`,
    title,
    fields.artist === undefined ? "Artiste" : fields.artist,
    "Artiste",
    fields.album === undefined ? "Album" : fields.album,
    fields.track === undefined ? id : fields.track,
    1,
    2001,
    fields.genre === undefined ? "Rock" : fields.genre,
    fields.format ?? "FLAC",
    200_000,
    900,
    fields.size ?? 20_000_000,
    null,
    1,
    fields.cover ?? true,
    fields.untitled ?? false,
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
    null,
    0,
  ];
}

type Override = (args: InvokeArgs | undefined) => unknown;

/** `tracks` as the whole list; null for the preview's own. */
function backend(
  tracks: TrackRow[] | null,
  overrides: Record<string, Override> = {},
  trackScale = 0.002,
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ stepMs: 5, trackScale });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd] as Override | undefined;
      if (override) return override(args);
      if (cmd === "tracks_list" && tracks) return tracks;
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls, mock };
}

/** The Rust side's writing of tags (KAN-7), on the test's rows: each file its fields. */
function writer(tracks: TrackRow[]): Record<string, Override> {
  const COLUMN: Record<string, number> = {
    title: 5,
    artist: 6,
    albumArtist: 7,
    album: 8,
    genre: 12,
  };
  const apply = (id: number, fields: Record<string, string>) => {
    const cells = tracks.find((t) => t[0] === id) as unknown[] | undefined;
    let changed = false;
    for (const [field, value] of Object.entries(fields)) {
      if (cells && cells[COLUMN[field]] !== value) {
        cells[COLUMN[field]] = value;
        changed = true;
      }
    }
    return changed;
  };
  const report = (written: number, total: number) => ({
    written,
    unchanged: total - written,
    refused: [],
    moreRefused: 0,
    cancelled: false,
  });
  return {
    tags_write: (args) => {
      const { ids, fields } = args as { ids: number[]; fields: Record<string, string> };
      return report(ids.filter((id) => apply(id, fields)).length, ids.length);
    },
    tags_write_each: (args) => {
      const { files } = args as { files: { id: number; fields: Record<string, string> }[] };
      return report(files.filter((f) => apply(f.id, f.fields)).length, files.length);
    },
  };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return () => Promise.reject(error);
}

async function openHealth() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const user = userEvent.setup();
  await user.click(rtl.screen.getByRole("button", { name: "Santé" }));
  return { ...rtl, user };
}

type App = Awaited<ReturnType<typeof openHealth>>;

/** The dashboard's line of a check, once the checks are done. */
async function line(app: App, label: string) {
  return app.screen.findByRole("button", { name: new RegExp(label) });
}

beforeEach(() => {
  nextId = 1;
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the Santé page", () => {
  it("scores the collection and counts each check, from the gravest", async () => {
    backend([
      row({ status: 1 }),
      row({ artist: null, album: "Seul" }),
      row({ genre: null, album: "Seul 2" }),
      ...Array.from({ length: 7 }, () => row()),
    ]);
    const app = await openHealth();
    expect(await app.screen.findByText(/des morceaux sans problème à corriger/)).toBeTruthy();
    // 10 tracks, 2 at fault (unreadable, no artist); « Sans genre » is only to look at.
    expect(app.screen.getByText("80 %")).toBeTruthy();
    const unreadable = await line(app, "Fichiers illisibles");
    expect(unreadable.textContent).toBe("GraveFichiers illisibles1");
    expect((await line(app, "Sans artiste")).textContent).toContain("À corriger");
    expect((await line(app, "Sans genre")).textContent).toBe("À voirSans genre1");
    expect((await line(app, "Pistes en double")).className).toContain("clear");
    const labels = app.screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(labels.findIndex((l) => l.includes("Fichiers illisibles"))).toBeLessThan(
      labels.findIndex((l) => l.includes("Sans genre")),
    );
  });

  it("opens a list, opens a file in the Explorer, ignores a report and shows it again", async () => {
    const { calls } = backend([
      row({ artist: null, title: "Inconnu", album: "Seul" }),
      row({ artist: null, title: "Autre", album: "Seul 2" }),
    ]);
    const app = await openHealth();
    await app.user.click(await line(app, "Sans artiste"));
    expect(app.screen.getByRole("heading", { name: "Sans artiste" })).toBeTruthy();
    expect(app.screen.getByText("Pas d'artiste dans les tags.")).toBeTruthy();
    const list = app.screen.getByRole("list", { name: "Sans artiste" });
    const first = app.within(list).getAllByRole("listitem")[0];
    expect(app.within(first).getByText("Inconnu")).toBeTruthy();

    await app.user.click(
      app.within(first).getByRole("button", { name: "Afficher dans l'Explorateur" }),
    );
    expect(calls).toContainEqual({ cmd: "track_reveal", args: { id: 1 } });

    await app.user.click(app.within(first).getByRole("button", { name: "Ignorer" }));
    expect(app.within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(calls).toContainEqual({
      cmd: "health_ignored_set",
      args: { ignored: ["no-artist|track:1"] },
    });
    const both = app.screen.getByRole("checkbox", {
      name: /Montrer aussi les signalements ignorés \(1\)/,
    });
    await app.user.click(both);
    const ignored = app.within(list).getAllByRole("listitem")[0];
    expect(ignored.className).toContain("ignored");
    await app.user.click(app.within(ignored).getByRole("button", { name: "Ne plus ignorer" }));
    expect(app.screen.queryByRole("checkbox")).toBeNull();

    // Back to the dashboard: the count follows.
    await app.user.click(app.within(list).getAllByRole("button", { name: "Ignorer" })[1]);
    await app.user.click(app.screen.getByRole("button", { name: "← Tous les contrôles" }));
    expect((await line(app, "Sans artiste")).textContent).toBe("À corrigerSans artiste11 ignorés");
  });

  it("proposes the most frequent spelling", async () => {
    backend([
      row({ artist: "AC/DC", album: "A" }),
      row({ artist: "AC/DC", album: "B" }),
      row({ artist: "ACDC", album: "C" }),
    ]);
    const app = await openHealth();
    await app.user.click(await line(app, "Artistes écrits de plusieurs façons"));
    expect(app.screen.getByText("AC/DC (2), ACDC (1)")).toBeTruthy();
    expect(app.screen.getByText("Proposé : « AC/DC »")).toBeTruthy();
  });

  it("fixes a report in the tag editor, the value proposed filled, and writes it (KAN-54)", async () => {
    const tracks = [
      row({ album: "Kind of Blue", folder: "KoB" }),
      row({ album: "Kind of Blue", folder: "KoB" }),
      row({ album: "kind of blue", folder: "KoB" }),
    ];
    const { calls } = backend(tracks, writer(tracks));
    const app = await openHealth();
    await app.user.click(await line(app, "Album écrit de plusieurs façons"));
    // A single report: no button for them all.
    expect(app.screen.queryByRole("button", { name: /^Corriger les/ })).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Corriger…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
    expect(dialog.getByText("3 morceaux")).toBeTruthy();
    const album = dialog.getByRole<HTMLInputElement>("textbox", { name: /^Album/ });
    expect(album.value).toBe("Kind of Blue");
    expect(album.labels?.[0].textContent).toContain("· modifié");
    expect(dialog.getByText("1 fichier à modifier · 1 champ")).toBeTruthy();

    await app.user.click(dialog.getByRole("button", { name: "Enregistrer" }));
    const done = app.within(await app.screen.findByRole("dialog", { name: "Tags enregistrés" }));
    expect(done.getByText("1 fichier modifié · 2 fichiers déjà à jour")).toBeTruthy();
    expect(calls.find((c) => c.cmd === "tags_write")?.args).toEqual({
      ids: [1, 2, 3],
      fields: { album: "Kind of Blue" },
    });
    await app.user.click(done.getByRole("button", { name: "Fermer" }));
    // The tracks read again: nothing left to report.
    expect(await app.screen.findByText("Rien à signaler.")).toBeTruthy();
  });

  it("fixes every report at once, each track with its own value (KAN-54)", async () => {
    const tracks = [
      row({ artist: "AC/DC", album: "A" }),
      row({ artist: "AC/DC", album: "B" }),
      row({ artist: "ACDC", album: "C" }),
      row({ artist: "Daft Punk", album: "D" }),
      row({ artist: "Daft Punk", album: "E" }),
      row({ artist: "daft punk", album: "F" }),
    ];
    backend(tracks, writer(tracks));
    const app = await openHealth();
    await app.user.click(await line(app, "Artistes écrits de plusieurs façons"));
    expect(
      app.screen.getByText(
        "6 morceaux, chacun avec la valeur proposée ; rien n'est écrit avant « Enregistrer ».",
      ),
    ).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Corriger les 2 signalements…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
    expect(dialog.getByText("6 morceaux")).toBeTruthy();
    expect(dialog.getByText("avant : ACDC")).toBeTruthy();
    expect(dialog.getByText("avant : daft punk")).toBeTruthy();

    await app.user.click(dialog.getByRole("button", { name: "Enregistrer" }));
    const done = app.within(await app.screen.findByRole("dialog", { name: "Tags enregistrés" }));
    // Only the files whose values differ are sent.
    expect(done.getByText("2 fichiers modifiés")).toBeTruthy();
    expect([tracks[2][6], tracks[5][6]]).toEqual(["AC/DC", "Daft Punk"]);
    await app.user.click(done.getByRole("button", { name: "Fermer" }));
    expect(await app.screen.findByText("Rien à signaler.")).toBeTruthy();
  });

  it("opens the editor on a report whose value is typed by hand (KAN-54)", async () => {
    backend([row({ genre: null, album: "Seul" })]);
    const app = await openHealth();
    await app.user.click(await line(app, "Sans genre"));
    await app.user.click(app.screen.getByRole("button", { name: "Modifier les tags…" }));
    const dialog = app.within(app.screen.getByRole("dialog", { name: "Modifier les tags" }));
    expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "Genre" }).value).toBe("");
    expect(dialog.getByRole("button", { name: "Enregistrer" })).toHaveProperty("disabled", true);
    await app.user.click(dialog.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a list also outside the window's page", async () => {
    backend([row({ artist: null, album: "Seul" })]);
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { HealthPage } = await import("./HealthPage");
    // The tracks come from the window's store (KAN-86).
    const { TracksProvider } = await import("./TracksProvider");
    rtl.render(
      <TracksProvider>
        <HealthPage onDuplicates={vi.fn()} onShow={vi.fn()} />
      </TracksProvider>,
    );
    await userEvent.setup().click(await rtl.screen.findByRole("button", { name: /Sans artiste/ }));
    expect(rtl.screen.getByRole("heading", { name: "Sans artiste" })).toBeTruthy();
  });

  it("finds the ignored reports again after a restart", async () => {
    backend([row({ artist: null, album: "Seul" })]);
    libraries?.handle("health_ignored_set", { ignored: ["no-artist|track:1"] });
    const app = await openHealth();
    expect((await line(app, "Sans artiste")).textContent).toContain("1 ignorés");
  });

  it("shows a long list a hundred lines at a time, and says when nothing is wrong", async () => {
    backend(
      Array.from({ length: 150 }, (_, i) => row({ genre: null, album: `Album ${String(i)}` })),
    );
    const app = await openHealth();
    await app.user.click(await line(app, "Sans genre"));
    const list = app.screen.getByRole("list", { name: "Sans genre" });
    expect(app.within(list).getAllByRole("listitem")).toHaveLength(100);
    await app.user.click(
      app.screen.getByRole("button", { name: "Afficher 50 de plus (50 restants)" }),
    );
    expect(app.within(list).getAllByRole("listitem")).toHaveLength(150);
    expect(app.screen.queryByRole("button", { name: /de plus/ })).toBeNull();

    await app.user.click(app.screen.getByRole("button", { name: "← Tous les contrôles" }));
    await app.user.click(await line(app, "Pistes en double"));
    expect(app.screen.getByText("Rien à signaler.")).toBeTruthy();
  });

  it("asks the Rust side which albums without a picture have no folder image", async () => {
    const tracks = [
      row({ album: "Sans", cover: false, track: 1 }),
      row({ album: "Sans", cover: false, track: 2 }),
      row({ album: "Avec", track: 1 }),
    ];
    let answer: (ids: number[]) => void = () => undefined;
    const { calls } = backend(tracks, {
      tracks_without_folder_cover: () =>
        new Promise<number[]>((resolve) => {
          answer = resolve;
        }),
    });
    const app = await openHealth();
    const covers = await line(app, "Albums sans pochette");
    expect(covers.textContent).toContain("…");
    expect(covers).toHaveProperty("disabled", true);
    // Asked by an effect, a moment after the line shows.
    await app.waitFor(() => {
      expect(calls).toContainEqual({ cmd: "tracks_without_folder_cover", args: { ids: [1] } });
    });
    app.act(() => {
      answer([1]);
    });
    // Drawn once the answer is in: a slow machine takes a moment more.
    await app.waitFor(async () => {
      expect((await line(app, "Albums sans pochette")).textContent).toBe(
        "À corrigerAlbums sans pochette1",
      );
    });
  });

  it("asks the Rust side what the index keeps, and checks it once known (KAN-47)", async () => {
    const tracks = [row({ title: "Vieux" }), row({ title: "Ailleurs" }), row()];
    let answer: (details: HealthDetails) => void = () => undefined;
    backend(tracks, {
      health_details: () =>
        new Promise<HealthDetails>((resolve) => {
          answer = resolve;
        }),
    });
    const app = await openHealth();
    const old = await line(app, "Tags ID3v1 seulement");
    expect(old.textContent).toContain("…");
    expect(old).toHaveProperty("disabled", true);
    app.act(() => {
      answer({
        tracks: [[tracks[0][0], null, null, null, null, ONLY_ID3V1, null]],
        unreadable: [],
        template: "{titre}",
        misnamed: [[tracks[1][0], "Ailleurs.flac"]],
      });
    });
    await app.waitFor(async () => {
      expect((await line(app, "Tags ID3v1 seulement")).textContent).toBe(
        "À corrigerTags ID3v1 seulement1",
      );
    });
    await app.user.click(await line(app, "Noms qui ne suivent pas le modèle"));
    expect(app.screen.getByText("Modèle du dernier rangement : {titre}")).toBeTruthy();
    expect(app.screen.getByText("Proposé : « Ailleurs.flac »")).toBeTruthy();
  });

  it("makes the covers too heavy lighter in the cover window (KAN-58)", async () => {
    const tracks = [row({ album: "Lourd" }), row({ album: "Lourd" }), row({ album: "Pesant" })];
    const { calls } = backend(tracks, {
      health_details: () => ({
        tracks: tracks.map((t) => [t[0], 1600, 1600, 1_850_000, "00000000000000aa", 0, null]),
        unreadable: [],
        template: null,
        misnamed: [],
      }),
    });
    const app = await openHealth();
    await app.waitFor(async () => {
      expect((await line(app, "Pochettes trop lourdes")).textContent).toBe(
        "À voirPochettes trop lourdes2",
      );
    });
    await app.user.click(await line(app, "Pochettes trop lourdes"));
    await app.user.click(
      app.screen.getByRole("button", { name: "Alléger les pochettes des 2 albums…" }),
    );
    expect(
      (await app.screen.findByRole("heading", { name: /^Alléger les pochettes · / })).textContent,
    ).toBe("Alléger les pochettes · 2 albums");
    await app.waitFor(() => {
      expect(calls.find((c) => c.cmd === "cover_lighten_preview")?.args).toEqual({
        ids: [1, 2, 3],
        options: { shrink: 1200, strip: "none" },
      });
    });
    await app.user.keyboard("{Escape}");
    const issues = app.screen.getByRole("list", { name: "Pochettes trop lourdes" });
    const first = app.within(issues).getAllByRole("listitem")[0];
    const album = app.within(first).getByRole("strong").textContent;
    await app.user.click(app.within(first).getByRole("button", { name: "Alléger…" }));
    expect(
      (await app.screen.findByRole("heading", { name: /^Alléger les pochettes · / })).textContent,
    ).toBe(`Alléger les pochettes · ${album}`);
    // The other checks are not made lighter.
    await app.user.keyboard("{Escape}");
    await app.user.click(app.screen.getByRole("button", { name: "← Tous les contrôles" }));
    await app.user.click(await line(app, "Pochettes non carrées"));
    expect(app.screen.queryByRole("button", { name: "Alléger…" })).toBeNull();
  });

  /** The Rust side's bin and reasons (KAN-102), on the test's rows. */
  function binned(tracks: TrackRow[]): Record<string, Override> {
    const bin = createMockDuplicates(
      () => tracks,
      (id) => tracks.find((t) => t[0] === id),
      () => undefined,
      // Told to the window, as the Rust side does.
      () => void emit(LIBRARY_EVENTS.changed),
    );
    const answers = (cmd: string): Override => {
      return (args) => bin.handle(cmd, args);
    };
    return {
      health_details: () => mockHealthDetails(tracks, null, []),
      unreadable_trash: answers("unreadable_trash"),
      duplicates_last: answers("duplicates_last"),
      duplicates_undo: answers("duplicates_undo"),
    };
  }

  /** The line of the report about `title`. */
  function report(app: App, title: string) {
    const item = app.screen.getByText(title).closest("li");
    return app.within(item as HTMLElement);
  }

  it("says why files do not read, sends an empty one and a web page to the bin, and puts them back (KAN-102)", async () => {
    // Their ids choose their reasons (src/dev/mockHealth.ts).
    nextId = 7;
    const unread = (title: string, size: number) => row({ title, status: 1, size });
    const old = unread("Ancien", 4_000);
    const empty = unread("Vide", 0);
    const page = unread("Page", 138);
    nextId = 11;
    const held = unread("Ouvert", 5_000_000);
    const tracks = [old, empty, page, held, row()];
    const { calls } = backend(tracks, binned(tracks));
    const app = await openHealth();
    expect((await line(app, "Fichiers illisibles")).textContent).toBe("GraveFichiers illisibles4");
    await app.user.click(await line(app, "Fichiers illisibles"));
    expect(await app.screen.findByText("Fichier vide")).toBeTruthy();
    expect(report(app, "Vide").getByText(empty[4])).toBeTruthy();
    expect(report(app, "Page").getByText("Pas du son : une page web")).toBeTruthy();
    // One a program holds may be fine, and nothing says why the old one is.
    const send = { name: "Envoyer à la corbeille…" };
    expect(report(app, "Ouvert").getByText(/^Ouvert par un autre programme/)).toBeTruthy();
    expect(report(app, "Ouvert").queryByRole("button", send)).toBeNull();
    expect(report(app, "Ancien").getByText(/^Raison inconnue/)).toBeTruthy();
    expect(report(app, "Ancien").queryByRole("button", send)).toBeNull();

    // Asked first: « Annuler » sends nothing.
    await app.user.click(report(app, "Page").getByRole("button", send));
    const question = report(app, "Page").getByRole("group", {
      name: "Confirmer la mise à la corbeille",
    });
    expect(app.within(question).getByText(/138 octets libérés/)).toBeTruthy();
    await app.user.click(app.within(question).getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("group", { name: /corbeille/ })).toBeNull();
    expect(calls.some((c) => c.cmd === "unreadable_trash")).toBe(false);

    for (const track of [page, empty]) {
      const title = track[5];
      await app.user.click(report(app, title).getByRole("button", send));
      await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
      await app.waitFor(() => {
        expect(app.screen.queryByText(title)).toBeNull();
      });
      expect(app.screen.getByRole("status").textContent).toContain(
        "1 fichier envoyé à la corbeille",
      );
      expect(calls).toContainEqual({ cmd: "unreadable_trash", args: { ids: [track[0]] } });
    }

    // The last one comes back, with its reason.
    await app.user.click(
      await app.screen.findByRole("button", { name: "Annuler la dernière mise à la corbeille" }),
    );
    expect(await app.screen.findByText("Vide")).toBeTruthy();
    expect(app.screen.getByRole("status").textContent).toBe("1 fichier remis à sa place.");
    expect(report(app, "Vide").getByText("Fichier vide")).toBeTruthy();
    expect(app.screen.queryByRole("button", { name: /dernière mise à la corbeille/ })).toBeNull();
    // What was said is not said again on the way back.
    await app.user.click(app.screen.getByRole("button", { name: "← Tous les contrôles" }));
    await app.user.click(await line(app, "Fichiers illisibles"));
    expect(app.screen.queryByRole("status")).toBeNull();
  });

  it("lists the files that do not read before their reasons are known (KAN-102)", async () => {
    const tracks = [row({ title: "Vide", status: 1, size: 0 }), row()];
    let answer: (details: HealthDetails) => void = () => undefined;
    backend(tracks, {
      health_details: () =>
        new Promise<HealthDetails>((resolve) => {
          answer = resolve;
        }),
    });
    const app = await openHealth();
    await app.user.click(await line(app, "Fichiers illisibles"));
    // Listed, without a reason nor a way to the bin yet.
    expect(report(app, "Vide").getByText(tracks[0][4])).toBeTruthy();
    const send = { name: "Envoyer à la corbeille…" };
    expect(report(app, "Vide").queryByRole("button", send)).toBeNull();
    app.act(() => {
      answer({
        tracks: [],
        unreadable: [[tracks[0][0], "Fichier vide", true]],
        template: null,
        misnamed: [],
      });
    });
    expect(await app.screen.findByText("Fichier vide")).toBeTruthy();
    expect(report(app, "Vide").getByRole("button", send)).toBeTruthy();
  });

  it("says why a file stays when the bin refuses it (KAN-102)", async () => {
    nextId = 8;
    const tracks = [row({ title: "Vide", status: 1, size: 0 })];
    backend(tracks, {
      ...binned(tracks),
      unreadable_trash: () => ({
        trashed: 0,
        freed: 0,
        refused: [{ id: 8, refusal: { code: "changed" } }],
      }),
    });
    const app = await openHealth();
    await app.user.click(await line(app, "Fichiers illisibles"));
    await app.user.click(await app.screen.findByRole("button", { name: /^Envoyer/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    expect((await app.screen.findByRole("status")).textContent).toBe(
      "« Vide » laissé : modifié depuis sa lecture : relance l'analyse.",
    );
    expect(app.screen.getByText("Fichier vide")).toBeTruthy();
  });

  it("counts the tracks the built-in player passes over, and opens the list on them (KAN-102)", async () => {
    // The preview's own tracks: some albums are in Musepack, others in WMA.
    const { mock } = backend(null, {}, 0.1);
    const rows = mock.handle("tracks_list", undefined) as TrackRow[];
    const present = (format: string) => rows.filter((r) => r[13] === format && r[2] === 0).length;
    const [musepack, wma] = [present("Musepack"), present("WMA")];
    expect(Math.min(musepack, wma)).toBeGreaterThan(1);

    const app = await openHealth();
    const look = await line(app, "Non joués par le lecteur intégré");
    expect(look.textContent).toBe("À voirNon joués par le lecteur intégré2");
    await app.user.click(look);
    expect(report(app, "Musepack").getByText(`${String(musepack)} morceaux`)).toBeTruthy();
    expect(report(app, "WMA").getByText(`${String(wma)} morceaux`)).toBeTruthy();
    expect(report(app, "WMA").queryByRole("button", { name: /Explorateur/ })).toBeNull();
    await app.user.click(report(app, "WMA").getByRole("button", { name: "Voir dans la liste" }));
    // The music page, its filter on.
    expect(await app.screen.findByRole("button", { name: "Retirer le filtre WMA" })).toBeTruthy();
  });

  it("says why the checks of the index say nothing when the Rust side refuses", async () => {
    backend([row()], { health_details: refuse({ code: "database", message: "fermée" }) });
    const app = await openHealth();
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : fermée",
    );
    // Not left waiting: nothing to say.
    await app.waitFor(async () => {
      expect((await line(app, "Pochettes trop lourdes")).textContent).toBe(
        "À voirPochettes trop lourdes0",
      );
    });
    await app.user.click(await line(app, "Noms qui ne suivent pas le modèle"));
    expect(app.screen.getByText(/Aucun modèle choisi pour l'instant/)).toBeTruthy();
  });

  it("says when there is nothing to check, or when the Rust side refuses", async () => {
    backend([], {
      health_ignored_get: refuse({ code: "database", message: "fermée" }),
      tracks_without_folder_cover: refuse({ code: "database", message: "fermée" }),
    });
    const app = await openHealth();
    expect(
      await app.screen.findByText("Rien à contrôler : ajoute d'abord une bibliothèque."),
    ).toBeTruthy();
    expect(app.screen.getByRole("alert").textContent).toBe("Erreur de la base de Kanade : fermée");
  });

  it("puts a report back when the ignored ones cannot be kept", async () => {
    backend([row({ artist: null, album: "Seul" })], {
      health_ignored_set: refuse({ code: "database", message: "plein" }),
    });
    const app = await openHealth();
    await app.user.click(await line(app, "Sans artiste"));
    await app.user.click(app.screen.getByRole("button", { name: "Ignorer" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : plein",
    );
    expect(app.screen.getByRole("button", { name: "Ignorer" })).toBeTruthy();
  });
});
