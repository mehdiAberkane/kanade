import type { MouseEvent } from "react";
import { GROUP_WORDS, useGroupPlay, type Group } from "../lib/groups";
import { Icon } from "./Icon";

/** Whether a click on a list is on the round button of one of its rows. */
export const onPlayButton = (event: MouseEvent): boolean =>
  (event.target as HTMLElement).closest("[data-play]") !== null;

/**
 * The round button over a cover (KAN-174): plays the album, the artist or
 * the genre without opening it, and pauses it while it plays. Seen under the
 * mouse, under the keyboard, and on the one that plays.
 *
 * In a list that has the keyboard for all its rows, whose rows hold no
 * button of their own, it is only drawn: the list answers to the click
 * (`data-play`), and Ctrl+Enter does the same.
 */
export function TilePlay({
  group,
  onContextMenu,
}: {
  group: Group;
  /** A button of its own, beside the one that opens the group: its menu. */
  onContextMenu?: (event: MouseEvent) => void;
}) {
  const groups = useGroupPlay();
  if (!groups) return null;
  const does = groups.does(group);
  const label = `${GROUP_WORDS[does]} « ${group.name} »`;
  const className = `tile-play${does === "play" ? "" : " now"}${does === "pause" ? " pauses" : ""}`;
  const icon = <Icon name={does === "pause" ? "pause" : "play"} size={20} />;
  return onContextMenu ? (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={label}
      // One stop of the keyboard per album: Ctrl+Enter plays it.
      tabIndex={-1}
      onClick={() => {
        groups.play(group);
      }}
      onContextMenu={onContextMenu}
    >
      {icon}
    </button>
  ) : (
    <span className={className} title={label} data-play="" aria-hidden="true">
      {icon}
    </span>
  );
}
