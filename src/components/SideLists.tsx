// The libraries and the playlists as the columns list them: on the music's
// and the Listes pages in the classic layout, in the médiathèque's column
// otherwise (KAN-66), where each has a picture and says what it is. The one
// the built-in player's queue comes from is marked (KAN-96).
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { comboOf } from "../lib/combos";
import { useCover } from "../lib/covers";
import { followDrag, scrollAtEdge } from "../lib/drag";
import { scrollerOf } from "../lib/follow";
import { thingButton } from "../lib/groups";
import {
  ALL_MUSIC,
  cardState,
  count,
  formatNumber,
  messageOf,
  type LibraryView,
} from "../lib/libraries";
import { useNavigation, type ChosenList } from "../lib/navigation";
import { say } from "../lib/notices";
import { playingFrom, usePlaying } from "../lib/playing";
import { nameTaken, type Playlist, type PlaylistFolder } from "../lib/playlists";
import type { AutoList } from "../lib/rules";
import { useSideMenu, type SideThing } from "../lib/sideMenu";
import { useKeys } from "../lib/useKeys";
import { usePlaylists } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import { NameForm } from "./NameForm";
import { PlayingMark } from "./PlayingMark";
import { takes } from "../lib/carry";

const BADGES = { scanning: "scan", queued: "en attente", offline: "hors ligne", idle: null };

const tracksText = (n: number) => count(n, "morceau", "morceaux");

/** The name a line asks for, under it (KAN-185). */
interface Renaming {
  label: string;
  /** Whether another already has the name. */
  taken: (name: string) => boolean;
  rename: (name: string) => Promise<unknown>;
}

/**
 * The field for it: given or not, `onDone`. Another page opened: the name is
 * given up, as on a playlist's own.
 */
function NameHere(props: Renaming & { name: string; onDone: () => void; onGiveUp: () => void }) {
  const { onDone, onGiveUp } = props;
  const { place } = useNavigation();
  const [from] = useState(place);
  useEffect(() => {
    if (place !== from) onGiveUp();
  }, [place, from, onGiveUp]);
  return (
    // Its Escape leaves open the popover the column may be in.
    <div className="side-rename" data-escape>
      <NameForm
        label={props.label}
        initial={props.name}
        taken={props.taken}
        onSubmit={async (name) => {
          await props.rename(name);
          onDone();
        }}
        onCancel={onDone}
      />
    </div>
  );
}

/**
 * A line of a column: its name, and what the médiathèque adds. A click opens
 * its page; a double click plays it, a right click has the rest (KAN-185).
 */
function Item(props: {
  /** What it stands for. */
  thing: SideThing;
  /** What has a name of the user's. */
  renaming?: Renaming;
  current: boolean;
  onClick: () => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  /** A playlist by hand: tracks dragged on it join it (KAN-184). */
  takes?: { id: number; name: string };
  name: string;
  /** The classic layout's number at the right. */
  number: number;
  /** The médiathèque's: a picture and a line under the name. */
  rich: boolean;
  thumb: ReactNode;
  /** What it is, then what it holds: compact, the second alone (KAN-210). */
  kind: string;
  sub: string;
  badge?: string | null;
  className?: string;
  /** The player's queue comes from it, playing or paused. */
  playing?: "playing" | "paused" | null;
}) {
  const { thing, renaming } = props;
  const menus = useSideMenu();
  const { map } = useKeys();
  const button = useRef<HTMLButtonElement>(null);
  const [naming, setNaming] = useState(false);
  const askName =
    renaming &&
    (() => {
      setNaming(true);
    });
  const asks = thingButton(
    () => {
      menus.play(thing, true);
    },
    (at) => {
      menus.ask({ ...at, thing, onRename: askName });
    },
  );
  const line = (
    <button
      ref={button}
      type="button"
      className={
        [props.rich ? "side-item" : "", props.className ?? ""].join(" ").trim() || undefined
      }
      aria-current={props.current ? "true" : undefined}
      onClick={props.onClick}
      onDoubleClick={() => {
        menus.play(thing, false);
      }}
      onContextMenu={asks.onContextMenu}
      onKeyDown={(event) => {
        const combo = comboOf(event);
        // Of the playlist shown, it is the page's (KAN-186).
        const here = askName && !(props.current && thing.kind !== "library");
        if (here && combo !== null && map.rename.includes(combo)) {
          event.preventDefault();
          askName();
        } else asks.onKeyDown(event);
      }}
      onPointerDown={props.onPointerDown}
      {...(props.takes && takes(props.takes))}
    >
      {props.rich && props.thumb}
      {props.rich ? (
        <span className="side-text">
          <span className="side-name">{props.name}</span>
          <span className="side-line">
            <span className="side-kind">{props.kind} · </span>
            {props.sub}
          </span>
        </span>
      ) : (
        <span className="side-name">{props.name}</span>
      )}
      {props.playing && <PlayingMark playing={props.playing === "playing"} />}
      {props.badge && <span className="badge">{props.badge}</span>}
      {!props.rich && <span className="count">{formatNumber(props.number)}</span>}
    </button>
  );
  return (
    <>
      {line}
      {naming && renaming && (
        <NameHere
          {...renaming}
          name={props.name}
          onDone={() => {
            setNaming(false);
            (button.current as HTMLButtonElement).focus();
          }}
          onGiveUp={() => {
            setNaming(false);
          }}
        />
      )}
    </>
  );
}

