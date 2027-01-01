import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { groupAlbums } from "../lib/albums";
import { albumCount, groupArtists } from "../lib/artists";
import { nextRepeat, type PlayerState, type Repeat } from "../lib/audio";
import { keyAction, type ActionId, type KeyAction } from "../lib/keys";
import { useKeys } from "../lib/useKeys";
import { count, messageOf, type LibraryView } from "../lib/libraries";
import { openMini } from "../lib/mini";
import { useNavigation, type Destination } from "../lib/navigation";
import { say } from "../lib/notices";
import { PAGES } from "../lib/pages";
import { find, KIND_TITLES, type Command, type Entry, type Kind } from "../lib/palette";
import { useGoTo } from "../lib/reveal";
import { NO_FILTERS, searchWords } from "../lib/search";
import { SETTINGS_GROUPS } from "../lib/settingsSections";
import { nextRedo, nextUndo } from "../lib/undo";
import { useStage } from "../lib/stage";
import { useLibraries } from "../lib/useLibraries";
import { usePlaylists } from "../lib/usePlaylists";
import { useListSettings, useTracks } from "../lib/useTracks";
import { Dialog } from "./Dialog";
import { Icon, type IconName } from "./Icon";
import { useMakeLists } from "./MakeLists";
import { Marked } from "./Marked";

interface Props {
  /** The built-in player; null with another one, or before it is read. */
  state: PlayerState | null;
  /** The track playing is in a list. */
  canReveal: boolean;
  /** Does what a key does (PlayerKeys). */
  onDo: (action: KeyAction) => void;
  onClose: () => void;
}

const REPEAT_NAMES: Record<Repeat, string> = {
  off: "Ne plus répéter",
  all: "Répéter la file",
  one: "Répéter le morceau",
};

/** What a page may also be looked for by. */
const PAGE_WORDS: Partial<Record<string, string>> = {
  home: "reprendre ajoutés récemment",
  tracks: "morceaux albums artistes genres dossiers",
  playlists: "playlists",
  libraries: "scanner",
  health: "contrôles tags manquants",
  stats: "écoutes",
  settings: "options préférences",
};

/** Scans every library: one that was offline may be back. */
async function scanAll(libraries: LibraryView[]) {
  try {
    for (const { id } of libraries) await invoke("library_scan", { id, readOnlineOnly: false });
    say({
      text:
        libraries.length === 1
          ? `Scan de « ${libraries[0].name} » lancé.`
          : `Scan de ${count(libraries.length, "bibliothèque", "bibliothèques")} lancé.`,
      action: {
        label: "Voir",
        run: (go) => {
          go({ page: "libraries" });
        },
      },
    });
  } catch (e) {
    say({ text: messageOf(e), error: true });
  }
}

