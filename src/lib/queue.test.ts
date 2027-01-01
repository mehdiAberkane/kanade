// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  chooseRow,
  chosenRows,
  movedRows,
  moves,
  NONE_CHOSEN,
  stepped,
  takeOut,
  type QueueRow,
} from "./queue";
import { lastOf } from "./undo";

/** The rows at these places, each with a track of its own. */
const at = (...places: number[]): QueueRow[] =>
  places.map((position) => ({ position, id: 100 + position }));
const places = (rows: QueueRow[]) => rows.map((row) => row.position);

describe("the rows chosen in the queue (KAN-175)", () => {
  const rows = at(0, 1, 2, 3, 4, 5);

  it("are added and taken away one by one, or by range", () => {
    let chosen = chooseRow(NONE_CHOSEN, rows, rows[3], false);
    chosen = chooseRow(chosen, rows, rows[1], false);
    // In the queue's order, not the clicks'.
    expect(places(chosenRows(chosen, rows))).toEqual([1, 3]);
    chosen = chooseRow(chosen, rows, rows[3], false);
    expect(places(chosenRows(chosen, rows))).toEqual([1]);
    // From the last one clicked, either way, again and again.
    chosen = chooseRow(chosen, rows, rows[5], true);
    expect(places(chosenRows(chosen, rows))).toEqual([3, 4, 5]);
    chosen = chooseRow(chosen, rows, rows[2], true);
    expect(places(chosenRows(chosen, rows))).toEqual([2, 3]);
    // With nothing clicked before, or out of the part shown: that row.
    expect(places(chosenRows(chooseRow(NONE_CHOSEN, rows, rows[4], true), rows))).toEqual([4]);
    const below = at(10, 11);
    expect(places(chosenRows(chooseRow(chosen, below, below[1], true), below))).toEqual([11]);
  });

  it("leave out a row whose track is another one since", () => {
    const chosen = chooseRow(chooseRow(NONE_CHOSEN, rows, rows[1], false), rows, rows[2], false);
    const since = [rows[0], { position: 1, id: 103 }, rows[2]];
    expect(chosenRows(chosen, since)).toEqual([rows[2]]);
  });

  it("move together, one step or between two rows", () => {
    const some = at(1, 3);
    expect(movedRows(some, 0)).toEqual([
      { position: 0, id: 101 },
      { position: 1, id: 103 },
    ]);
    expect(places(movedRows(some, 6))).toEqual([4, 5]);
    expect(places(movedRows(some, 3))).toEqual([2, 3]);
    expect(moves(some, 3)).toBe(true);
    // Between themselves, or against them: nothing changes.
    expect([2, 3, 4].map((before) => moves(at(2, 3), before))).toEqual([false, false, false]);

    expect(stepped(some, -1, 6)).toBe(0);
    expect(stepped(some, 1, 6)).toBe(5);
    expect(places(movedRows(some, 5))).toEqual([3, 4]);
    expect(stepped(at(0, 2), -1, 6)).toBeNull();
    expect(stepped(at(2, 5), 1, 6)).toBeNull();
  });
});

describe("what is taken out of the queue (KAN-215)", () => {
  afterEach(clearMocks);

  /** The player with a queue of this length, which `audio_control` changes. */
  function player(queueLength: number, change: (action: string, length: number) => number) {
    let length = queueLength;
    mockIPC((cmd, args) => {
      if (cmd === "audio_control") {
        const { control } = args as { control: { action: string } };
        length = change(control.action, length);
      }
      return { queueLength: length };
    });
    return (to: number) => {
      length = to;
    };
  }

  const gesture = async (done: string) => {
    await vi.waitFor(() => {
      expect(lastOf("queue")?.done).toBe(done);
    });
    return lastOf("queue");
  };

  it("is taken out again, unless the queue is another one", async () => {
    const become = player(12, (action, length) =>
      action === "refill" ? 12 : action === "clear" ? 0 : length - 2,
    );
    takeOut({ action: "remove", rows: at(1, 3) }, 12);
    const rows = await gesture("2 morceaux retirés de la file d'attente.");
    expect(rows?.undone).toBe("2 morceaux remis dans la file d'attente.");
    takeOut({ action: "clear" }, 10);
    const all = await gesture("File d'attente vidée : 10 morceaux.");
    become(7);
    await expect(all?.redo?.()).rejects.toThrow("La file d'attente a changé depuis");
    become(10);
    await expect(all?.redo?.()).resolves.toBeUndefined();
  });

  it("is refused when its rows are no longer there", async () => {
    let gone = 1;
    player(3, (_, length) => length - gone);
    takeOut({ action: "remove", rows: at(1) }, 3, "So What");
    const row = await gesture("« So What » retiré de la file d'attente.");
    expect(row?.undone).toBe("« So What » remis dans la file d'attente.");
    gone = 0;
    await expect(row?.redo?.()).rejects.toThrow("rien n'en est retiré");
  });
});
