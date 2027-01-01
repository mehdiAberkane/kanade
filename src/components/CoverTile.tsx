import type { ReactNode } from "react";
import { groupButton, useGroupPlay, type Group, type GroupMenuAsked } from "../lib/groups";
import { TilePlay } from "./TilePlay";

/**
 * A cover in a row of them (KAN-213): a click opens what it stands for, its
 * round button plays it, a right click asks for its menu.
 */
export function CoverTile({
  group,
  picture,
  line,
  onOpen,
  onMenu,
}: {
  group: Group;
  picture: ReactNode;
  line: string;
  onOpen: () => void;
  onMenu: (menu: GroupMenuAsked) => void;
}) {
  const listeners = groupButton(group, useGroupPlay()?.play, onMenu);
  return (
    <li>
      <button type="button" className="album-tile-button" onClick={onOpen} {...listeners}>
        {picture}
        <span className="album-title">{group.name}</span>
        <span className="album-line">{line}</span>
      </button>
      <TilePlay group={group} onContextMenu={listeners.onContextMenu} />
    </li>
  );
}