/** The commands: the pages, the sections of the settings, and what can be done now. */
function useCommands({ state, canReveal, onDo, onClose }: Props): {
  commands: Command[];
  form: ReturnType<typeof useMakeLists>["form"];
} {
  const { go, open } = useNavigation();
  const { libraries } = useLibraries();
  const make = useMakeLists(onClose);
  const { open: onStage } = useStage();
  const keys = useKeys();

  const pages = PAGES.map(({ page, label, icon }): Command => ({
    key: `page ${page}`,
    kind: "page",
    name: label,
    icon,
    words: PAGE_WORDS[page],
    keys: page === "settings" ? keys.all("settings") : undefined,
    run: () => {
      open(page);
    },
  }));
  const settings = SETTINGS_GROUPS.flatMap((group) =>
    group.sections.map(({ id, title, words }): Command => ({
      key: `setting ${id}`,
      kind: "setting",
      name: title,
      icon: "settings",
      line: group.title,
      words: `réglages ${words}`,
      run: () => {
        go({ page: "settings", section: id });
      },
    })),
  );

  const actions: Command[] = [];
  const act = (name: string, icon: IconName, run: () => void, more: Partial<Command> = {}) => {
    actions.push({ key: `action ${name}`, kind: "action", name, icon, run, ...more });
  };
  /** What a key does, with that key. */
  const key = (id: ActionId, name: string, icon: IconName, action: KeyAction, words?: string) => {
    act(
      name,
      icon,
      () => {
        onDo(action);
      },
      { keys: keys.all(id), words },
    );
  };
  if (state) {
    const control = (sent: Extract<KeyAction, { kind: "control" }>["control"]): KeyAction => ({
      kind: "control",
      control: sent,
    });
    if (state.current) {
      key(
        "toggle",
        state.playing ? "Pause" : "Lecture",
        state.playing ? "pause" : "play",
        control({ action: "toggle" }),
        "pause lecture reprendre",
      );
      key("next", "Morceau suivant", "next", control({ action: "next" }));
      key("previous", "Morceau précédent", "previous", control({ action: "previous" }));
      key("fadeOut", "Arrêter en fondu", "sleep", control({ action: "fadeOut" }), "stop");
      key(
        "stopAfter",
        state.stopAfter ? "Ne plus s'arrêter après ce morceau" : "Arrêter après ce morceau",
        "sleep",
        control({ action: "stopAfter", on: !state.stopAfter }),
        "stop",
      );
      key("time", "Aller à un temps du morceau…", "forward", { kind: "time" }, "minute seconde");
    }
    if (state.current && state.current.id > 0) {
      const mine = "Mettre ou retirer le morceau en cours des favoris";
      key("favorite", mine, "heart", { kind: "favorite" }, "cœur aimer");
    }
    key(
      "mute",
      state.muted ? "Remettre le son" : "Couper le son",
      state.muted ? "volume" : "mute",
      control({ action: "mute", muted: !state.muted }),
      "muet silence volume",
    );
    if (canReveal) key("reveal", "Montrer le morceau en cours", "locate", { kind: "reveal" });
    const repeat = nextRepeat(state.repeat);
    key(
      "shuffle",
      state.shuffle ? "Couper la lecture aléatoire" : "Lecture aléatoire",
      "shuffle",
      control({ action: "shuffle", shuffle: !state.shuffle }),
      "mélanger hasard",
    );
    key("repeat", REPEAT_NAMES[repeat], "repeat", control({ action: "repeat", repeat }), "boucle");
    key("open", "Ouvrir des fichiers à lire…", "folder", { kind: "open" });
    key("stage", onStage ? "Quitter la Scène" : "Scène", "stage", { kind: "stage" }, "plein écran");
    act(
      "Mini-lecteur",
      "mini",
      () => {
        openMini().catch(() => {
          // No second window: Kanade stays as it is.
        });
      },
      { words: "petite fenêtre" },
    );
  }
  for (const [id, gesture, name] of [
    ["undo", nextUndo(), "Annuler la dernière action"],
    ["redo", nextRedo(), "Rétablir la dernière action"],
  ] as const) {
    if (!gesture) continue;
    const run = () => {
      onDo({ kind: id });
    };
    act(name, id, run, { keys: keys.all(id), line: gesture.done });
  }
  key("search", "Rechercher dans la musique", "search", { kind: "search" }, "chercher trouver");
  for (const entry of make.groups.flat()) {
    // What the médiathèque's « + » has; a name is asked here.
    const importing = entry.icon === "import";
    act(importing ? "Importer une liste…" : entry.label, entry.icon, entry.run, {
      stays: true,
      keys: entry.icon === "plus" ? keys.all("newPlaylist") : undefined,
      words: "créer playlist M3U règle dossier",
    });
  }
  if (libraries && libraries.length > 0) {
    act("Rescanner les bibliothèques", "libraries", () => void scanAll(libraries), {
      words: "scanner actualiser",
    });
  }
  act(
    "Ajouter une bibliothèque…",
    "plus",
    () => {
      invoke("library_add").catch((e: unknown) => {
        say({ text: messageOf(e), error: true });
      });
    },
    { words: "dossier de musique" },
  );
  key("help", "Liste des raccourcis clavier", "keyboard", { kind: "help" }, "touches aide");
  return { commands: [...pages, ...actions, ...settings], form: make.form };
}

