// The fake sending to a folder of the browser preview and the component
// tests (KAN-34): the folder is a USB key « E:\ » with 8 Go free, the names
// come from the same templates as the fake tidying, and the copy plays its
// progress. A track sent is there the next time; now and then one is
// there already, or its name taken by another file.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { LibraryError } from "../lib/libraries";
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
) {
  let folder: SendTarget | null = null;
  let template = TEMPLATES[0];
  const sent = new Set<number>();
  /** Asked to stop: an object, set from another command while the copy runs. */
  const stop = { asked: false };
  /** Read anew each time: TypeScript would keep the value it last saw. */
  const stopAsked = () => stop.asked;

  function preview(request: SendRequest): SendPreview {
    const lists = playlists().filter((p) => request.playlists.includes(p.id));
    const ids = [...new Set([...request.ids, ...lists.flatMap((p) => p.tracks)])];
    const items = ids.flatMap((id) => {
      const row = rowById(id);
      if (!row) return [];
      const state: ItemState =
        row[2] !== 0
          ? "gone"
          : sent.has(id) || id % 50 === 0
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

  async function start(request: SendRequest): Promise<SendReport> {
    template = request.template;
    stop.asked = false;
    const plan = preview(request);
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
    await emit(SEND_EVENTS.progress, { done: 0, total: copying.length });
    for (const item of copying) {
      await wait(stepMs);
      if (stopAsked()) {
        report.cancelled = true;
        return report;
      }
      sent.add(item.id);
      report.copied += 1;
      if (hasLrc(item.id)) report.lyrics += 1;
      report.copiedBytes += item.size;
      await emit(SEND_EVENTS.progress, { done: report.copied, total: copying.length });
    }
    report.playlists = plan.playlists;
    return report;
  }

  function handle(cmd: string, args: InvokeArgs | undefined): unknown {
    const request = (args as { request?: SendRequest } | undefined)?.request;
    switch (cmd) {
      case "send_state":
        return { template, templates: TEMPLATES } satisfies SendState;
      case "send_folder":
        folder = KEY;
        return folder;
      case "send_preview":
        return folder && request ? preview(request) : refuse({ code: "no_send_folder" });
      case "send_start":
        return folder && request ? start(request) : refuse({ code: "no_send_folder" });
      case "send_cancel":
        stop.asked = true;
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle };
}
