// The albums' covers (KAN-4), as the Rust side makes them (track_cover): JPEG
// bytes asked by track id, turned into object URLs for the <img> tags. Kept
// for the session (the last few hundred), and asked a few at a time, so that
// scrolling through 2,000 albums does not queue 2,000 reads at once.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LIBRARY_EVENTS } from "./libraries";
import { useTauriEvents } from "./useLibraries";

export type CoverSize = "small" | "large";

/** Covers kept at most; the one unused the longest gives way (its URL is released). */
const MAX_KEPT = 400;
/** Covers asked at the same time. */
const AT_ONCE = 6;

/** By `id:version:size`: an object URL, or null for no cover. */
const kept = new Map<string, string | null>();
const asked = new Map<string, Promise<string | null>>();

/**
 * Counts the times covers were written or the libraries changed (KAN-89).
 * A cover asked without a version (the player, the « En cours » column,
 * the playlists, the background) is asked again each time: nothing else
 * says its file changed.
 */
let written = 0;
const followers = new Set<() => void>();

function follow(follower: () => void): () => void {
  followers.add(follower);
  return () => {
    followers.delete(follower);
  };
}

/** True for a key asked without a version: `id:0:size`. */
const unversioned = (key: string) => key.split(":")[1] === "0";

/**
 * Covers were written, or the libraries changed: the covers asked without
 * a version are dropped, and asked again by whoever shows them.
 */
export function forgetCovers(): void {
  written += 1;
  for (const [key, url] of [...kept]) {
    if (!unversioned(key)) continue;
    kept.delete(key);
    // An <img> already drawn keeps its picture.
    if (url) URL.revokeObjectURL(url);
  }
  // A read under way gives the old cover: the next ask starts a new one.
  asked.clear();
  for (const follower of followers) follower();
}

/**
 * The libraries changed (a scan, a file written by another program): the
 * covers asked without a version are asked again. Once, by the window.
 */
export function useCoversFollowLibraries(): void {
  useTauriEvents(useCallback(() => [listen(LIBRARY_EVENTS.changed, forgetCovers)], []));
}
let running = 0;
const waiting: (() => void)[] = [];

async function acquire(): Promise<void> {
  if (running < AT_ONCE) {
    running += 1;
    return;
  }
  // The slot is handed over by release(): running stays the same.
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release() {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

function remember(key: string, url: string | null) {
  kept.set(key, url);
  if (kept.size <= MAX_KEPT) return;
  const [oldest, oldUrl] = kept.entries().next().value as [string, string | null];
  kept.delete(oldest);
  // An <img> already drawn keeps its picture.
  if (oldUrl) URL.revokeObjectURL(oldUrl);
}

/** The bytes as an image: JPEG from the Rust side, SVG from the fake backend. */
export function toBlob(bytes: ArrayBuffer | Uint8Array<ArrayBuffer> | number[]): Blob | null {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length === 0) return null;
  const svg = data[0] === 0x3c; // "<"
  return new Blob([data], { type: svg ? "image/svg+xml" : "image/jpeg" });
}

/**
 * The cover of the track `id` as an object URL, or null when it has none.
 * `version` (the file's date) makes a new cover come after a rescan.
 */
export function loadCover(id: number, version: number, size: CoverSize): Promise<string | null> {
  const key = `${id}:${version}:${size}`;
  if (kept.has(key)) {
    const url = kept.get(key) ?? null;
    // Asked again, the last to give way (KAN-86): the player's cover stays.
    kept.delete(key);
    kept.set(key, url);
    return Promise.resolve(url);
  }
  const pending = asked.get(key);
  if (pending) return pending;
  const round = written;
  const promise = (async () => {
    await acquire();
    try {
      const bytes = await invoke<ArrayBuffer | number[]>("track_cover", { id, size });
      const blob = toBlob(bytes);
      return blob ? URL.createObjectURL(blob) : null;
    } catch {
      // A track gone since, a file that went away: the default tile.
      return null;
    } finally {
      release();
    }
  })().then((url) => {
    // Covers written meanwhile: this one may be the old one, not kept.
    if (version !== 0 || round === written) remember(key, url);
    if (asked.get(key) === promise) asked.delete(key);
    return url;
  });
  asked.set(key, promise);
  return promise;
}

/**
 * The large cover of the track `id`, for a background: the last one stays
 * until the next is ready, so that it does not blink. Null without a track
 * (`id` null) or without a cover.
 */
export function useLastCover(id: number | null): string | null {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (id === null) {
      setShown(null);
      return;
    }
    let live = true;
    void loadCover(id, 0, "large").then((url) => {
      if (live) setShown(url);
    });
    return () => {
      live = false;
    };
  }, [id]);
  return id === null ? null : shown;
}

/** The cover's URL; null for none, undefined while it is being made. */
export function useCover(id: number, version: number, size: CoverSize): string | null | undefined {
  const key = `${id}:${version}:${size}`;
  // Without a version, the cover follows the covers written (KAN-89).
  const round = useSyncExternalStore(follow, () => (version === 0 ? written : 0));
  const [found, setFound] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void loadCover(id, version, size).then((url) => {
      if (live) setFound({ key, url });
    });
    return () => {
      live = false;
    };
  }, [id, version, size, key, round]);
  if (kept.has(key)) return kept.get(key);
  // Asked again (covers written): the cover shown stays until the new one comes.
  return found?.key === key ? found.url : undefined;
}
