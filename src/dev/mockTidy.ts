// The fake tidying of the browser preview and the component tests (KAN-29):
// the template read and filled as the Rust side does it, in short
// (naming.rs: no brackets inside brackets here), the fake rows' paths
// changed in place, the progress sent as the Rust side sends it, and a
// journal to put them back. A « cover.jpg » follows each folder of several
// tracks that moves whole.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { LibraryError } from "../lib/libraries";
import {
  TIDY_PROGRESS,
  type Left,
  type PreviewMove,
  type TemplateProblem,
  type TidyChange,
  type TidyPreview,
  type TidyReport,
  type TidyState,
} from "../lib/tidy";
import type { TrackRow } from "../lib/tracks";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a tidy command");

export const TEMPLATES = [
  String.raw`{artiste de l'album}\[{année} - ]{album}\[{piste} - ]{titre}`,
  String.raw`{artiste de l'album}\{album}\[{piste} - ]{titre}`,
  String.raw`{artiste de l'album} - {album}\[{piste} - ]{titre}`,
];

const VARIOUS = new Set(["various artists", "va", "compilation", "artistes divers"]);

type Fill = (row: TrackRow, severalDiscs: boolean) => string;
const pad = (n: number) => String(n).padStart(2, "0");
const FIELDS: Record<string, Fill> = {
  "artiste de l'album": (row) => {
    const artist = row[7] ?? row[6];
    if (artist === null) return "Artiste inconnu";
    return VARIOUS.has(artist.toLowerCase()) ? "Artistes divers" : artist;
  },
  artiste: (row) => row[6] ?? "Artiste inconnu",
  album: (row) => row[8] ?? "Album inconnu",
  année: (row) => (row[11] === null ? "" : String(row[11])),
  disque: (row) => (row[10] === null ? "" : String(row[10])),
  piste: (row, several) => {
    if (row[9] === null) return "";
    return several && row[10] !== null ? `${row[10]}-${pad(row[9])}` : pad(row[9]);
  },
  titre: (row) => row[5],
  genre: (row) => row[12] ?? "",
  format: (row) => row[13],
  "nom du fichier": (row) => row[4].slice(row[4].lastIndexOf("\\") + 1, row[4].lastIndexOf(".")),
};

/** Why the template cannot be used, as naming.rs says it. */
function problemOf(template: string): TemplateProblem | null {
  for (const [, name] of template.matchAll(/\{([^}]*)\}/g)) {
    if (!(name in FIELDS)) return { problem: "unknown_field", name };
  }
  let depth = 0;
  for (const c of template.replace(/\{[^}]*\}/g, "")) {
    if (c === "{" || c === "}") return { problem: "unbalanced" };
    depth += c === "[" ? 1 : c === "]" ? -1 : 0;
    if (depth < 0 || depth > 1) return { problem: "unbalanced" };
  }
  if (depth !== 0) return { problem: "unbalanced" };
  const file = template.slice(template.lastIndexOf("\\") + 1);
  if (file === "") return { problem: "no_file_name" };
  return ["{titre}", "{piste}", "{nom du fichier}"].some((field) => file.includes(field))
    ? null
    : { problem: "no_title" };
}

/** A name Windows takes. */
function clean(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim()
    .replace(/[. ]+$/, "");
  return cleaned === "" ? "_" : cleaned;
}

/** `text` filled; null when one of its fields is empty. */
function fill(text: string, row: TrackRow, several: boolean): string | null {
  const values = [...text.matchAll(/\{([^}]*)\}/g)].map(([, name]) => FIELDS[name](row, several));
  if (values.some((value) => value === "")) return null;
  let at = 0;
  return text.replace(/\{[^}]*\}/g, () => values[at++]);
}

/** Where `template` puts `row` under its library's folder. */
export function relativePath(template: string, row: TrackRow, several: boolean): string {
  const extension = row[4].slice(row[4].lastIndexOf(".")).toLowerCase();
  const names = template.split("\\").map((name) => {
    const withOptional = name.replace(/\[([^\]]*)\]/g, (_, inner: string) => {
      return fill(inner, row, several) ?? "";
    });
    return clean(fill(withOptional, row, several) ?? "");
  });
  names[names.length - 1] += extension;
  return names.join("\\");
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("\\"));
const key = (path: string) => path.toLowerCase();
const nameOf = (path: string) => path.slice(path.lastIndexOf("\\") + 1);

