import { useEffect } from "react";
import { followPlayer, noticeText, type Notice } from "../lib/audio";
import { sayPassed } from "../lib/elsewhere";
import { EMPTIED, hush, PLAYER, say } from "../lib/notices";

/**
 * What the built-in player says in passing: a track it could not play and
 * passed (KAN-101), whichever layout or block shows it. What lasts (an
 * output gone, the player stopped) stays on the player itself.
 */
export function PlayerSays() {
  useEffect(() => {
    let last: Notice | null = null;
    let empty = false;
    return followPlayer(({ notice, queueLength }) => {
      // Another queue: the one emptied no longer comes back.
      if (empty && queueLength > 0) hush(EMPTIED);
      empty = queueLength === 0;
      const before = last;
      last = notice;
      if (notice?.kind !== "skipped") return;
      if (before?.kind === "skipped" && before.id === notice.id) return;
      const text = noticeText(notice);
      if (notice.reason === "format") void sayPassed(PLAYER, text, [notice.id]);
      else say({ key: PLAYER, text });
    });
  }, []);
  return null;
}
