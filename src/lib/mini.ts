// The mini player (KAN-78): a small window of its own (mini.html,
// src-tauri/src/mini.rs) that drives the built-in player while the main
// window steps aside. Opened from the player's bar; above the other
// windows unless unpinned, a choice kept in the browser's storage. Its
// heart is the track's favourite, set from either window: the Rust side
// tells both (TRACKS_MARKED).
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TRACKS_MARKED, type Marked } from "./marks";
import { useTauriEvents } from "./useLibraries";

const ON_TOP_KEY = "kanade.miniOnTop";

/** Whether the mini player stays above the other windows: yes, unless unpinned. */
export function onTop(): boolean {
  try {
    return localStorage.getItem(ON_TOP_KEY) !== "false";
  } catch {
    return true;
  }
}

/** Pins the mini player above the other windows, or not; kept for the next time. */
export async function pin(on: boolean): Promise<void> {
  try {
    localStorage.setItem(ON_TOP_KEY, String(on));
  } catch {
    // Not kept: pinned again the next time.
  }
  await getCurrentWindow().setAlwaysOnTop(on);
}

/** Opens the mini player; the main window steps aside. */
export function openMini(): Promise<void> {
  return invoke("mini_open", { onTop: onTop() });
}

/** Closes the mini player: the main window comes back (mini.rs). */
export function closeMini(): Promise<void> {
  return getCurrentWindow().close();
}

/**
 * Whether track `id` is a favourite, and its heart to set it; nothing for
 * no track, or one read in passing (KAN-74: no favourite).
 */
export function useFavorite(id: number | null) {
  const [favorite, setFavorite] = useState<{ id: number; on: boolean } | null>(null);
  const marked = id !== null && id >= 0;

  useEffect(() => {
    if (!marked) return;
    let current = true;
    invoke<boolean>("track_favorite", { id }).then(
      (on) => {
        if (current) setFavorite({ id, on });
      },
      () => {
        // No database: no heart.
      },
    );
    return () => {
      current = false;
    };
  }, [id, marked]);

  useTauriEvents(
    useCallback(
      () => [
        listen<Marked>(TRACKS_MARKED, ({ payload }) => {
          if (payload.favorite === null || id === null || !payload.ids.includes(id)) return;
          setFavorite({ id, on: payload.favorite });
        }),
      ],
      [id],
    ),
  );

  const on = marked && favorite?.id === id ? favorite.on : null;
  const toggle = useCallback(() => {
    if (id === null || on === null) return;
    setFavorite({ id, on: !on });
    invoke("tracks_mark", { ids: [id], favorite: !on, rating: null }).catch(() => {
      // Refused: as it was.
      setFavorite({ id, on });
    });
  }, [id, on]);

  return { favorite: on, toggle };
}
