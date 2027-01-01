// The lists follow the music (KAN-163): when the player goes to another
// track, the list on the page moves to it. A setting of Réglages › Lecture,
// on by default; read once, in App, and given to the lists by the context.
import { createContext, useCallback, useContext, useState } from "react";
import { useSettingsRead } from "./useSettings";

/** Outside App (a component tested alone), and until it is read: no list moves by itself. */
export const FollowContext = createContext(false);

export function useFollows(): boolean {
  return useContext(FollowContext);
}

/** The setting, for FollowContext. Not read: the lists stay where the user leaves them. */
export function useFollowSetting(): boolean {
  const [follows, setFollows] = useState(false);
  useSettingsRead(
    useCallback(({ followPlaying }) => {
      setFollows(followPlaying);
    }, []),
  );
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
