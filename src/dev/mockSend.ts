// The fake sending to a folder of the browser preview and the component
// tests (KAN-34): the folder is a USB key « E:\ » with 8 Go free, the names
// come from the same templates as the fake tidying, and the copy plays its
// progress. A track sent is there the next time; now and then one is
// there already, or its name taken by another file.
//
// The phone (KAN-61): « Pixel 8 », linked by default; its files reach it a
// few at a time, each freed on the PC once there.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { LibraryError } from "../lib/libraries";
import {
  PHONE_EVENTS,
  PHONE_TEMPLATE,
  placeName,
  type Following,
  type PhoneState,
  type Place,
} from "../lib/phone";
import {
  SEND_EVENTS,
  type ItemState,
  type SendPreview,
  type SendReport,
  type SendRequest,
  type SendState,
  type SendTarget,
} from "../lib/send";
import type { TrackRow } from "../lib/tracks";
import { relativePath, TEMPLATES } from "./mockTidy";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a send command");

/**
 * The fake phone, chosen in the address: ?phone=none (none linked to
 * Windows), ?phone=away (the one chosen is unlinked). « Pixel 8 » linked
 * otherwise.
 */
export type PhoneScenario = "here" | "none" | "away";

export function phoneScenario(search: string): PhoneScenario {
  const value = new URLSearchParams(search).get("phone");
  return value === "none" || value === "away" ? value : "here";
}

/** The phone Windows shows. */
export const PHONE = "Pixel 8";
/** The folder « Choisir un autre dossier… » gives. */
export const PHONE_CARD = "F:\\Musique";
/** How many files reach the phone at each step. */
const ARRIVING = 3;

const KEY: SendTarget = { folder: "E:\\", free: 8 * 1024 ** 3 };

