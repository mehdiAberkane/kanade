// @vitest-environment jsdom
// The Doublons page (KAN-9) as a user meets it: the whole App, the fake
// libraries of the preview, tracks made by hand, and the duplicates the
// Rust side would find given by each test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openPage } from "../dev/testPages";
import type { Found, TrashChange } from "../lib/duplicates";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

/** A track of « Kind of Blue »; MP3 when `mp3`. */
function row(id: number, title: string, durationMs: number, mp3 = false, suffix = ""): TrackRow {
  return [
    id,
    1,
    0,
    null,
    `D:\\Musique\\Kind of Blue\\${title}${suffix}.${mp3 ? "mp3" : "flac"}`,
    title,
    "Miles Davis",
    "Miles Davis",
    "Kind of Blue",
    id,
    1,
    1959,
    "Jazz",
    mp3 ? "MP3" : "FLAC",
    durationMs,
    mp3 ? 320 : 900,
    mp3 ? 6_291_456 : 30_000_000,
    null,
    1,
    true,
    false,
    false,
    0,
    null,
    44_100,
    mp3 ? null : 16,
    null,
    !mp3,
    null,
    null,
    0,
    null,
    0,
  ];
}

/** « So What » twice, the same file; « Blue in Green » in FLAC and in MP3. */
const TRACKS = [
  row(1, "So What", 545_000),
  row(2, "So What", 545_000, false, " (1)"),
  row(3, "Blue in Green", 337_000),
  row(4, "Blue in Green", 337_500, true),
];
const FOUND: Found = { groups: [{ kind: "identical", ids: [1, 2] }], unprinted: 0 };

type Override = (args: InvokeArgs | undefined) => unknown;

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return () => Promise.reject(error);
}

