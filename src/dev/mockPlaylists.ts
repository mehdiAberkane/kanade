// The fake playlists of the browser preview and the component tests
// (KAN-31): edited as playlists.rs edits them (names unique without case,
// each track once, all or nothing), a few sample ones made of the sample
// tracks, and the files of the dialogs: an export saved, then imports of a
// M3U playlist and of Ongaku's backup, mostly found among the tracks.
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
import type { TrackRow } from "../lib/tracks";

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
}

/** `rows`: the tracks as the list has them. */
export function createMockPlaylists(
  rows: () => TrackRow[],
  { empty = false }: MockPlaylistOptions = {},
) {
  let folders: PlaylistFolder[] = [];
  let playlists: Playlist[] = [];
  let nextId = 1;
  let seeded = empty;
  let imports = 0;
  const now = Date.now();

  /** The sample: « Soirées » holding two playlists, two others outside. */
  function seed() {
    if (seeded) return;
    seeded = true;
    const ids = rows().map((r) => r[0]);
    const some = (from: number, n: number) => ids.slice(from, from + n);
    folders = [{ id: 1, name: "Soirées" }];
    playlists = [
      { id: 1, name: "Apéro jazz", folder: 1, tracks: some(0, 24), changedMs: now - 3_600_000 },
      { id: 2, name: "Dîner", folder: 1, tracks: some(30, 12), changedMs: now - 86_400_000 },
      { id: 3, name: "Voiture", folder: null, tracks: some(50, 60), changedMs: now - 600_000 },
      { id: 4, name: "Découvertes", folder: null, tracks: [], changedMs: now - 7_200_000 },
    ];
    nextId = 5;
  }

  const state = (): Playlists => structuredClone({ folders, playlists });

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

  function edit(change: PlaylistEdit): EditOutcome | Promise<never> {
    seed();
    const outcome: EditOutcome = { playlists: state(), created: null, added: 0, already: 0 };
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
        };
        const done = append(made, change.tracks);
        if ("code" in done) return refuse(done);
        playlists.push(made);
        Object.assign(outcome, done, { created: made.id });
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
        break;
      case "moveTo":
        if (!playlist || (change.folder !== null && !folders.some((f) => f.id === change.folder))) {
          return refuse({ code: "playlist_not_found" });
        }
        playlist.folder = change.folder;
        break;
      case "add": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        const done = append(playlist, change.tracks);
        if ("code" in done) return refuse(done);
        Object.assign(outcome, done);
        playlist.changedMs = Date.now();
        break;
      }
      case "remove": {
        if (!playlist) return refuse({ code: "playlist_not_found" });
        const gone = new Set(change.tracks);
        playlist.tracks = playlist.tracks.filter((t) => !gone.has(t));
        playlist.changedMs = Date.now();
        break;
      }
      case "reorder":
        if (!playlist) return refuse({ code: "playlist_not_found" });
        playlist.tracks = reordered(playlist.tracks, change.tracks, change.before);
        playlist.changedMs = Date.now();
        break;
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
      case "deleteFolder":
        if (!folder) return refuse({ code: "playlist_not_found" });
        folders = folders.filter((f) => f !== folder);
        for (const p of playlists) if (p.folder === folder.id) p.folder = null;
        break;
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
        const playlist = playlists.find((p) => p.id === id);
        if (!playlist) return refuse({ code: "playlist_not_found" });
        // The save dialog: saved.
        return { tracks: playlist.tracks.length };
      }
      case "playlist_import":
        return imported();
      default:
        return NOT_MINE;
    }
  }

  return { handle };
}
