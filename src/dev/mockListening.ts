// The fake listening history (KAN-50), for the browser preview and the
// component tests: some 400 days of listens, drawn without randomness from
// the fake tracks already played (KAN-48), the most played the most often,
// more at the weekend, with the time they played per hour. The fake player
// adds what it counts. `?listens=none`: nothing played yet.
import type { History } from "../lib/listening";
import type { TrackRow } from "../lib/tracks";

/** Answer of `handle` for a command that is not about the listens. */
export const NOT_MINE = Symbol("not a listening command");

const HOUR_MS = 3_600_000;
/** How far back the fake history goes: the year before is there to compare. */
export const HISTORY_DAYS = 400;

/** `?listens=none`: nothing played yet. */
export function noListens(search: string): boolean {
  return new URLSearchParams(search).get("listens") === "none";
}

/** Numbers from 0 to 1, always the same ones (a linear congruential generator). */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

export function createMockListening(
  /** The fake tracks, as listed. */
  rows: () => TrackRow[],
  now: number,
  { none = false }: { none?: boolean } = {},
) {
  const texts: string[] = [""];
  const places = new Map<string, number>([["", 0]]);
  const place = (text: string | null) => {
    if (!text) return 0;
    let known = places.get(text);
    if (known === undefined) {
      known = texts.length;
      texts.push(text);
      places.set(text, known);
    }
    return known;
  };
  const listens: History["listens"] = [];
  const hours = new Map<number, number>();

  function played(row: TrackRow, atMs: number) {
    listens.push([atMs, row[0], place(row[5]), place(row[6]), place(row[7]), place(row[8])]);
  }
  function listened(atMs: number, ms: number) {
    const hour = Math.floor(atMs / HOUR_MS);
    hours.set(hour, (hours.get(hour) ?? 0) + ms);
  }

  let made = false;
  /** Made when first asked: the tracks are made by then. */
  function make() {
    if (made || none) return;
    made = true;
    const candidates = rows()
      .filter((row) => row[2] === 0 && row[31] > 0)
      .sort((a, b) => b[31] - a[31] || a[0] - b[0]);
    if (candidates.length === 0) return;
    const next = sequence(candidates.length);
    const today = new Date(now);
    for (let back = HISTORY_DAYS - 1; back >= 0; back--) {
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
      const weekend = day.getDay() === 0 || day.getDay() === 6;
      // A day off now and then; more at the weekend.
      const count = next() < 0.1 ? 0 : Math.floor(next() * 20) + (weekend ? 16 : 6);
      for (let i = 0; i < count; i++) {
        // The most played the most often.
        const row = candidates[Math.floor(next() ** 2.5 * candidates.length)];
        const at = day.getTime() + 8 * HOUR_MS + Math.floor(next() * 15 * HOUR_MS);
        if (at > now) continue;
        played(row, at);
        listened(at, Math.round((row[14] ?? 200_000) * (0.6 + 0.4 * next())));
      }
    }
    listens.sort((a, b) => a[0] - b[0]);
  }

  function history(): History {
    make();
    return {
      texts: [...texts],
      listens: [...listens],
      hours: [...hours].filter(([, ms]) => ms > 0).sort((a, b) => a[0] - b[0]),
    };
  }

  return {
    /** The fake player's listener (mockAudio.ts). */
    listener: {
      played: (row: TrackRow, atMs: number) => {
        make();
        played(row, atMs);
      },
      listened: (atMs: number, ms: number) => {
        make();
        listened(atMs, ms);
      },
    },
    handle(cmd: string): unknown {
      return cmd === "listening_history" ? history() : NOT_MINE;
    },
  };
}
