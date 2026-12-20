// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { PHONE_EVENTS, PHONE_TEMPLATE, type Following, type PhoneState } from "../lib/phone";
import type { SendPreview, SendReport } from "../lib/send";
import type { TrackRow } from "../lib/tracks";
import {
  createMockSend,
  NOT_MINE,
  PHONE,
  PHONE_CARD,
  phoneScenario,
  type PhoneScenario,
} from "./mockSend";

function row(id: number, status = 0): TrackRow {
  const made = new Array<unknown>(31).fill(null) as unknown as TrackRow;
  made[0] = id;
  made[2] = status;
  made[4] = `D:\\Musique\\${String(id)}.flac`;
  made[5] = `Titre ${String(id)}`;
  made[16] = 1000;
  return made;
}

function setup(phone: PhoneScenario = "here") {
  // KAN-37: a `.lrc` beside track 7, as beside one track in seven.
  const rows = new Map([1, 7, 50, 97].map((id) => [id, row(id)]));
  rows.set(3, row(3, 2));
  return createMockSend(
    (id) => rows.get(id as number),
    () => [{ id: 7, name: "Soir", tracks: [1, 3] }],
    1,
    phone,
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
    const preview = fake.handle("send_preview", request([1, 7, 50, 97, 99], [7])) as SendPreview;
    expect(preview.items.map((i) => [i.id, i.state])).toEqual([
      [1, "copy"],
      [7, "copy"],
      [50, "there"],
      [97, "taken"],
      [3, "gone"],
    ]);
    expect(preview.playlists).toEqual(["Soir.m3u8"]);
    expect(preview.lyrics).toBe(1);
    const report = (await fake.handle("send_start", request([1, 7], [7]))) as SendReport;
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
    const running = fake.handle("send_start", request([1, 7, 97])) as Promise<SendReport>;
    expect(fake.handle("send_cancel", undefined)).toBeNull();
    const report = await running;
    expect([report.cancelled, report.copied]).toEqual([true, 0]);
    expect(report.left).toEqual([{ id: 97, failure: { code: "taken" } }]);
  });
});

describe("the fake phone (KAN-61)", () => {
  it("is chosen in the address", () => {
    expect(phoneScenario("")).toBe("here");
    expect(phoneScenario("?phone=none")).toBe("none");
    expect(phoneScenario("?phone=away&db=empty")).toBe("away");
    expect(phoneScenario("?phone=autre")).toBe("here");
  });

  it("sends to the phone Windows shows, which the files reach a few at a time", async () => {
    const fake = setup();
    const state = fake.handle("phone_get", undefined) as PhoneState;
    expect(state).toMatchObject({
      phones: [PHONE],
      to: { kind: "phone", name: PHONE, here: true, chosen: false },
      template: PHONE_TEMPLATE,
      playlists: true,
      following: { sent: 0, arrived: 0, freed: 0, lost: 0 },
    });
    expect(state.templates[0]).toBe(PHONE_TEMPLATE);
    await expect(fake.handle("phone_choose", { name: "Autre" })).rejects.toEqual({
      code: "unknown_phone",
    });
    await expect(fake.handle("phone_choose", undefined)).rejects.toEqual({
      code: "unknown_phone",
    });
    expect(fake.handle("phone_choose", { name: PHONE })).toMatchObject({
      to: { chosen: true },
    });
    const told: Following[] = [];
    await listen<Following>(PHONE_EVENTS.following, (event) => {
      told.push(event.payload);
    });
    const progress: unknown[] = [];
    await listen(PHONE_EVENTS.progress, (event) => {
      progress.push(event.payload);
    });
    const report = (await fake.handle("phone_send", {
      request: { ids: [1, 7, 50, 97], playlists: [7] },
    })) as SendReport;
    expect([report.copied, report.playlists]).toEqual([2, ["Soir.m3u8"]]);
    expect(progress.length).toBeGreaterThan(0);
    await vi.waitFor(() => {
      expect(told[told.length - 1]).toEqual({ sent: 2, arrived: 2, freed: 2, lost: 0 });
    });
    // Sent again: there already, nothing more to follow.
    const again = (await fake.handle("phone_send", { request: { ids: [1, 7] } })) as SendReport;
    expect([again.copied, again.there]).toEqual([0, 2]);
    // Without its playlists: a playlist asked for is not written.
    fake.handle("phone_set", { template: PHONE_TEMPLATE, playlists: false });
    const bare = (await fake.handle("phone_send", {
      request: { ids: [1], playlists: [7] },
    })) as SendReport;
    expect(bare.playlists).toEqual([]);
  });

  it("follows the files of each sending, those of the one before still on their way", async () => {
    const fake = setup();
    const told: Following[] = [];
    await listen<Following>(PHONE_EVENTS.following, (event) => {
      told.push(event.payload);
    });
    await fake.handle("phone_send", { request: { ids: [1] } });
    await fake.handle("phone_send", { request: { ids: [7] } });
    expect(told.slice(0, 2)).toEqual([
      { sent: 1, arrived: 0, freed: 0, lost: 0 },
      { sent: 2, arrived: 0, freed: 0, lost: 0 },
    ]);
    await vi.waitFor(() => {
      expect(told[told.length - 1]).toEqual({ sent: 2, arrived: 2, freed: 2, lost: 0 });
    });
  });

  it("sends to a folder chosen in its place, without following it, and keeps its settings", async () => {
    const fake = setup();
    expect(fake.handle("phone_pick_folder", undefined)).toMatchObject({
      to: { kind: "folder", folder: PHONE_CARD, here: true },
    });
    expect(
      fake.handle("phone_set", { template: "{artiste} - {titre}", playlists: false }),
    ).toMatchObject({ template: "{artiste} - {titre}", playlists: false });
    const told: Following[] = [];
    await listen<Following>(PHONE_EVENTS.following, (event) => {
      told.push(event.payload);
    });
    const report = (await fake.handle("phone_send", {
      request: { ids: [1], playlists: [7] },
    })) as SendReport;
    expect([report.copied, report.playlists]).toEqual([1, []]);
    expect(told).toEqual([]);
  });

  it("says when no phone is linked, or the one chosen is away", async () => {
    const none = setup("none");
    expect(none.handle("phone_get", undefined)).toMatchObject({ phones: [], to: null });
    await expect(none.handle("phone_send", { request: { ids: [1] } })).rejects.toEqual({
      code: "no_phone",
    });
    const away = setup("away");
    await expect(away.handle("phone_send", undefined)).rejects.toEqual({
      code: "phone_away",
      name: "Galaxy S21",
    });
    away.handle("phone_pick_folder", undefined);
    expect(away.handle("phone_get", undefined)).toMatchObject({ to: { kind: "folder" } });
  });
});
