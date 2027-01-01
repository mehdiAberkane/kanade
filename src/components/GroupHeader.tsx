// The head of the page of an album, an artist, a genre, a folder, a playlist
// or the favourites (KAN-170), always the same: its picture, what it is, its
// name, its facts, then one row of buttons. Three are there to listen to it,
// « Plus » has the rest.
import type { ReactNode } from "react";
import type { Track } from "../lib/tracks";
import { Icon } from "./Icon";
import type { MenuGroup } from "./Menu";
import { MenuButton } from "./MenuButton";
import { MixButton } from "./MixButton";
import { PlayAll } from "./PlayAll";
import { AddToPlaylist } from "./PlaylistChooser";
import { CoverTint } from "./CoverTint";

export function GroupHeader({
  kind,
  picture,
  tint,
  heading,
  actions,
  children,
}: {
  /** « Liste de lecture »: said above the name, but under a trail, which says it. */
  kind?: string;
  /** Its size is `--picture`. */
  picture: ReactNode;
  /** The track whose cover it is, if it is one: the page may take its colour (KAN-221). */
  tint?: { id: number; version?: number };
  /** Its name, or the form that gives it another. */
  heading: ReactNode;
  actions?: ReactNode;
  /** Its facts, a line each. */
  children?: ReactNode;
}) {
  return (
    <header className="group-header">
      {tint && <CoverTint place="page" {...tint} />}
      <div className="group-picture">{picture}</div>
      <div className="group-text">
        {kind && <p className="page-kind">{kind}</p>}
        {heading}
        {children}
        {actions}
      </div>
    </header>
  );
}

/**
 * Play, start a mix, add to a playlist, and « Plus », whose entries the page
 * gives (`useGroupEntries` has those that several pages share). Where the
 * row has not the room for their words, their icons stay.
 */
export function GroupActions({
  tracks,
  name,
  more,
}: {
  tracks: Track[];
  name: string;
  more: MenuGroup[];
}) {
  const ids = tracks.map((t) => t.id);
  return (
    <div className="group-actions">
      <PlayAll ids={ids} />
      <MixButton ids={ids} name={name} />
      <AddToPlaylist tracks={ids} />
      <MenuButton
        className="btn action-btn"
        label={`Autres actions sur « ${name} »`}
        title="Plus d'actions"
        groups={more}
      >
        <Icon name="more" />
        <span className="action-word">Plus</span>
      </MenuButton>
    </div>
  );
}
