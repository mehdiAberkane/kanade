// The fake playlists of the browser preview and the component tests
// (KAN-31): edited as playlists.rs edits them (names unique without case,
// each track once, all or nothing), a few sample ones made of the sample
// tracks, and the files of the dialogs: an export saved, then imports of a
// M3U playlist and of Ongaku's backup, mostly found among the tracks. The
// playlists by rule and the automatic ones (KAN-57) are worked out at each
// read (mockRules.ts), and the folder of playlists kept up to date is
// chosen in a fake dialog.
import type { InvokeArgs } from "@tauri-apps/api/core";
import type { LibraryError } from "../lib/libraries";
import { matchKey, type Mark } from "../lib/marks";
import {
  MAX_NAME_CHARS,
  MAX_TRACKS,
  type EditOutcome,
  type Imported,
  type M3uEntry,
  type Playlist,
  type PlaylistEdit,
  type PlaylistFolder,
  type Playlists,
} from "../lib/playlists";
import type { FolderState } from "../lib/playlistFolder";
import type { Rule } from "../lib/rules";
import type { TrackRow } from "../lib/tracks";
import { automatic, preview, problemOf, selectRows } from "./mockRules";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a playlist command");

function refuse(error: LibraryError): Promise<never> {
  // The Rust side rejects with the error itself, not an Error.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error);
}

/** A name as playlists.rs keeps it, or null when none is left. */
function clean(name: string): string | null {
  // Control characters: those of C0, DEL and C1.
  // eslint-disable-next-line no-control-regex -- they are what is taken out
  const kept = Array.from(name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim())
    .slice(0, MAX_NAME_CHARS)
    .join("")
    .trimEnd();
  return kept === "" ? null : kept;
}

/** `list` with `moved` taken out and put back before `before` (playlists.rs). */
function reordered(list: number[], moved: number[], before: number | null): number[] {
  const moving = new Set(moved);
  if (before !== null && moving.has(before)) return list;
  const taken = list.filter((t) => moving.has(t));
  const rest = list.filter((t) => !moving.has(t));
  const at = before === null ? -1 : rest.indexOf(before);
  rest.splice(at < 0 ? rest.length : at, 0, ...taken);
  return rest;
}

export interface MockPlaylistOptions {
  /** No playlist at first (?playlists=empty). */
  empty?: boolean;
  /** Each library's root, by id: a rule's folder is relative to it. */
  roots?: () => Map<number, string>;
  /** The tracks of each automatic playlist (Réglages). */
  autoSize?: () => number;
}

/** Where the fake folder of playlists is (Réglages › Listes de lecture). */
export const MOCK_LIST_FOLDER = "D:\\Listes de lecture";

const NO_FOLDER: FolderState = {
  folder: null,
  files: 0,
  conflicts: [],
  error: null,
  updatedMs: null,
};