/** « Toute la musique », then each library. */
export function LibraryNav(props: {
  libraries: LibraryView[];
  /** All the tracks, and those of a library. */
  total: number;
  countOf: (library: LibraryView) => number;
  /** The library shown; null for all, undefined for none (another page). */
  current: number | null | undefined;
  onChoose: (library: number | null) => void;
  rich: boolean;
}) {
  const { rich } = props;
  const playing = usePlaying();
  return (
    <ul>
      <li>
        <Item
          thing={{ kind: "library", library: null }}
          current={props.current === null}
          playing={playingFrom(playing, { kind: "library", id: null })}
          onClick={() => {
            props.onChoose(null);
          }}
          name={ALL_MUSIC}
          number={props.total}
          rich={rich}
          thumb={
            <span className="side-thumb">
              <Icon name="music" />
            </span>
          }
          kind="Toutes les bibliothèques"
          sub={tracksText(props.total)}
        />
      </li>
      {props.libraries.map((l) => {
        const n = props.countOf(l);
        return (
          <li key={l.id}>
            <Item
              thing={{ kind: "library", library: l }}
              renaming={{
                label: "Nouveau nom de la bibliothèque",
                // Two may have the same: their folders tell them apart.
                taken: () => false,
                rename: (name) => invoke("library_rename", { id: l.id, name }),
              }}
              current={props.current === l.id}
              playing={playingFrom(playing, { kind: "library", id: l.id })}
              onClick={() => {
                props.onChoose(l.id);
              }}
              name={l.name}
              number={n}
              rich={rich}
              thumb={
                <span className="side-thumb">
                  <Icon name="libraries" />
                </span>
              }
              kind="Bibliothèque"
              sub={tracksText(n)}
              badge={BADGES[cardState(l)]}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** A playlist dragged in the column, and the folder it would go in: null for none of them. */
interface Filing {
  playlist: number;
  /** undefined: it stays where it is. */
  into: number | null | undefined;
}

/** Files playlists in folders by dragging them (KAN-186); « Plus » of their page does it too. */
function useFiling(folders: PlaylistFolder[]) {
  const edit = usePlaylists()?.edit;
  const [filing, setFiling] = useState<Filing | null>(null);

  async function file({ id, name }: Playlist, into: number | null) {
    const to = folders.find((f) => f.id === into);
    try {
      const done = await edit?.({ kind: "moveTo", id, folder: into });
      say({
        text: to ? `« ${name} » rangée dans « ${to.name} ».` : `« ${name} » sortie de son groupe.`,
        gesture: done?.gesture,
      });
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  function start(event: PointerEvent<HTMLElement>, playlist: Playlist) {
    const list = scrollerOf(event.currentTarget);
    /** Each folder says its id, the rest of the column none. */
    const folderAt = (under: Element | null) => {
      const at = under?.closest<HTMLElement>("[data-folder]")?.dataset.folder;
      if (at === undefined) return undefined;
      const folder = at === "" ? null : Number(at);
      return folder === playlist.folder ? undefined : folder;
    };
    followDrag(event, {
      over: (under, y) => {
        if (list) scrollAtEdge(list, y);
        setFiling({ playlist: playlist.id, into: folderAt(under) });
      },
      drop: (under) => {
        const into = folderAt(under);
        if (into !== undefined) void file(playlist, into);
      },
      end: () => {
        setFiling(null);
      },
    });
  }

  // With no folder, there is nowhere to drag to.
  return { filing, start: folders.length > 0 && edit ? start : undefined };
}

/**
 * The folders and their playlists, then the playlists in none, then the
 * automatic playlists that hold tracks (KAN-57).
 */
export function PlaylistNav(props: {
  tree: { folders: { folder: PlaylistFolder; playlists: Playlist[] }[]; loose: Playlist[] };
  auto: AutoList[];
  /** The playlist or folder shown, if any. */
  current: ChosenList | null;
  onChoose: (chosen: ChosenList) => void;
  rich: boolean;
}) {
  const { tree, current, rich } = props;
  const playing = usePlaying();
  const edit = usePlaylists()?.edit;
  const { filing, start } = useFiling(tree.folders.map((f) => f.folder));
  const isCurrent = (kind: ChosenList["kind"], id: ChosenList["id"]) =>
    current?.kind === kind && current.id === id;
  // One shown stays, even emptied: the page shows it.
  const auto = props.auto.filter((a) => a.tracks.length > 0 || isCurrent("auto", a.kind));
  const all = [...tree.folders.flatMap((f) => f.playlists), ...tree.loose];
  const item = (p: Playlist) => (
    <li key={p.id}>
      <Item
        thing={{ kind: "playlist", playlist: p }}
        renaming={
          edit && {
            label: "Nouveau nom de la liste",
            taken: (name) => nameTaken(all, name, p.id),
            rename: (name) => edit({ kind: "rename", id: p.id, name }),
          }
        }
        className={filing?.playlist === p.id ? "dragged" : undefined}
        takes={p.rule === null ? p : undefined}
        current={isCurrent("playlist", p.id)}
        playing={playingFrom(playing, { kind: "playlist", id: p.id })}
        onClick={() => {
          props.onChoose({ kind: "playlist", id: p.id });
        }}
        onPointerDown={
          start &&
          ((event) => {
            start(event, p);
          })
        }
        name={p.name}
        number={p.tracks.length}
        rich={rich}
        thumb={<PlaylistThumb playlist={p} />}
        kind={p.rule ? "Liste par règle" : "Liste"}
        sub={tracksText(p.tracks.length)}
      />
    </li>
  );
  /** What the playlist dragged would go in stands out. */
  const into = (folder: number | null, name = "") =>
    [name, filing?.into === folder && "drop-into"].filter(Boolean).join(" ") || undefined;
  return (
    <ul className={into(null, "playlist-tree")} data-folder="">
      {tree.folders.map(({ folder, playlists }) => (
        <li key={`folder-${String(folder.id)}`} className={into(folder.id)} data-folder={folder.id}>
          <Item
            thing={{ kind: "folder", folder, playlists }}
            renaming={
              edit && {
                label: "Nouveau nom du groupe",
                taken: (name) =>
                  nameTaken(
                    tree.folders.map((f) => f.folder),
                    name,
                    folder.id,
                  ),
                rename: (name) => edit({ kind: "renameFolder", id: folder.id, name }),
              }
            }
            className="side-folder"
            current={isCurrent("folder", folder.id)}
            playing={playingFrom(playing, { kind: "folder", id: folder.id })}
            onClick={() => {
              props.onChoose({ kind: "folder", id: folder.id });
            }}
            name={folder.name}
            number={playlists.length}
            rich={rich}
            thumb={
              <span className="side-thumb">
                <Icon name="folder" />
              </span>
            }
            kind="Groupe"
            sub={count(playlists.length, "liste", "listes")}
          />
          {playlists.length > 0 && <ul className="side-sub">{playlists.map(item)}</ul>}
        </li>
      ))}
      {tree.loose.map(item)}
      {auto.length > 0 && (
        <li>
          <span className="side-heading">Listes automatiques</span>
          <ul className="side-sub">
            {auto.map((a) => (
              <li key={a.kind}>
                <Item
                  thing={{ kind: "auto", list: a }}
                  current={isCurrent("auto", a.kind)}
                  playing={playingFrom(playing, { kind: "auto", id: a.kind })}
                  onClick={() => {
                    props.onChoose({ kind: "auto", id: a.kind });
                  }}
                  name={a.name}
                  number={a.tracks.length}
                  rich={rich}
                  thumb={<PlaylistThumb playlist={a} />}
                  kind="Automatique"
                  sub={tracksText(a.tracks.length)}
                />
              </li>
            ))}
          </ul>
        </li>
      )}
    </ul>
  );
}

/** A playlist's picture: its first track's cover, else a note. */
export function PlaylistThumb({
  playlist,
  large,
}: {
  playlist: { tracks: number[] };
  large?: boolean;
}) {
  const first = playlist.tracks[0] as number | undefined;
  return (
    <span className={`side-thumb${large ? " side-thumb-large" : ""}`}>
      {first === undefined ? <Icon name="playlists" /> : <TrackCover id={first} large={large} />}
    </span>
  );
}

/** A track's cover, else a note while there is none. */
function TrackCover({ id, large }: { id: number; large?: boolean }) {
  const url = useCover(id, 0, large ? "large" : "small");
  return url ? <img src={url} alt="" /> : <Icon name="playlists" />;
}