function backend(
  tracks: TrackRow[],
  found: Found | (() => unknown),
  overrides: Record<string, Override> = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  let last: TrashChange | null = null;
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  const answers: Record<string, Override> = {
    tracks_list: () => tracks,
    duplicates_find: typeof found === "function" ? found : () => found,
    duplicates_last: () => last,
    duplicates_trash: (args) => {
      const groups = (args as { groups: { keep: number; trash: number[] }[] }).groups;
      last = { doneMs: Date.UTC(2026, 10, 30, 12), files: groups[0].trash.length };
      return { trashed: groups[0].trash.length, freed: 6_291_456, refused: [] };
    },
    duplicates_undo: () => {
      last = null;
      return { restored: 1, missing: 0 };
    },
    ...overrides,
  };
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const answer = answers[cmd] as Override | undefined;
      if (answer) return answer(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

async function openApp(page = "Doublons") {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const user = userEvent.setup();
  const app = { ...rtl, user };
  await openPage(app, page);
  return app;
}

type App = Awaited<ReturnType<typeof openApp>>;

/** A group of the page, by the kind it says. */
async function group(app: App, kind: RegExp) {
  return app.within(await app.screen.findByRole("article", { name: kind }));
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

beforeEach(() => {
  vi.useRealTimers();
});

describe("the Doublons page", () => {
  it("shows each group, proposes which to keep, sends the chosen to the bin and undoes it", async () => {
    const { calls } = backend(TRACKS, { ...FOUND, unprinted: 3 });
    const app = await openApp();
    expect(await app.screen.findByText("2 groupes")).toBeTruthy();
    expect(app.screen.getByText(/L'analyse du son de 3 morceaux n'est pas finie/)).toBeTruthy();
    const titles = app
      .within(app.screen.getByRole("main"))
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(titles).toEqual(["Fichiers identiques", "Probablement le même morceau"]);
    // One group of identical files: nothing to do of them all at once.
    expect(app.screen.queryByRole("button", { name: /par groupe/ })).toBeNull();

    const blue = await group(app, /Probablement le même morceau/);
    const keepFlac = blue.getByRole("radio", { name: "Garder Blue in Green, FLAC" });
    expect((keepFlac as HTMLInputElement).checked).toBe(true);
    expect(blue.getByText("Proposé : « Blue in Green » (FLAC), sans perte.")).toBeTruthy();
    const send = blue.getByRole("button", { name: "Envoyer à la corbeille…" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    // The track kept cannot go.
    const flacBox = blue.getByRole("checkbox", {
      name: "Envoyer Blue in Green, FLAC, à la corbeille",
    });
    expect((flacBox as HTMLInputElement).disabled).toBe(true);

    await app.user.click(
      blue.getByRole("checkbox", { name: "Envoyer Blue in Green, MP3, à la corbeille" }),
    );
    await app.user.click(send);
    const confirm = app.within(
      app.screen.getByRole("alertdialog", { name: "Mettre à la corbeille" }),
    );
    expect(confirm.getByText("« Blue in Green »")).toBeTruthy();
    expect(confirm.getByText(/1 fichier à la corbeille de Windows, 6 Mo libérés\./)).toBeTruthy();
    expect(confirm.getByText(/passent sur « Blue in Green » \(FLAC\)/)).toBeTruthy();
    // Changed its mind, then went ahead.
    await app.user.click(confirm.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("alertdialog")).toBeNull();
    await app.user.click(send);
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    expect(
      await app.screen.findByText("1 fichier envoyé à la corbeille, 6 Mo libérés."),
    ).toBeTruthy();
    expect(calls.find((c) => c.cmd === "duplicates_trash")?.args).toEqual({
      groups: [{ keep: 3, trash: [4] }],
    });

    // The page keeps the last sending once its notice is gone, as Rust tells it.
    const undo = { name: "Annuler la dernière mise à la corbeille" };
    await app.act(() => emit("libraries-changed"));
    expect(await app.screen.findByRole("button", undo)).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(await app.screen.findByText("1 fichier remis à sa place.")).toBeTruthy();
    await app.act(() => emit("libraries-changed"));
    await app.waitFor(() => {
      expect(app.screen.queryByRole("button", undo)).toBeNull();
    });
  });

  it("keeps another track than the one proposed, and sets a group aside", async () => {
    const { calls } = backend(TRACKS, FOUND);
    const app = await openApp();
    const blue = await group(app, /Probablement le même morceau/);
    const mp3Box = blue.getByRole("checkbox", {
      name: "Envoyer Blue in Green, MP3, à la corbeille",
    });
    await app.user.click(mp3Box);
    // Kept instead: it no longer goes.
    await app.user.click(blue.getByRole("radio", { name: "Garder Blue in Green, MP3" }));
    expect((mp3Box as HTMLInputElement).checked).toBe(false);
    expect((mp3Box as HTMLInputElement).disabled).toBe(true);
    // Untick a box, tick it again.
    const flacBox = blue.getByRole("checkbox", {
      name: "Envoyer Blue in Green, FLAC, à la corbeille",
    });
    await app.user.click(flacBox);
    await app.user.click(flacBox);
    expect((flacBox as HTMLInputElement).checked).toBe(false);

    await app.user.click(blue.getByRole("button", { name: "Ce ne sont pas des doublons" }));
    expect(await app.screen.findByText("1 groupe")).toBeTruthy();
    expect(calls.find((c) => c.cmd === "health_ignored_set")?.args).toEqual({
      ignored: ["doublons|3,4"],
    });
    await app.user.click(app.screen.getByRole("button", { name: "Voir les 1 écartés" }));
    expect(await app.screen.findByText("1 groupe écarté")).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Remettre parmi les doublons" }));
    expect(await app.screen.findByText("Aucun groupe écarté.")).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Revenir aux doublons" }));
    expect(await app.screen.findByText("2 groupes")).toBeTruthy();
  });

  it("plays a version, and tells a file kept online, a format left out, a failure", async () => {
    let answer: unknown = { online: 1, leftOut: [], windows: null, added: [] };
    const { calls } = backend(TRACKS, FOUND, {
      audio_add: () => answer,
      duplicates_trash: refuse({ code: "trash_busy" }),
    });
    const app = await openApp();
    const so = await group(app, /Fichiers identiques/);
    const listen = so.getAllByRole("button", { name: "Écouter So What, FLAC" });
    await app.user.click(listen[0]);
    expect(await app.screen.findByText(/Ce fichier n'est que sur OneDrive/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "audio_add")?.args).toEqual({
      ids: [1],
      start: 0,
      mode: "play",
      allowOnline: false,
    });
    answer = { online: 0, leftOut: [], windows: { launched: true }, added: [] };
    await app.user.click(listen[1]);
    expect(await app.screen.findByText(/le lecteur de Windows s'en charge/)).toBeTruthy();
    // The second one: the first is kept.
    await app.user.click(so.getAllByRole("checkbox", { name: /So What.*corbeille/ })[1]);
    await app.user.click(so.getByRole("button", { name: "Envoyer à la corbeille…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    expect(await app.screen.findByText(/Des fichiers partent déjà à la corbeille/)).toBeTruthy();
  });

  it("says when the duplicates cannot be read, an undo fails, or there is none", async () => {
    backend(TRACKS, refuse({ code: "database", message: "locked" }), {
      health_ignored_get: refuse({ code: "database", message: "busy" }),
    });
    const app = await openApp();
    expect(await app.screen.findByRole("alert")).toBeTruthy();
    expect(app.screen.getByText("Recherche des doublons…")).toBeTruthy();
    app.cleanup();
    libraries?.dispose();

    let last: TrashChange | null = { doneMs: Date.UTC(2026, 10, 30, 12), files: 2 };
    backend(
      [row(1, "So What", 545_000)],
      { groups: [], unprinted: 0 },
      {
        duplicates_last: () => last,
        duplicates_undo: () => {
          last = null;
          return refuse({ code: "no_trash_change" })();
        },
      },
    );
    const empty = await openApp();
    expect(await empty.screen.findByText("Aucun doublon trouvé.")).toBeTruthy();
    expect(await empty.screen.findByText(/2 fichiers\./)).toBeTruthy();
    await empty.user.click(
      empty.screen.getByRole("button", { name: "Annuler la dernière mise à la corbeille" }),
    );
    expect(await empty.screen.findByText("Aucune mise à la corbeille à annuler.")).toBeTruthy();
  });

  it("says once what the copies share, then only what tells them apart (KAN-194)", async () => {
    const copy = row(2, "So What", 545_000, false, " (1)");
    copy[9] = 1;
    const untagged = row(4, "Blue in Green", 337_500, true);
    untagged[12] = null;
    backend([TRACKS[0], copy, TRACKS[2], untagged], FOUND);
    const app = await openApp();
    const so = await group(app, /Fichiers identiques/);
    expect(
      so.getByText("En commun : FLAC, 900 kb/s, 28,6 Mo, 9:05, avec pochette, tags complets."),
    ).toBeTruthy();
    expect(so.queryByRole("term")).toBeNull();
    // Each copy's own part of its path, that its controls are said with.
    const own = so.getAllByRole("listitem").map((li) => li.querySelector("strong")?.textContent);
    expect(own).toEqual(["So What.flac", "So What (1).flac"]);
    const second = so.getAllByRole("radio")[1];
    expect(
      document.getElementById(second.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe("D:\\Musique\\Kind of Blue\\So What (1).flac");

    const blue = await group(app, /Probablement/);
    const mp3 = app.within(blue.getAllByRole("listitem")[1]);
    expect(mp3.getAllByRole("term").map((dt) => dt.textContent)).toEqual([
      "Piste",
      "Genre",
      "Format",
      "Débit",
      "Taille",
      "Durée",
      "Tags",
    ]);
    expect(mp3.getAllByRole("definition").map((dd) => dd.textContent)).toEqual([
      "4",
      "vide",
      "MP3",
      "320 kb/s",
      "6 Mo",
      "5:38",
      "Incomplets",
    ]);
  });

  it("opens the ten first groups, and keeps one copy of each identical file", async () => {
    const many: TrackRow[] = [];
    const groups: Found["groups"] = [];
    for (let i = 0; i < 12; i++) {
      many.push(
        row(i * 2 + 1, `Titre ${String(i)}`, 100_000 + i * 10_000),
        row(i * 2 + 2, `Titre ${String(i)}`, 100_000 + i * 10_000, false, " (1)"),
      );
      groups.push({ kind: "identical", ids: [i * 2 + 1, i * 2 + 2] });
    }
    let answer: (report: unknown) => void = () => undefined;
    const { calls } = backend(
      many,
      { groups, unprinted: 0 },
      { duplicates_trash: () => new Promise((resolve) => (answer = resolve)) },
    );
    const app = await openApp();
    const heads = async () =>
      (await app.screen.findAllByRole("button", { name: /fichiers, .* en trop$/ })).map((b) =>
        b.getAttribute("aria-expanded"),
      );
    expect(await heads()).toEqual([...Array<string>(10).fill("true"), "false", "false"]);
    const last = await group(app, /Titre 11$/);
    const fold = last.getByRole("button", { name: /^Titre 11/ });
    expect(last.queryByRole("radio")).toBeNull();
    await app.user.click(fold);
    expect(last.getAllByRole("radio")).toHaveLength(2);
    await app.user.click(fold);
    expect(last.queryByRole("radio")).toBeNull();

    // The copy picked by hand is the one kept.
    const first = await group(app, /Titre 0$/);
    await app.user.click(first.getAllByRole("radio")[1]);
    const each = app.screen.getByRole("button", { name: "Ne garder qu'une copie par groupe…" });
    await app.user.click(each);
    await app.user.click(
      app.within(app.screen.getByRole("alertdialog")).getByRole("button", { name: "Annuler" }),
    );
    expect(calls.some((c) => c.cmd === "duplicates_trash")).toBe(false);
    await app.user.click(each);
    const question = app.within(app.screen.getByRole("alertdialog"));
    expect(question.getByText("12 morceaux")).toBeTruthy();
    await app.user.click(question.getByRole("button", { name: "Envoyer à la corbeille" }));
    const sent = calls.find((c) => c.cmd === "duplicates_trash")?.args as { groups: unknown[] };
    expect(sent.groups).toHaveLength(12);
    expect(sent.groups.slice(0, 2)).toEqual([
      { keep: 2, trash: [1] },
      { keep: 3, trash: [4] },
    ]);
    const busy = app.screen.getByRole("button", { name: "Envoi à la corbeille…" });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    // What was left is said, the first ones by name, the others counted.
    await app.act(async () => {
      answer({
        trashed: 3,
        freed: 1024,
        refused: many.slice(3, 12).map(([id]) => ({ id, refusal: { code: "changed" } })),
      });
      await Promise.resolve();
    });
    expect(await app.screen.findByText(/^Et \d+ autres\.$/)).toBeTruthy();
    expect(
      app.screen.getByRole("button", { name: "Ne garder qu'une copie par groupe…" }),
    ).toBeTruthy();
  });

  it("shows the groups by thirty, and a group refused", async () => {
    const many: TrackRow[] = [];
    const groups: Found["groups"] = [];
    for (let i = 0; i < 35; i++) {
      many.push(
        row(i * 2 + 1, `Titre ${String(i)} a`, 100_000),
        row(i * 2 + 2, `Titre ${String(i)} b`, 300_000),
      );
      groups.push({ kind: "sound", ids: [i * 2 + 1, i * 2 + 2] });
    }
    backend(
      many,
      { groups, unprinted: 0 },
      {
        duplicates_trash: () => ({
          trashed: 0,
          freed: 0,
          refused: [{ id: 2, refusal: { code: "changed" } }],
        }),
      },
    );
    const app = await openApp();
    expect(await app.screen.findByText("35 groupes")).toBeTruthy();
    expect(app.screen.getAllByRole("article")).toHaveLength(30);
    await app.user.click(app.screen.getByRole("button", { name: "Afficher plus (5 restants)" }));
    expect(app.screen.getAllByRole("article")).toHaveLength(35);
    const first = app.within(app.screen.getAllByRole("article")[0]);
    await app.user.click(first.getByRole("checkbox", { name: /Titre 0 b.*corbeille/ }));
    await app.user.click(first.getByRole("button", { name: "Envoyer à la corbeille…" }));
    await app.user.click(app.screen.getByRole("button", { name: "Envoyer à la corbeille" }));
    expect(
      await app.screen.findByText(
        "« Titre 0 b » laissé : modifié depuis sa lecture : relance l'analyse.",
      ),
    ).toBeTruthy();
  });

  it("shows a track with few tags, and the failures to play, to set aside, to read the bin", async () => {
    /** Without artist, bitrate, cover nor genre, in a library not listed. */
    const bare = (id: number, suffix: string): TrackRow => {
      const made = row(id, "Bare", 200_000, false, suffix);
      made[1] = 9;
      made[6] = null;
      made[12] = null;
      made[15] = null;
      made[19] = false;
      return made;
    };
    const locked = refuse({ code: "database", message: "locked" });
    backend(
      [bare(10, ""), bare(11, " (1)")],
      { groups: [{ kind: "identical", ids: [10, 11] }], unprinted: 0 },
      {
        audio_add: locked,
        health_ignored_set: locked,
        duplicates_last: locked,
      },
    );
    const app = await openApp();
    const bareGroup = await group(app, /Fichiers identiques : Bare/);
    expect(
      bareGroup.getByText("En commun : FLAC, 28,6 Mo, 3:20, sans pochette, tags incomplets."),
    ).toBeTruthy();
    await app.user.click(bareGroup.getAllByRole("button", { name: "Écouter Bare, FLAC" })[0]);
    expect(await app.screen.findByText(/locked/)).toBeTruthy();
    await app.user.click(bareGroup.getByRole("button", { name: "Ce ne sont pas des doublons" }));
    // Not kept: still among the duplicates, and said on the page, over the
    // notice of what did not play.
    await app.waitFor(() => {
      expect(app.screen.getAllByRole("alert")).toHaveLength(2);
    });
    expect(app.screen.getByText("1 groupe")).toBeTruthy();
    expect(app.screen.queryByRole("button", { name: /Annuler la dernière/ })).toBeNull();
  });

  it("is reached from the Santé page, which counts its groups", async () => {
    backend(TRACKS, FOUND);
    const app = await openApp("Santé");
    await app.user.click(await app.screen.findByRole("button", { name: "Doublons : 2 groupes" }));
    expect(await app.screen.findByRole("heading", { name: "Doublons", level: 1 })).toBeTruthy();
    app.cleanup();
    libraries?.dispose();

    backend([row(1, "So What", 545_000)], { groups: [], unprinted: 0 });
    const none = await openApp("Santé");
    expect(await none.screen.findByRole("button", { name: "Doublons : aucun" })).toBeTruthy();
    none.cleanup();
    libraries?.dispose();

    backend(TRACKS.slice(2), { groups: [], unprinted: 0 });
    const one = await openApp("Santé");
    expect(await one.screen.findByRole("button", { name: "Doublons : 1 groupe" })).toBeTruthy();
    one.cleanup();
    libraries?.dispose();

    backend(TRACKS, refuse({ code: "database", message: "locked" }));
    const failed = await openApp("Santé");
    expect(await failed.screen.findByText(/des morceaux sans problème/)).toBeTruthy();
    expect(failed.screen.queryByRole("button", { name: /^Doublons :/ })).toBeNull();
  });
});
