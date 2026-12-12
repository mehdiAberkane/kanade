// The fake analysis of the loudness of the browser preview and the
// component tests (KAN-35): each album measured in a step, its gains written
// into the fake rows. The gain of a track comes from its id: measured again,
// it is the same. An Opus is left, a track gone too, and one file in 40 is
// read-only.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { LibraryError } from "../lib/libraries";
import {
  LOUDNESS_EVENTS,
  type LoudnessPreview,
  type LoudnessReport,
  type LoudnessRequest,
} from "../lib/loudness";
import { PLAYED_FORMATS } from "../lib/search";
import type { TrackRow } from "../lib/tracks";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a loudness command");

/** The formats whose sound Kanade decodes (audio::reads). */
const DECODED = new Set(PLAYED_FORMATS);

function refuse(error: LibraryError): Promise<never> {
  // The Rust side rejects with the error itself, not an Error.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const nameOf = (row: TrackRow) => row[4].slice(row[4].lastIndexOf("\\") + 1);

/** A track's gain, from its id: -3.00 to -11.99 dB. */
const gainOf = (row: TrackRow) => -(300 + ((row[0] * 37) % 900));

type Left = LoudnessReport["left"][number];

export function createMockLoudness(
  rowById: (id: unknown) => TrackRow | undefined,
  /** The list changed: read it again. */
  changed: () => void,
  stepMs: number,
) {
  let running = false;
  /** Asked to stop: an object, set from another command while it runs. */
  const stop = { asked: false };
  /** Read anew each time: TypeScript would keep the value it last saw. */
  const stopAsked = () => stop.asked;

  function plan(request: LoudnessRequest) {
    const seen = new Set<number>();
    const groups: { album: boolean; rows: TrackRow[] }[] = [];
    const left: Left[] = [];
    let done = 0;
    for (const group of request.groups) {
      const rows: TrackRow[] = [];
      for (const id of group.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const row = rowById(id);
        if (!row || row[2] !== 0) {
          left.push({ id, name: row ? nameOf(row) : "", kind: "gone" });
        } else if (!DECODED.has(row[13])) {
          left.push({ id, name: nameOf(row), kind: "unsupported" });
        } else {
          rows.push(row);
        }
      }
      if (rows.length === 0) continue;
      const analysed = rows.every((r) => r[28] !== null && (!group.album || r[29] !== null));
      if (analysed && !request.redo) {
        done += rows.length;
        continue;
      }
      groups.push({ album: group.album, rows });
    }
    return { groups, left, done };
  }

  function preview(request: LoudnessRequest): LoudnessPreview {
    const { groups, left, done } = plan(request);
    const rows = groups.flatMap((g) => g.rows);
    return {
      albums: groups.filter((g) => g.album).length,
      singles: groups.filter((g) => !g.album).reduce((n, g) => n + g.rows.length, 0),
      files: rows.length,
      durationMs: rows.reduce((n, r) => n + (r[14] ?? 0), 0),
      done,
      left,
      moreLeft: 0,
    };
  }

  async function start(request: LoudnessRequest): Promise<LoudnessReport> {
    if (running) return refuse({ code: "loudness_busy" });
    running = true;
    stop.asked = false;
    const { groups, left, done } = plan(request);
    const total = groups.reduce((n, g) => n + g.rows.length, 0);
    const report: LoudnessReport = {
      written: 0,
      unchanged: 0,
      done,
      left,
      moreLeft: 0,
      cancelled: false,
    };
    let measured = 0;
    await emit(LOUDNESS_EVENTS.progress, { done: 0, total });
    for (const group of groups) {
      await wait(stepMs);
      if (stopAsked()) {
        report.cancelled = true;
        break;
      }
      measured += group.rows.length;
      await emit(LOUDNESS_EVENTS.progress, { done: measured, total });
      const gains = group.rows.map(gainOf);
      const albumGain = group.album
        ? Math.round(gains.reduce((n, g) => n + g, 0) / gains.length)
        : null;
      group.rows.forEach((row, i) => {
        if (row[0] % 40 === 0) {
          left.push({
            id: row[0],
            name: nameOf(row),
            kind: "refused",
            refusal: { kind: "read_only" },
          });
          return;
        }
        if (row[28] === gains[i] && (albumGain === null || row[29] === albumGain)) {
          report.unchanged += 1;
          return;
        }
        row[28] = gains[i];
        if (albumGain !== null) row[29] = albumGain;
        report.written += 1;
      });
    }
    running = false;
    if (report.written > 0) changed();
    return report;
  }

  return {
    handle(cmd: string, args: InvokeArgs | undefined): unknown {
      const request = (args as { request?: LoudnessRequest } | undefined)?.request ?? {
        groups: [],
        redo: false,
      };
      switch (cmd) {
        case "loudness_preview":
          return preview(request);
        case "loudness_start":
          return start(request);
        case "loudness_cancel":
          stop.asked = true;
          return null;
        default:
          return NOT_MINE;
      }
    },
  };
}
