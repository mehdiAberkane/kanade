// The fake duplicates of the browser preview and the component tests
// (KAN-9). The fake tracks hold a few copies, named like the file before
// them: « … (1).flac » the same file, « … (copie).flac » the same sound
// retagged (src/dev/mockTracks.ts). The bin is a mark: a track sent there
// is missing and out of the lists, and comes back as it was with the undo.
// The unreadable files of the Santé page go to the same bin (KAN-102), and
// the tracks picked in a list (KAN-94).
import type { InvokeArgs } from "@tauri-apps/api/core";
import type { Found, LetGo, TrashReport } from "../lib/duplicates";
import type { LibraryError } from "../lib/libraries";
import type { TrackRow } from "../lib/tracks";
import { mockUnreadable } from "./mockHealth";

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
  /** These tracks leave the playlists; what it answers puts them back. */
  leave: (ids: number[]) => () => void = () => () => undefined,
) {
  /** Each track sent, and its status and date before. */
  type Sent = [row: TrackRow, status: number, sinceMs: number | null];
  let last: { doneMs: number; sent: Sent[]; rejoin: () => void } | null = null;
  /** The tracks in the bin: the lists do not show them. */
  const binned = new Set<number>();

  /** The file of `row` to the bin: the track is missing. */
  function bin(row: TrackRow, sent: Sent[], report: TrashReport) {
    sent.push([row, row[2], row[3]]);
    row[2] = 2;
    row[3] = Date.now();
    binned.add(row[0]);
    report.trashed += 1;
    report.freed += row[16];
  }

  function done(sent: Sent[], report: TrashReport, rejoin: () => void): TrashReport {
    if (sent.length > 0) last = { doneMs: Date.now(), sent, rejoin };
    changed();
    return report;
  }

  /** The files of the tracks of `ids` that are as `wanted`. */
  function trashAll(ids: number[], wanted: (row: TrackRow) => boolean): TrashReport {
    const report: TrashReport = { trashed: 0, freed: 0, refused: [] };
    const sent: Sent[] = [];
    for (const id of ids) {
      const row = rowById(id);
      if (row && wanted(row)) bin(row, sent, report);
      else report.refused.push({ id, refusal: { code: "gone" } });
    }
    return done(sent, report, leave(sent.map(([row]) => row[0])));
  }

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
    const sent: Sent[] = [];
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
          bin(row, sent, report);
        }
      }
    }
    return done(sent, report, () => undefined);
  }

  function handle(cmd: string, args: InvokeArgs | undefined): unknown {
    switch (cmd) {
      case "duplicates_find":
        return find();
      case "duplicates_trash":
        return trash((args as { groups?: LetGo[] } | undefined)?.groups ?? []);
      case "duplicates_last":
        return last && { doneMs: last.doneMs, files: last.sent.length };
      case "unreadable_trash":
        return trashAll(
          (args as { ids: number[] }).ids,
          (row) => row[2] === 1 && mockUnreadable(row)[2],
        );
      case "tracks_trash":
        return trashAll((args as { ids: number[] }).ids, (row) => row[2] !== 2);
      case "duplicates_undo": {
        if (!last) return refuse({ code: "no_trash_change" });
        for (const [row, status, sinceMs] of last.sent) {
          row[2] = status;
          row[3] = sinceMs;
          binned.delete(row[0]);
        }
        last.rejoin();
        const restored = last.sent.length;
        last = null;
        changed();
        return { restored, missing: 0 };
      }
      default:
        return NOT_MINE;
    }
  }

  return { handle, binned };
}
