// The fake duplicates of the browser preview and the component tests
// (KAN-9). The fake tracks hold a few copies, named like the file before
// them: « … (1).flac » the same file, « … (copie).flac » the same sound
// retagged (src/dev/mockTracks.ts). The bin is a mark: a track sent there
// is missing, and comes back with the undo.
import type { InvokeArgs } from "@tauri-apps/api/core";
import type { Found, LetGo, TrashReport } from "../lib/duplicates";
import type { LibraryError } from "../lib/libraries";
import type { TrackRow } from "../lib/tracks";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a duplicates command");

function refuse(error: LibraryError): Promise<never> {
  // The Rust side rejects with the error itself, not an Error.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error);
}

const COPY = / \((1|copie)\)(\.\w+)$/;

export function createMockDuplicates(
  rows: () => TrackRow[],
  rowById: (id: unknown) => TrackRow | undefined,
  /** The marks of the track kept, as tracks_mark sets them. */
  mark: (id: number, favorite: boolean, rating: number) => void,
  changed: () => void,
) {
  let last: { doneMs: number; rows: TrackRow[] } | null = null;

  function find(): Found {
    const present = rows().filter((r) => r[2] === 0);
    const byPath = new Map(present.map((r) => [r[4], r]));
    const groups: Found["groups"] = [];
    for (const copy of present) {
      const match = COPY.exec(copy[4]);
      const original = match && byPath.get(copy[4].replace(COPY, "$2"));
      if (!match || !original) continue;
      groups.push({
        kind: match[1] === "1" ? "identical" : "sound",
        ids: [original[0], copy[0]],
      });
    }
    return { groups, unprinted: 0 };
  }

  function trash(groups: LetGo[]): TrashReport {
    const report: TrashReport = { trashed: 0, freed: 0, refused: [] };
    const sent: TrackRow[] = [];
    // The rows as listed: with the marks the user gave since.
    const listed = new Map(rows().map((r) => [r[0], r]));
    for (const group of groups) {
      const kept = rowById(group.keep);
      for (const id of group.trash) {
        if (id === group.keep) continue;
        const row = rowById(id);
        if (!kept || kept[2] !== 0) {
          report.refused.push({ id, refusal: { code: "kept_gone" } });
        } else if (!row || row[2] !== 0) {
          report.refused.push({ id, refusal: { code: "gone" } });
        } else {
          // Its marks go to the track kept, then it is missing.
          const [k, r] = [listed.get(kept[0]) ?? kept, listed.get(id) ?? row];
          mark(kept[0], k[21] || r[21], k[22] || r[22]);
          row[2] = 2;
          row[3] = Date.now();
          sent.push(row);
          report.trashed += 1;
          report.freed += row[16];
        }
      }
    }
    if (sent.length > 0) last = { doneMs: Date.now(), rows: sent };
    changed();
    return report;
  }

  function handle(cmd: string, args: InvokeArgs | undefined): unknown {
    switch (cmd) {
      case "duplicates_find":
        return find();
      case "duplicates_trash":
        return trash((args as { groups?: LetGo[] } | undefined)?.groups ?? []);
      case "duplicates_last":
        return last && { doneMs: last.doneMs, files: last.rows.length };
      case "duplicates_undo": {
        if (!last) return refuse({ code: "no_trash_change" });
        for (const row of last.rows) {
          row[2] = 0;
          row[3] = null;
        }
        const restored = last.rows.length;
        last = null;
        changed();
        return { restored, missing: 0 };
      }
      default:
        return NOT_MINE;
    }
  }

  return { handle };
}
