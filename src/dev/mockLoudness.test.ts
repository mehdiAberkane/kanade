// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { LoudnessPreview, LoudnessReport, LoudnessRequest } from "../lib/loudness";
import type { TrackRow } from "../lib/tracks";
import { createMockLoudness, NOT_MINE } from "./mockLoudness";

function row(
  id: number,
  fields: { status?: number; format?: string; gains?: boolean; durationMs?: number | null } = {},
) {
  const made = new Array<unknown>(30).fill(null) as unknown as TrackRow;
  made[0] = id;
  made[2] = fields.status ?? 0;
  made[4] = `D:\\Musique\\${String(id)}.flac`;
  made[13] = fields.format ?? "FLAC";
  made[14] = fields.durationMs === undefined ? 1000 : fields.durationMs;
  if (fields.gains) {
    made[28] = -(300 + ((id * 37) % 900));
    made[29] = -500;
  }
  return made;
}

function setup() {
  const rows = new Map(
    [
      row(1),
      row(2),
      row(3, { format: "Opus" }),
      row(4, { status: 2 }),
      row(40),
      row(7, { gains: true }),
      row(8, { gains: true }),
      // Without a duration (unreadable once).
      row(5, { durationMs: null }),
    ].map((r) => [r[0], r]),
  );
  let changed = 0;
  const fake = createMockLoudness(
    (id) => rows.get(id as number),
    () => {
      changed += 1;
    },
    1,
  );
  return { fake, rows, changes: () => changed };
}

const request = (redo = false): { request: LoudnessRequest } => ({
  request: {
    groups: [
      { ids: [1, 2, 3, 4, 99, 1], album: true },
      { ids: [40], album: false },
      { ids: [7, 8], album: true },
      { ids: [5], album: false },
      // Already asked above: nothing left in it.
      { ids: [4], album: false },
    ],
    redo,
  },
});

// Its progress goes out as events.
beforeEach(() => {
  mockIPC(() => null, { shouldMockEvents: true });
});
afterEach(() => {
  clearMocks();
});

describe("the fake analysis of the loudness", () => {
  it("previews, writes the gains, and finds them the next time", async () => {
    const { fake, rows, changes } = setup();
    const preview = fake.handle("loudness_preview", request()) as LoudnessPreview;
    expect([preview.albums, preview.singles, preview.files, preview.done]).toEqual([1, 2, 4, 2]);
    expect(preview.durationMs).toBe(3000);
    expect(preview.left.map((l) => [l.id, l.kind])).toEqual([
      [3, "unsupported"],
      [4, "gone"],
      [99, "gone"],
    ]);
    const report = (await fake.handle("loudness_start", request())) as LoudnessReport;
    // The read-only one (40) is left; the album's two and the single one written.
    expect([report.written, report.unchanged, report.done, report.cancelled]).toEqual([
      3,
      0,
      2,
      false,
    ]);
    expect(rows.get(5)?.[28]).toBe(-485);
    expect(rows.get(5)?.[29]).toBeNull();
    expect(report.left.slice(-1)[0]).toMatchObject({ id: 40, kind: "refused" });
    expect(rows.get(1)?.[28]).toBe(-337);
    expect(rows.get(1)?.[29]).toBe(rows.get(2)?.[29]);
    expect(changes()).toBe(1);
    // Measured again: the same gains for the album written, left as they
    // are; the other album gets the gain measured for it.
    const again = (await fake.handle("loudness_start", request(true))) as LoudnessReport;
    expect([again.written, again.unchanged, again.done]).toEqual([2, 3, 0]);
    expect(rows.get(7)?.[29]).toBe(-577);
    expect(fake.handle("tracks_list", undefined)).toBe(NOT_MINE);
  });

  it("stops when asked, one at a time", async () => {
    const { fake, rows } = setup();
    const running = fake.handle("loudness_start", request()) as Promise<LoudnessReport>;
    await expect(fake.handle("loudness_start", request())).rejects.toEqual({
      code: "loudness_busy",
    });
    expect(fake.handle("loudness_cancel", undefined)).toBeNull();
    const report = await running;
    expect([report.cancelled, report.written]).toEqual([true, 0]);
    expect(rows.get(1)?.[28]).toBeNull();
    // Without a request: nothing to do.
    expect(fake.handle("loudness_preview", undefined)).toMatchObject({ files: 0 });
  });
});