/** An artist or an album: where it leads, the page of one of its tracks. */
interface Music extends Entry {
  kind: "artist" | "album";
  track: number;
}

/** The artists and the albums of the music, made once for a list of tracks. */
function useMusicFound(): Music[] {
  const { tracks } = useTracks();
  const { groupFeaturing } = useListSettings();
  return useMemo(() => {
    const albums = groupAlbums(tracks ?? []);
    return [
      ...groupArtists(albums, groupFeaturing)
        .filter((artist) => !artist.various && !artist.unknown)
        .map((artist): Music => ({
          key: `artist ${artist.key}`,
          kind: "artist",
          name: artist.name,
          icon: "artist",
          line:
            albumCount(artist) > 0
              ? count(albumCount(artist), "album", "albums")
              : count(artist.tracks.length, "morceau", "morceaux"),
          track: artist.tracks[0].id,
        })),
      ...albums
        .filter((album) => !album.noAlbum)
        .map((album): Music => ({
          key: `album ${album.key}`,
          kind: "album",
          name: album.title,
          icon: "album",
          line: album.artist,
          track: album.tracks[0].track.id,
        })),
    ];
  }, [tracks, groupFeaturing]);
}

/** The lists and the libraries: to be opened. */
function useLists(): Command[] {
  const { go } = useNavigation();
  const lists = usePlaylists()?.playlists;
  const { libraries } = useLibraries();
  const of = (key: string, name: string, icon: IconName, line: string, to: Destination) => ({
    key,
    kind: "list" as const,
    name,
    icon,
    line,
    run: () => {
      go(to);
    },
  });
  return [
    ...(lists?.playlists ?? []).map(({ id, name, rule }) =>
      of(`playlist ${String(id)}`, name, rule ? "rule" : "playlists", ruled(rule !== null), {
        page: "playlists",
        list: { kind: "playlist", id },
      }),
    ),
    ...(lists?.folders ?? []).map(({ id, name }) =>
      of(`folder ${String(id)}`, name, "folder", "Groupe de listes", {
        page: "playlists",
        list: { kind: "folder", id },
      }),
    ),
    ...(lists?.auto ?? []).map(({ kind, name }) =>
      of(`auto ${kind}`, name, "playlists", "Liste automatique", {
        page: "playlists",
        list: { kind: "auto", id: kind },
      }),
    ),
    ...(libraries ?? []).map(({ id, name }) =>
      of(`library ${String(id)}`, name, "libraries", "Bibliothèque", {
        page: "tracks",
        library: id,
      }),
    ),
  ];
}

const ruled = (byRule: boolean) => (byRule ? "Liste par règle" : "Liste");

/**
 * Ctrl+K (KAN-214): a page, a setting, something to do, an artist, an album
 * or a list, by a few letters. Nothing typed, all the commands. The field
 * keeps the keyboard: ↑ and ↓ choose, Enter does it.
 */
