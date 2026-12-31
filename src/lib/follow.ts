// The lists follow the music (KAN-163): when the player goes to another
// track, the list on the page moves to it. A setting of Réglages › Lecture,
// on by default; read once, in App, and given to the lists by the context.
import { createContext, useContext, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DATA_IMPORTED } from "./backup";
import type { Settings } from "./libraries";
import { SETTINGS_SAVED } from "./useSettings";

/** Outside App (a component tested alone), and until it is read: no list moves by itself. */
export const FollowContext = createContext(false);

export function useFollows(): boolean {
  return useContext(FollowContext);
}

/** The setting, for FollowContext: read again when it is saved, or comes in a backup. */
export function useFollowSetting(): boolean {
  const [follows, setFollows] = useState(false);
  useEffect(() => {
    const read = () => {
      invoke<Settings>("settings_get").then(
        (settings) => {
          setFollows(settings.followPlaying);
        },
        () => {
          // Not read: the lists stay where the user leaves them.
        },
      );
    };
    read();
    window.addEventListener(SETTINGS_SAVED, read);
    window.addEventListener(DATA_IMPORTED, read);
    return () => {
      window.removeEventListener(SETTINGS_SAVED, read);
      window.removeEventListener(DATA_IMPORTED, read);
    };
  }, []);
  return follows;
}

/**
 * What scrolls the row of an album's page, all of whose rows are drawn; it
 * is not the same in every layout: the page, or on the wall the column
 * around it.
 */
export function scrollerOf(row: HTMLElement): HTMLElement | null {
  let around = row.parentElement;
  while (
    around &&
    !(
      around.scrollHeight > around.clientHeight &&
      /auto|scroll/.test(getComputedStyle(around).overflowY)
    )
  ) {
    around = around.parentElement;
  }
  return around;
}

/** The row in the middle of what scrolls it, unless it is seen whole there. */
export function goToRow(row: HTMLElement) {
  const around = scrollerOf(row);
  if (!around) return;
  const box = around.getBoundingClientRect();
  const { top, bottom } = row.getBoundingClientRect();
  if (top >= box.top && bottom <= box.bottom) return;
  around.scrollTop += (top + bottom - box.top - box.bottom) / 2;
}