interface Library {
  name: string;
  root: string;
}

/** A move planned, with the row it moves (none for a cover). */
type Planned = PreviewMove & { row: TrackRow | null; root: string; libraryId: number };

interface Change {
  id: number;
  doneMs: number;
  moves: { row: TrackRow | null; from: string; to: string }[];
  undone: boolean;
}

/** How many steps a tidying takes, whatever its size. */
const STEPS = 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function refuse(error: LibraryError): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return Promise.reject(error);
}

function setPath(row: TrackRow, path: string) {
  (row as unknown as unknown[])[4] = path;
}

export function createMockTidy(
  rowById: (id: unknown) => TrackRow | undefined,
  libraryOf: (id: number) => Library | undefined,
  rowsOf: (id: number) => TrackRow[],
  stepMs: number,
) {
  const journal: Change[] = [];
  let template = TEMPLATES[0];
  /** A tidying was asked: its template checks the names (KAN-47). */
  let chosen = false;
  const job = { running: false, cancel: false };
  const stopped = () => job.cancel;
  let nextChange = 1;

  function plan(ids: unknown[], text: string): { moves: Planned[]; unchanged: number } {
    const moves: Planned[] = [];
    let unchanged = 0;
    for (const row of [...new Set(ids)].map(rowById)) {
      const library = row && libraryOf(row[1]);
      if (!row || !library) continue;
      const albumOf = (r: TrackRow) => `${r[7] ?? r[6]}|${r[8]}|${r[11]}`;
      const several = rowsOf(row[1]).some((r) => albumOf(r) === albumOf(row) && (r[10] ?? 0) > 1);
      const from = row[4].slice(library.root.length + 1);
      const to = relativePath(text, row, several);
      if (to === from) {
        unchanged += 1;
        continue;
      }
      const left: Left | null =
        row[2] === 2 ? { reason: "gone" } : row[2] === 1 ? { reason: "damaged" } : null;
      moves.push({
        id: row[0],
        library: library.name,
        from,
        to,
        left,
        row,
        root: library.root,
        libraryId: row[1],
      });
    }
    const targets = new Map<string, number>();
    for (const m of moves) targets.set(key(m.to), (targets.get(key(m.to)) ?? 0) + 1);
    for (const m of moves) {
      if (m.left === null && targets.get(key(m.to)) !== 1) m.left = { reason: "collision" };
    }
    // A folder of several tracks that all go to one folder: its cover follows.
    const byFolder = new Map<string, Planned[]>();
    for (const m of moves) {
      const folder = `${m.root}\\${folderOf(m.from)}`;
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), m]);
    }
    for (const [folder, inside] of byFolder) {
      const to = new Set(inside.map((m) => folderOf(m.to)));
      const whole = inside.every((m) => m.left === null);
      const all = rowsOf(inside[0].libraryId).filter((r) => folderOf(r[4]) === folder);
      if (inside.length < 2 || to.size > 1 || !whole || all.length !== inside.length) continue;
      const { library, root, libraryId } = inside[0];
      const from = `${folderOf(inside[0].from)}\\cover.jpg`;
      moves.push({
        id: null,
        library,
        from,
        to: `${[...to][0]}\\cover.jpg`,
        left: null,
        row: null,
        root,
        libraryId,
      });
    }
    return { moves, unchanged };
  }

  const preview = (planned: { moves: Planned[]; unchanged: number }): TidyPreview => ({
    moves: planned.moves.map(({ id, library, from, to, left }) => ({
      id,
      library,
      from,
      to,
      left,
    })),
    unchanged: planned.unchanged,
  });

  /** Moves `files` a few steps at a time, until asked to stop. */
  async function run<T>(
    files: T[],
    each: (file: T, report: TidyReport) => void,
  ): Promise<TidyReport> {
    const report: TidyReport = {
      moved: 0,
      neighbours: 0,
      unchanged: 0,
      left: [],
      moreLeft: 0,
      foldersRemoved: 0,
      cancelled: false,
    };
    const total = files.length;
    const step = Math.max(1, Math.ceil(total / STEPS));
    await emit(TIDY_PROGRESS, { done: 0, total });
    for (let done = 0; done < total; done += step) {
      await wait(stepMs / 4);
      if (stopped()) {
        report.cancelled = true;
        break;
      }
      for (const file of files.slice(done, done + step)) each(file, report);
      await emit(TIDY_PROGRESS, { done: Math.min(total, done + step), total });
    }
    return report;
  }

  async function busy<T>(work: () => Promise<T>): Promise<T> {
    if (job.running) return refuse({ code: "tidy_busy" });
    job.running = true;
    job.cancel = false;
    try {
      return await work();
    } finally {
      job.running = false;
    }
  }

  const lastChange = () => journal.filter((c) => !c.undone && c.moves.length > 0).pop();

  async function apply(ids: unknown[], text: string): Promise<TidyReport> {
    const problem = problemOf(text);
    if (problem) return refuse({ code: "invalid_template", problem });
    return busy(async () => {
      const planned = plan(ids, text);
      template = text;
      chosen = true;
      const change: Change = { id: nextChange++, doneMs: Date.now(), moves: [], undone: false };
      const folders = new Set<string>();
      const report = await run(planned.moves, (m, report) => {
        if (m.left !== null) {
          report.left.push({ ...m.left, id: m.id, name: nameOf(m.from) });
          return;
        }
        const from = `${m.root}\\${m.from}`;
        const to = `${m.root}\\${m.to}`;
        if (m.row) {
          setPath(m.row, to);
          report.moved += 1;
        } else {
          report.neighbours += 1;
        }
        folders.add(folderOf(from));
        change.moves.push({ row: m.row, from, to });
      });
      report.unchanged = planned.unchanged;
      report.foldersRemoved = folders.size;
      journal.push(change);
      return report;
    });
  }

  function undo(): Promise<TidyReport> {
    return busy(async () => {
      const change = lastChange();
      if (!change) return refuse({ code: "nothing_to_tidy_back" });
      const report = await run([...change.moves].reverse(), (m, report) => {
        if (m.row) {
          setPath(m.row, m.from);
          report.moved += 1;
        } else {
          report.neighbours += 1;
        }
      });
      if (!report.cancelled) change.undone = true;
      return report;
    });
  }

  /**
   * The present tracks of `rows` not where the last tidying's template puts
   * them, with the path it gives (KAN-47); none before a tidying.
   */
  function misnamed(rows: TrackRow[]): [number, string][] {
    if (!chosen) return [];
    const albumOf = (r: TrackRow) => `${String(r[1])}|${r[7] ?? r[6]}|${r[8]}|${r[11]}`;
    const several = new Set(rows.filter((r) => (r[10] ?? 0) > 1).map(albumOf));
    const found: [number, string][] = [];
    for (const row of rows) {
      const library = libraryOf(row[1]);
      if (!library || row[2] !== 0) continue;
      const to = relativePath(template, row, several.has(albumOf(row)));
      if (to !== row[4].slice(library.root.length + 1)) found.push([row[0], to]);
    }
    return found;
  }

  return {
    /** The template of the last tidying; null before one (KAN-47). */
    chosenTemplate: () => (chosen ? template : null),
    misnamed,
    /** Answers a tidy command, or NOT_MINE. */
    handle(cmd: string, args?: InvokeArgs): unknown {
      const given = (args ?? {}) as { ids?: unknown[]; template?: string };
      switch (cmd) {
        case "tidy_state": {
          const change = lastChange();
          const last: TidyChange | null = change
            ? { id: change.id, doneMs: change.doneMs, files: change.moves.length }
            : null;
          return { template, templates: TEMPLATES, last } satisfies TidyState;
        }
        case "tidy_preview": {
          const text = given.template ?? "";
          const problem = problemOf(text);
          if (problem) return refuse({ code: "invalid_template", problem });
          return preview(plan(given.ids ?? [], text));
        }
        case "tidy_apply":
          return apply(given.ids ?? [], given.template ?? "");
        case "tidy_undo":
          return undo();
        case "tidy_cancel":
          job.cancel = true;
          return null;
        default:
          return NOT_MINE;
      }
    },
  };
}