export function CommandPalette(props: Props) {
  const { onClose } = props;
  const { go } = useNavigation();
  const { leave } = useStage();
  const { map } = useKeys();
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const { commands, form } = useCommands(props);
  const music = useMusicFound();
  const lists = useLists();
  const goTo = useGoTo();
  const words = searchWords(typed);
  const typing = words.length > 0;
  const found = find<Command | Music>(typing ? [...commands, ...music, ...lists] : commands, typed);
  /** In the last place, what is typed looked for in the tracks. */
  const inTracks: Command = {
    key: "tracks",
    kind: "page",
    name: `Chercher « ${typed.trim()} » dans les morceaux`,
    icon: "search",
    run: () => {
      // With filters of its own, none: those left on the page would hide some.
      go({ page: "tracks", query: typed.trim(), filters: NO_FILTERS });
    },
  };
  const groups: { kind: Kind | null; entries: (Command | Music)[] }[] = typing
    ? [...found, { kind: null, entries: [inTracks] }]
    : found;
  const all = groups.flatMap(({ entries }) => entries);
  const chosen = all[Math.min(at, all.length - 1)];
  const optionId = (entry: Command | Music) => `${id}-${String(all.indexOf(entry))}`;

  function choose(entry: Command | Music) {
    const stays = "stays" in entry;
    // First the window gives the keyboard back: what is done may take it.
    if (!stays) flushSync(onClose);
    const run = () => {
      if ("run" in entry) entry.run();
      else goTo.open(entry.kind, entry.track, entry.kind === "artist" ? entry.name : undefined);
    };
    // What leads to a page leaves the Scène, which hides them all.
    if (stays || entry.kind !== "action") leave(run);
    else run();
  }

  function move(next: number) {
    const to = (next + all.length) % all.length;
    setAt(to);
    document.getElementById(optionId(all[to]))?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: KeyboardEvent) {
    const now = all.indexOf(chosen);
    if (event.key === "ArrowDown") move(now + 1);
    else if (event.key === "ArrowUp") move(now - 1);
    else if (event.key === "Enter") choose(chosen);
    else if (keyAction(event.nativeEvent, "text", null, false, map)?.kind === "palette") onClose();
    else return;
    event.preventDefault();
  }

  return (
    <Dialog
      title="Palette de commandes"
      className={form ? "palette palette-asks" : "palette"}
      step={form ? "form" : "list"}
      onClose={onClose}
    >
      {form ? (
        <div className="palette-form">{form}</div>
      ) : (
        <>
          <label className="palette-field">
            <Icon name="search" />
            <span className="sr-only">Aller à une page, un réglage…</span>
            <input
              data-first
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={optionId(chosen)}
              aria-autocomplete="list"
              placeholder="Page, réglage, action, artiste, album, liste…"
              spellCheck={false}
              value={typed}
              onKeyDown={onKeyDown}
              onChange={(event) => {
                setTyped(event.target.value);
                setAt(0);
                (list.current as HTMLElement).scrollTop = 0;
              }}
            />
          </label>
          <div
            ref={list}
            id={`${id}-list`}
            className="palette-list"
            role="listbox"
            aria-label="Trouvés"
            tabIndex={-1}
          >
            {groups.map(({ kind, entries }) => (
              <div
                key={kind ?? "tracks"}
                role="group"
                aria-label={kind ? KIND_TITLES[kind] : "Morceaux"}
                className="palette-group"
              >
                {kind && (
                  <p className="palette-kind" aria-hidden="true">
                    {KIND_TITLES[kind]}
                  </p>
                )}
                {entries.map((entry) => (
                  // eslint-disable-next-line jsx-a11y-x/click-events-have-key-events -- its keys are the field's, which keeps the focus
                  <div
                    key={entry.key}
                    id={optionId(entry)}
                    role="option"
                    aria-selected={entry === chosen}
                    tabIndex={-1}
                    className={`menu-entry palette-entry${entry === chosen ? " focused" : ""}`}
                    onMouseMove={() => {
                      setAt(all.indexOf(entry));
                    }}
                    onMouseDown={(event) => {
                      // The field keeps the focus.
                      event.preventDefault();
                    }}
                    onClick={() => {
                      choose(entry);
                    }}
                  >
                    <Icon name={entry.icon} />
                    <span className="palette-name">
                      {kind ? <Marked text={entry.name} words={words} /> : entry.name}
                    </span>
                    {entry.line && <span className="palette-line">{entry.line}</span>}
                    {"keys" in entry && <kbd>{entry.keys}</kbd>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}