function refuse(error: LibraryError): Promise<never> {
  // The Rust side rejects with the error itself, not an Error.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A `.lrc` beside one track in seven (KAN-37), from its id: the list does
 * not say which tracks have one (KAN-130), yet a sending takes it along.
 */
const hasLrc = (id: number) => id % 7 === 0;

export function createMockSend(
  rowById: (id: unknown) => TrackRow | undefined,
  /** Each playlist's name and tracks. */
  playlists: () => { id: number; name: string; tracks: number[] }[],
  stepMs: number,
  phoneScenario: PhoneScenario = "here",
) {
  let folder: SendTarget | null = null;
  let template = TEMPLATES[0];
  const sent = new Set<number>();
  const phones = phoneScenario === "none" ? [] : [PHONE];
  const phone: {
    chosen: Place | null;
    template: string;
    playlists: boolean;
    following: Following;
    sent: Set<number>;
  } = {
    chosen:
      phoneScenario === "away"
        ? { kind: "phone", name: "Galaxy S21", here: false, chosen: true }
        : null,
    template: PHONE_TEMPLATE,
    playlists: true,
    following: { sent: 0, arrived: 0, freed: 0, lost: 0 },
    sent: new Set(),
  };
  /** Asked to stop: an object, set from another command while the copy runs. */
  const stop = { asked: false };
  /** Read anew each time: TypeScript would keep the value it last saw. */
  const stopAsked = () => stop.asked;

  function phoneState(): PhoneState {
    const to: Place | null =
      phone.chosen ??
      (phones.length > 0 ? { kind: "phone", name: phones[0], here: true, chosen: false } : null);
    return {
      phones,
      to,
      template: phone.template,
      templates: [PHONE_TEMPLATE, ...TEMPLATES],
      playlists: phone.playlists,
      following: { ...phone.following },
    };
  }

  /** A few more files on the phone, freed on the PC, until all are. */
  function arrive() {
    const f = phone.following;
    f.arrived = Math.min(f.sent, f.arrived + ARRIVING);
    f.freed = f.arrived;
    void emit(PHONE_EVENTS.following, { ...f });
    if (f.arrived < f.sent) setTimeout(arrive, stepMs * 20);
  }

  function preview(request: SendRequest, there = sent): SendPreview {
    const lists = playlists().filter((p) => request.playlists.includes(p.id));
    const ids = [...new Set([...request.ids, ...lists.flatMap((p) => p.tracks)])];
    const items = ids.flatMap((id) => {
      const row = rowById(id);
      if (!row) return [];
      const state: ItemState =
        row[2] !== 0
          ? "gone"
          : there.has(id) || id % 50 === 0
            ? "there"
            : id % 97 === 0
              ? "taken"
              : "copy";
      return [{ id, to: relativePath(request.template, row, false), size: row[16], state }];
    });
    const copying = items.filter((i) => i.state === "copy");
    return {
      items,
      copyFiles: copying.length,
      copyBytes: copying.reduce((sum, i) => sum + i.size, 0),
      there: items.filter((i) => i.state === "there").length,
      free: KEY.free,
      playlists: lists.map((p) => `${p.name}.m3u8`),
      // KAN-37: the tracks with a `.lrc` beside them take it along.
      lyrics: items.filter((i) => i.state !== "taken" && i.state !== "gone" && hasLrc(i.id)).length,
    };
  }

  async function start(
    request: SendRequest,
    there = sent,
    progress: string = SEND_EVENTS.progress,
  ): Promise<SendReport> {
    stop.asked = false;
    const plan = preview(request, there);
    const copying = plan.items.filter((i) => i.state === "copy");
    const report: SendReport = {
      copied: 0,
      copiedBytes: 0,
      there: plan.there,
      left: plan.items
        .filter((i) => i.state === "taken" || i.state === "gone")
        .map((i) => ({ id: i.id, failure: { code: i.state === "taken" ? "taken" : "gone" } })),
      playlists: [],
      playlistsTaken: [],
      lyrics: 0,
      lyricsLeft: 0,
      stopped: null,
      cancelled: false,
    };
    await emit(progress, { done: 0, total: copying.length });
    for (const item of copying) {
      await wait(stepMs);
      if (stopAsked()) {
        report.cancelled = true;
        return report;
      }
      there.add(item.id);
      report.copied += 1;
      if (hasLrc(item.id)) report.lyrics += 1;
      report.copiedBytes += item.size;
      await emit(progress, { done: report.copied, total: copying.length });
    }
    report.playlists = plan.playlists;
    return report;
  }

  async function sendToPhone(asked: { ids?: number[]; playlists?: number[] }) {
    const to = phoneState().to;
    if (!to) return refuse({ code: "no_phone" });
    if (!to.here) return refuse({ code: "phone_away", name: placeName(to) });
    const request = {
      ids: asked.ids ?? [],
      playlists: phone.playlists ? (asked.playlists ?? []) : [],
      template: phone.template,
    };
    const report = await start(request, phone.sent, PHONE_EVENTS.progress);
    if (to.kind === "phone" && report.copied > 0) {
      const settled = phone.following.arrived + phone.following.lost === phone.following.sent;
      phone.following = settled
        ? { sent: report.copied, arrived: 0, freed: 0, lost: 0 }
        : { ...phone.following, sent: phone.following.sent + report.copied };
      void emit(PHONE_EVENTS.following, { ...phone.following });
      setTimeout(arrive, stepMs * 20);
    }
    return report;
  }

  function handle(cmd: string, args: InvokeArgs | undefined): unknown {
    const request = (args as { request?: SendRequest } | undefined)?.request;
    switch (cmd) {
      case "phone_get":
        return phoneState();
      case "phone_choose": {
        const name = (args as { name?: string } | undefined)?.name;
        if (!name || !phones.includes(name)) return refuse({ code: "unknown_phone" });
        phone.chosen = { kind: "phone", name, here: true, chosen: true };
        return phoneState();
      }
      case "phone_pick_folder":
        phone.chosen = { kind: "folder", folder: PHONE_CARD, here: true };
        return phoneState();
      case "phone_set": {
        const set = args as { template: string; playlists: boolean };
        phone.template = set.template;
        phone.playlists = set.playlists;
        return phoneState();
      }
      case "phone_send":
        return sendToPhone(
          (args as { request?: { ids?: number[]; playlists?: number[] } } | undefined)?.request ??
            {},
        );
      case "send_state":
        return { template, templates: TEMPLATES } satisfies SendState;
      case "send_folder":
        folder = KEY;
        return folder;
      case "send_preview":
        return folder && request ? preview(request) : refuse({ code: "no_send_folder" });
      case "send_start":
        if (!folder || !request) return refuse({ code: "no_send_folder" });
        template = request.template;
        return start(request);
      case "send_cancel":
        stop.asked = true;
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle };
}
