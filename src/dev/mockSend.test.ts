// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { SendPreview, SendReport } from "../lib/send";
import type { TrackRow } from "../lib/tracks";
import { createMockSend, NOT_MINE } from "./mockSend";

function row(id: number, status = 0): TrackRow {
  const made = new Array<unknown>(31).fill(null) as unknown as TrackRow;
  made[0] = id;
  made[2] = status;
  made[4] = `D:\\Musique\\${String(id)}.flac`;
  made[5] = `Titre ${String(id)}`;
  made[16] = 1000;
  // KAN-37: a `.lrc` beside track 2.
  made[30] = id === 2 ? 2 : 0;
  return made;
}

function setup() {
  const rows = new Map([1, 2, 50, 97].map((id) => [id, row(id)]));
  rows.set(3, row(3, 2));
  return createMockSend(
    (id) => rows.get(id as number),
    () => [{ id: 7, name: "Soir", tracks: [1, 3] }],
    1,
  );
}

const request = (ids: number[], playlists: number[] = []) => ({
  request: { ids, playlists, template: "{titre}" },
});

// Its progress goes out as events.
beforeEach(() => {
  mockIPC(() => null, { shouldMockEvents: true });
});
afterEach(() => {
  clearMocks();
});

describe("the fake sending", () => {
  it("wants a folder first, then previews and sends", async () => {
    const fake = setup();
    await expect(fake.handle("send_preview", request([1]))).rejects.toEqual({
      code: "no_send_folder",
    });
    await expect(fake.handle("send_start", request([1]))).rejects.toEqual({
      code: "no_send_folder",
    });
    expect(fake.handle("send_folder", undefined)).toMatchObject({ folder: "E:\\" });
    const preview = fake.handle("send_preview", request([1, 2, 50, 97, 99], [7])) as SendPreview;
    expect(preview.items.map((i) => [i.id, i.state])).toEqual([
      [1, "copy"],
      [2, "copy"],
      [50, "there"],
      [97, "taken"],
      [3, "gone"],
    ]);
    expect(preview.playlists).toEqual(["Soir.m3u8"]);
    expect(preview.lyrics).toBe(1);
    const report = (await fake.handle("send_start", request([1, 2], [7]))) as SendReport;
    expect([report.copied, report.lyrics, report.playlists, report.left]).toEqual([
      2,
      1,
      ["Soir.m3u8"],
      [{ id: 3, failure: { code: "gone" } }],
    ]);
    expect(fake.handle("send_state", undefined)).toMatchObject({ template: "{titre}" });
    expect(fake.handle("tracks_list", undefined)).toBe(NOT_MINE);
  });

  it("stops when asked, and leaves a name taken", async () => {
    const fake = setup();
    fake.handle("send_folder", undefined);
    const running = fake.handle("send_start", request([1, 2, 97])) as Promise<SendReport>;
    expect(fake.handle("send_cancel", undefined)).toBeNull();
    const report = await running;
    expect([report.cancelled, report.copied]).toEqual([true, 0]);
    expect(report.left).toEqual([{ id: 97, failure: { code: "taken" } }]);
  });
});
