import { count } from "../lib/libraries";
import { listCover, type Playlist, type PlaylistFolder } from "../lib/playlists";
import type { Rule } from "../lib/rules";
import { formatDate, formatSize, formatTotalDuration, totals, type Track } from "../lib/tracks";
import { Confirm } from "./Dialog";
import { ExportPlaylist } from "./ExportPlaylist";
import { useGroupEntries } from "./groupEntries";
import { GroupActions, GroupHeader } from "./GroupHeader";
import type { MenuGroup } from "./Menu";
import { NamedHeading } from "./NamedHeading";
import { groupEntry } from "./playlistEntries";
import { PlaylistThumb } from "./SideLists";
import { useKeys } from "../lib/useKeys";

interface Props {
  playlist: Playlist;
  /** Its tracks the list shows. */
  tracks: Track[];
  folders: PlaylistFolder[];
  renaming: boolean;
  taken: (name: string) => boolean;
  onRename: () => void;
  onRenamed: (name: string) => Promise<void>;
  onCancelRename: () => void;
  onDuplicate: () => void;
  onMove: (folder: number | null) => void;
  exporting: boolean;
  onExporting: (open: boolean) => void;
  onDelete: () => void;
  /** A playlist by rule (KAN-57): its rule in words; null for one by hand. */
  summary: string | null;
  onEditRule: () => void;
  /** « Remélanger »: the rule with another seed. */
  onReshuffle: (rule: Rule) => void;
  freezing: boolean;
  onAskFreeze: () => void;
  onCancelFreeze: () => void;
  onFreeze: () => void;
}

/** A playlist's name, what it holds, and what can be done with it. */
export function PlaylistHeader(props: Props) {
  const { playlist, tracks } = props;
  const { rule, name } = playlist;
  const entries = useGroupEntries(tracks, name, [playlist.id]);
  const keys = useKeys();
  const sum = totals(tracks);
  const line = [
    count(playlist.tracks.length, "morceau", "morceaux"),
    formatTotalDuration(sum.durationMs),
    formatSize(sum.size),
    `modifiée le ${formatDate(playlist.changedMs)}`,
  ];
  const more: MenuGroup[] = [
    entries.queue,
    [
      rule && { label: "Modifier la règle…", icon: "rule", run: props.onEditRule },
      rule?.order === "random" && {
        label: "Remélanger",
        icon: "shuffle",
        run: () => {
          props.onReshuffle(rule);
        },
      },
      rule && {
        label: "Figer…",
        icon: "pin",
        hint: "En faire une liste ordinaire, qui garde ses morceaux d'aujourd'hui",
        run: props.onAskFreeze,
      },
    ],
    [
      { label: "Renommer…", icon: "pencil", keys: keys.one("rename"), run: props.onRename },
      { label: "Dupliquer", icon: "duplicates", run: props.onDuplicate },
      groupEntry(playlist, props.folders, props.onMove),
    ],
    [entries.writeRatings],
    [
      ...entries.send,
      {
        label: "Exporter en liste M3U8…",
        icon: "export",
        run: () => {
          props.onExporting(true);
        },
      },
    ],
    [{ label: "Supprimer la liste", icon: "trash", danger: true, run: props.onDelete }],
  ];
  return (
    <>
      <GroupHeader
        kind={rule ? "Liste par règle" : "Liste de lecture"}
        picture={<PlaylistThumb playlist={playlist} large />}
        tint={listCover(playlist)}
        heading={
          <NamedHeading
            {...props}
            name={name}
            label="Nouveau nom de la liste"
            onCancel={props.onCancelRename}
          />
        }
        actions={<GroupActions tracks={tracks} name={name} more={more} />}
      >
        <p className="hint">{line.join(" · ")}</p>
        {props.summary && <p className="rule-summary">{props.summary}</p>}
      </GroupHeader>
      {props.exporting && (
        <ExportPlaylist
          playlist={playlist}
          onClose={() => {
            props.onExporting(false);
          }}
        />
      )}
      {props.freezing && (
        <Confirm
          title={`Figer « ${name} » ?`}
          action="Figer"
          onConfirm={props.onFreeze}
          onCancel={props.onCancelFreeze}
        >
          <p>
            Elle garde ses {count(tracks.length, "morceau", "morceaux")} d'aujourd'hui, devient une
            liste ordinaire et ne suit plus sa règle.
          </p>
        </Confirm>
      )}
    </>
  );
}