/** `rows`: the tracks as the list has them. */
export function createMockPlaylists(
  rows: () => TrackRow[],
  { empty = false, roots = () => new Map(), autoSize = () => 50 }: MockPlaylistOptions = {},
) {
  let folders: PlaylistFolder[] = [];
  /** Those by rule hold no track here: `state` works them out. */
  let playlists: Playlist[] = [];
  let nextId = 1;
  let seeded = empty;
  let imports = 0;
  let picks = 0;
  let listFolder = NO_FOLDER;
  /** What each edit took, by its number (KAN-176): what puts it back, and gives its id. */
  const undos = new Map<number, () => number>();
  let lastUndo = 0;
  const now = Date.now();

  /** The sample: « Soirées » holding two playlists, two others outside. */
  function seed() {
    if (seeded) return;
    seeded = true;
    const ids = rows().map((r) => r[0]);
    const some = (from: number, n: number) => ids.slice(from, from + n);
    folders = [{ id: 1, name: "Soirées" }];
    const byHand = (
      id: number,
      name: string,
      folder: number | null,
      tracks: number[],
      ago: number,
    ): Playlist => ({ id, name, folder, tracks, changedMs: now - ago, rule: null });
    const byRule = (id: number, name: string, rule: Rule, ago: number): Playlist => ({
      id,
      name,
      folder: null,
      tracks: [],
      changedMs: now - ago,
      rule,
    });
    playlists = [
      byHand(1, "Apéro jazz", 1, some(0, 24), 3_600_000),
      byHand(2, "Dîner", 1, some(30, 12), 86_400_000),
      byHand(3, "Voiture", null, some(50, 60), 600_000),
      byHand(4, "Découvertes", null, [], 7_200_000),
      byRule(
        5,
        "Rock des années 90",
        {
          genre: "Rock",
          yearFrom: 1990,
          yearTo: 1999,
          order: "random",
          seed: 7,
          limit: { unit: "tracks", value: 50 },
        },
        1_800_000,
      ),
      byRule(
        6,
        "Longues écoutes",
        { minSeconds: 360, order: "library", limit: { unit: "minutes", value: 120 } },
        172_800_000,
      ),
    ];
    nextId = 7;
  }

  /** The playlists as playlists_get gives them: those by rule worked out now. */
  function state(): Playlists {
    const all = rows();
    const at = Date.now();
    return structuredClone({
      folders,
      playlists: playlists.map((p) =>
        p.rule ? { ...p, tracks: selectRows(p.rule, all, roots(), at).map((r) => r[0]) } : p,
      ),
      auto: automatic(all, autoSize(), at),
    });
  }

  /** Why rules.rs would refuse a rule; null when it keeps it. */
  function checked(rule: Rule): LibraryError | null {
    const problem = problemOf(rule, [...roots().keys()]);
    return problem ? { code: "invalid_rule", problem } : null;
  }

  function taken(names: { id: number; name: string }[], name: string, own?: number) {
    return names.some((n) => n.id !== own && n.name.toLowerCase() === name.toLowerCase());
  }

  /** `base`, numbered « (2) », « (3) »… until it is free. */
  function free(base: string): string {
    if (!taken(playlists, base)) return base;
    for (let n = 2; ; n++) {
      const suffix = ` (${String(n)})`;
      const name =
        Array.from(base)
          .slice(0, MAX_NAME_CHARS - suffix.length)
          .join("")
          .trimEnd() + suffix;
      if (!taken(playlists, name)) return name;
    }
  }

  /** Adds each known track once; how many went in, how many it held. */
  function append(
    list: Playlist,
    tracks: number[],
  ): { added: number; already: number } | LibraryError {
    const known = new Set(rows().map((r) => r[0]));
    const held = new Set(list.tracks);
    let added = 0;
    let already = 0;
    const next = [...list.tracks];
    for (const id of tracks) {
      if (held.has(id)) already += 1;
      else if (known.has(id)) {
        held.add(id);
        next.push(id);
        added += 1;
      }
    }
    if (next.length > MAX_TRACKS) return { code: "playlist_full", max: MAX_TRACKS };
    list.tracks = next;
    return { added, already };
  }

  /** Keeps what puts back what an edit took; its number. */
  const keep = (putBack: () => number) => {
    undos.set(++lastUndo, putBack);
    return lastUndo;
  };

  function edit(change: PlaylistEdit): EditOutcome | Promise<never> {
    seed();
    const outcome: EditOutcome = {
      playlists: state(),
      created: null,
      added: 0,
      already: 0,
      undo: null,
    };
    const playlist = "id" in change ? playlists.find((p) => p.id === change.id) : undefined;
    const folder = "id" in change ? folders.find((f) => f.id === change.id) : undefined;
    const named = "name" in change ? clean(change.name) : null;
    switch (change.kind) {
      case "create":
      case "import": {
        let name: string;
        if (change.kind === "create") {
          if (named === null) return refuse({ code: "playlist_name_empty" });
          if (taken(playlists, named)) return refuse({ code: "playlist_name_taken", name: named });
          if (change.folder !== null && !folders.some((f) => f.id === change.folder)) {
            return refuse({ code: "playlist_not_found" });
          }
          name = named;
        } else {
          name = free(named ?? "Liste importée");
        }
        const made: Playlist = {
          id: nextId++,
          name,
          folder: change.kind === "create" ? change.folder : null,
          tracks: [],
          changedMs: Date.now(),
          rule: null,
        };
        const done = append(made, change.tracks);
        if ("code" in done) return refuse(done);
        playlists.push(made);
        Object.assign(outcome, done, { created: made.id });
        break;
      }
      case "createRule":
      case "importRule": {
        let name: string;
        if (change.kind === "createRule") {
          if (named === null) return refuse({ code: "playlist_name_empty" });
          if (taken(playlists, named)) return refuse({ code: "playlist_name_taken", name: named });
          name = named;
        } else {
          name = free(named ?? "Liste importée");
        }
        const refused = checked(change.rule);
        if (refused) return refuse(refused);
        playlists.push({
          id: nextId,
          name,
          folder: change.kind === "createRule" ? change.folder : null,
          tracks: [],
          changedMs: Date.now(),
          rule: change.rule,
        });
        outcome.created = nextId++;
        break;
      }
      case "setRule":
      case "freeze": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        if (!playlist.rule) return refuse({ code: "playlist_by_hand" });
        if (change.kind === "setRule") {
          const refused = checked(change.rule);
          if (refused) return refuse(refused);
          playlist.rule = change.rule;
        } else {
          const { rule } = playlist;
          outcome.undo = keep(() => {
            playlist.rule = rule;
            return playlist.id;
          });
          playlist.tracks = selectRows(rule, rows(), roots(), Date.now()).map((r) => r[0]);
          playlist.rule = null;
          outcome.added = playlist.tracks.length;
        }
        playlist.changedMs = Date.now();
        break;
      }
      case "rename":
        if (!playlist) return refuse({ code: "playlist_not_found" });
        if (named === null) return refuse({ code: "playlist_name_empty" });
        if (taken(playlists, named, playlist.id)) {
          return refuse({ code: "playlist_name_taken", name: named });
        }
        playlist.name = named;
        playlist.changedMs = Date.now();
        break;
      case "duplicate": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        const copy = { ...playlist, id: nextId++, name: free(`${playlist.name} (copie)`) };
        copy.tracks = [...playlist.tracks];
        playlists.push(copy);
        outcome.created = copy.id;
        break;
      }
      case "delete":
        if (!playlist) return refuse({ code: "playlist_not_found" });
        playlists = playlists.filter((p) => p !== playlist);
        outcome.undo = keep(() => {
          const filed = folders.some((f) => f.id === playlist.folder);
          playlists.push({
            ...playlist,
            name: free(playlist.name),
            folder: filed ? playlist.folder : null,
          });
          return playlist.id;
        });
        break;
      case "moveTo":
        if (!playlist || (change.folder !== null && !folders.some((f) => f.id === change.folder))) {
          return refuse({ code: "playlist_not_found" });
        }
        playlist.folder = change.folder;
        break;
      case "add": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        if (playlist.rule) return refuse({ code: "playlist_by_rule" });
        const done = append(playlist, change.tracks);
        if ("code" in done) return refuse(done);
        Object.assign(outcome, done);
        playlist.changedMs = Date.now();
        break;
      }
      case "remove": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        if (playlist.rule) return refuse({ code: "playlist_by_rule" });
        const gone = new Set(change.tracks);
        const before = playlist.tracks;
        playlist.tracks = before.filter((t) => !gone.has(t));
        playlist.changedMs = Date.now();
        // The fake puts the list back whole; Rust, each track after the one
        // it followed.
        if (playlist.tracks.length < before.length) {
          outcome.undo = keep(() => {
            playlist.tracks = before;
            return playlist.id;
          });
        }
        break;
      }
      case "reorder": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        if (playlist.rule) return refuse({ code: "playlist_by_rule" });
        const before = playlist.tracks;
        playlist.tracks = reordered(before, change.tracks, change.before);
        playlist.changedMs = Date.now();
        if (playlist.tracks.some((id, at) => id !== before[at])) {
          outcome.undo = keep(() => {
            playlist.tracks = before;
            return playlist.id;
          });
        }
        break;
      }
      case "createFolder":
        if (named === null) return refuse({ code: "playlist_name_empty" });
        if (taken(folders, named)) return refuse({ code: "playlist_name_taken", name: named });
        folders.push({ id: nextId, name: named });
        outcome.created = nextId++;
        break;
      case "renameFolder":
        if (!folder) return refuse({ code: "playlist_not_found" });
        if (named === null) return refuse({ code: "playlist_name_empty" });
        if (taken(folders, named, folder.id)) {
          return refuse({ code: "playlist_name_taken", name: named });
        }
        folder.name = named;
        break;
      case "deleteFolder": {
        if (!folder) return refuse({ code: "playlist_not_found" });
        folders = folders.filter((f) => f !== folder);
        const filed = playlists.filter((p) => p.folder === folder.id);
        for (const p of filed) p.folder = null;
        outcome.undo = keep(() => {
          folders.push(folder);
          for (const p of filed) p.folder = folder.id;
          return folder.id;
        });
        break;
      }
      case "undo": {
        const putBack = undos.get(change.undo);
        if (!putBack) return refuse({ code: "nothing_to_put_back" });
        // Not twice, as in Rust.
        undos.delete(change.undo);
        outcome.created = putBack();
        break;
      }
    }
    outcome.playlists = state();
    return outcome;
  }

  /**
   * What the open dialog gives, in turn: a M3U playlist (most tracks by
   * their path, one by its file name elsewhere, one by its tags, two not
   * found, a web address, a line not understood), then Ongaku's backup.
   */
  function imported(): Imported {
    imports += 1;
    const all = rows();
    // Ten tracks further down the list, or at its end when it is short.
    const start = Math.max(0, Math.min(200, all.length - 30));
    const sample = all.slice(start, start + 10);
    if (imports % 2 === 0) {
      const mark = (row: TrackRow): Mark => ({
        title: row[5],
        artist: row[6] ?? "",
        album: row[8] ?? "",
        favorite: false,
        rating: 0,
        count: 0,
        last: 0,
        skips: 0,
      });
      return {
        kind: "ongaku",
        ruleLists: [
          { name: "Années 80", rule: { yearFrom: 1980, yearTo: 1989, order: "library" } },
          {
            name: "Rock de mon dossier",
            rule: { genre: "rock", folders: [{ folder: "Rock" }], order: "library" },
          },
          // Ongaku's rule without a condition: refused.
          { name: "Tout", rule: { order: "library" } },
        ],
        playlists: [
          {
            name: "Voiture",
            tracks: [
              ...sample.slice(0, 5).map(mark),
              { ...mark(sample[0]), title: "Inconnu au bataillon" },
            ],
          },
          { name: "Course à pied", tracks: sample.slice(5).map(mark) },
        ],
      };
    }
    const entries: M3uEntry[] = sample.slice(0, 6).map((row, i) => ({
      line: 2 * i + 3,
      text: row[4],
      path: row[4],
      artist: row[6],
      title: row[5],
      seconds: row[14] === null ? null : Math.round(row[14] / 1000),
    }));
    // Found by their file name, then by their tags (compared as the
    // interface does): tracks of no other of that name, or of that title
    // and artist, and not already in the playlist.
    const fileOf = (row: TrackRow) => row[4].slice(row[4].lastIndexOf("\\") + 1).toLowerCase();
    const tagsOf = (row: TrackRow) => `${matchKey(row[5])}\u0000${matchKey(row[6] ?? row[7])}`;
    const taken = new Set(sample.slice(0, 6));
    const unique = (key: (row: TrackRow) => string) => {
      const counts = new Map<string, number>();
      for (const row of all) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
      const found = all.find((row) => !taken.has(row) && counts.get(key(row)) === 1) ?? sample[6];
      taken.add(found);
      return found;
    };
    const elsewhere = unique(fileOf)[4];
    const fileName = elsewhere.slice(elsewhere.lastIndexOf("\\") + 1);
    entries.push({
      line: 15,
      text: `..\\Ancien disque\\${fileName}`,
      path: `E:\\Ancien disque\\${fileName}`,
      artist: null,
      title: null,
      seconds: null,
    });
    const tagged = unique(tagsOf);
    entries.push({
      line: 17,
      text: "Morceau déplacé.mp3",
      path: String.raw`E:\Listes\Morceau déplacé.mp3`,
      artist: tagged[6],
      title: tagged[5],
      seconds: null,
    });
    for (const [line, title] of [
      [19, "Absent 1"],
      [21, "Absent 2"],
    ] as const) {
      entries.push({
        line,
        text: `..\\Perdus\\${title}.mp3`,
        path: `E:\\Perdus\\${title}.mp3`,
        artist: "Personne",
        title,
        seconds: null,
      });
    }
    return {
      kind: "m3u",
      name: "Soirée d'été",
      entries,
      leftOut: [
        { line: 23, text: "https://radio.example/flux", reason: "web" },
        { line: 24, text: String.raw`C:\mauvais|nom.mp3`, reason: "not_path" },
      ],
      moreLeftOut: 0,
      beyond: 0,
    };
  }

  /** These tracks, their files in the bin, leave the playlists (KAN-94); the answer puts them back. */
  function leave(ids: number[]): () => void {
    seed();
    const gone = new Set(ids);
    const before = new Map(playlists.map((p) => [p.id, p.tracks]));
    for (const p of playlists) p.tracks = p.tracks.filter((id) => !gone.has(id));
    return () => {
      for (const p of playlists) p.tracks = before.get(p.id) ?? p.tracks;
    };
  }

  /** Answers a playlist command, or NOT_MINE. */
  function handle(cmd: string, args?: InvokeArgs): unknown {
    switch (cmd) {
      case "playlists_get":
        seed();
        return state();
      case "playlists_edit":
        return edit((args as { edit: PlaylistEdit }).edit);
      case "playlist_export": {
        seed();
        const id = (args as { id: number }).id;
        // A playlist by rule: the tracks it holds now.
        const playlist = state().playlists.find((p) => p.id === id);
        if (!playlist) return refuse({ code: "playlist_not_found" });
        // The save dialog: saved.
        return { tracks: playlist.tracks.length };
      }
      case "playlist_import":
        return imported();
      case "playlist_rule_preview": {
        const rule = (args as { rule: Rule }).rule;
        const refused = checked(rule);
        return refused ? refuse(refused) : preview(rule, rows(), roots(), Date.now());
      }
      case "playlist_folder_get":
        return { ...listFolder };
      case "playlist_folder_pick": {
        // The dialog: chosen, then closed, in turn. Kanade finds there a
        // file of a playlist's name that it did not write.
        picks += 1;
        if (picks % 2 === 0) return null;
        seed();
        listFolder = {
          folder: MOCK_LIST_FOLDER,
          files: playlists.length - 1,
          conflicts: ["Voiture"],
          error: null,
          updatedMs: Date.now(),
        };
        return { ...listFolder };
      }
      case "playlist_folder_clear":
        listFolder = NO_FOLDER;
        return { ...listFolder };
      default:
        return NOT_MINE;
    }
  }

  return { handle, leave };
}
