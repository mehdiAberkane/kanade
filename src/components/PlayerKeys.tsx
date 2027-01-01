import { useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { clock, useAudio } from "../lib/audio";
import { askJump } from "../lib/jump";
import { askRename } from "../lib/playlists";
import {
  focusOf,
  HOTKEY_SEARCH,
  keyAction,
  parseTime,
  LIST_KEYS,
  shortcutsOf,
  windowOpen,
  type KeyAction,
  type Shortcut,
} from "../lib/keys";
import { goToSearch, useNavigation } from "../lib/navigation";
import { playerRefused } from "../lib/notices";
import { useGoTo } from "../lib/reveal";
import { useStage } from "../lib/stage";
import { switchTimeShown } from "../lib/timeShown";
import { doAgain, takeBack } from "../lib/undo";
import { useTauriEvents } from "../lib/useLibraries";
import { useKeys } from "../lib/useKeys";
import { useOpenLibrary } from "../lib/useModules";
import { useBuiltinChosen } from "../lib/usePlayer";
import { CommandPalette } from "./CommandPalette";
import { Dialog, DialogActions } from "./Dialog";
import { SettingsLinks } from "./SettingsLinks";
import { askFavorite } from "../lib/favorite";
import { usePlaylists } from "../lib/usePlaylists";
import { useMakeLists } from "./MakeLists";

/**
 * The keys of the window (KAN-75), anywhere in it but in a text field or an
 * open window: Winamp's, or those the user chose (KAN-216, lib/useKeys.ts).
 * F1 lists them; Ctrl+J asks a time to go to; Ctrl+K opens
 * the palette of commands. Ctrl+Alt+J, from any program (hotkeys.rs), comes
 * to the search.
 */
export function PlayerKeys() {
  const { state, control } = useAudio(playerRefused);
  const builtin = useBuiltinChosen();
  const { map } = useKeys();
  const navigation = useNavigation();
  const { showPlaying } = useGoTo();
  const openLibrary = useOpenLibrary();
  // On the Scène (KAN-158), what looks for a track goes back to the page.
  const { open: onStage, toggle: toggleStage, leave: leaveStage } = useStage();
  const canMakeLists = (usePlaylists()?.playlists ?? null) !== null;
  const [shown, setShown] = useState<"help" | "time" | "palette" | "newPlaylist" | null>(null);

  const run = useCallback(
    (action: KeyAction) => {
      switch (action.kind) {
        case "control":
          control(action.control);
          break;
        case "search":
          leaveStage(() => {
            goToSearch(navigation);
          });
          break;
        case "stage":
          toggleStage();
          break;
        case "held":
          break;
        case "jump":
          // It moves in the list shown: the Scène has none.
          if (onStage) break;
          // Its block first, folded or hidden (KAN-157): the list opens a
          // field that takes the focus at once.
          flushSync(openLibrary);
          askJump();
          break;
        case "rename":
          // Nothing to rename on the Scène, which hides the page.
          if (!onStage) askRename();
          break;
        case "newPlaylist":
          if (!canMakeLists) break;
          leaveStage(() => {
            setShown("newPlaylist");
          });
          break;
        case "settings":
          leaveStage(() => {
            navigation.open("settings");
          });
          break;
        case "favorite":
          askFavorite();
          break;
        case "open":
          // The picker opens on the Rust side; the files chosen are told
          // as files opened from the Explorer (DropZone).
          invoke("files_open").catch(() => {
            // No database: no player, as the window already says.
          });
          break;
        case "clock":
          switchTimeShown();
          break;
        case "undo":
          void takeBack();
          break;
        case "redo":
          void doAgain();
          break;
        case "reveal":
          leaveStage(() => showPlaying?.());
          break;
        case "time":
        case "help":
        case "palette":
          setShown(action.kind);
          break;
      }
    },
    [control, navigation, showPlaying, openLibrary, onStage, toggleStage, leaveStage, canMakeLists],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A list's own arrows, or an editor's keys, are theirs.
      if (event.defaultPrevented || windowOpen()) return;
      const action = keyAction(event, focusOf(event.target), state, builtin, map);
      if (!action) return;
      event.preventDefault();
      run(action);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [state, builtin, map, run]);

  useTauriEvents(
    useCallback(
      () => [
        listen(HOTKEY_SEARCH, () => {
          leaveStage(() => {
            goToSearch(navigation);
          });
        }),
      ],
      [navigation, leaveStage],
    ),
  );

  const close = useCallback(() => {
    setShown(null);
  }, []);
  if (shown === "help") return <ShortcutsWindow onClose={close} />;
  if (shown === "newPlaylist") return <NewPlaylistWindow onClose={close} />;
  if (shown === "palette") {
    return (
      <CommandPalette
        state={builtin ? state : null}
        canReveal={showPlaying !== null}
        onDo={run}
        onClose={close}
      />
    );
  }
  if (shown === "time" && state?.current) {
    return (
      <TimeWindow
        durationMs={state.current.durationMs}
        onGo={(ms) => {
          control({ action: "seek", ms });
          close();
        }}
        onClose={close}
      />
    );
  }
  return null;
}

/** Ctrl+N (KAN-182): the name of a new playlist, which then opens. */
function NewPlaylistWindow({ onClose }: { onClose: () => void }) {
  const { form } = useMakeLists(onClose, "playlist");
  return (
    <Dialog title="Nouvelle liste" onClose={onClose}>
      {form}
    </Dialog>
  );
}

/** What the keys do, and the keys, as a table. */
export function ShortcutTable({ shortcuts, label }: { shortcuts: Shortcut[]; label: string }) {
  return (
    <table className="shortcut-table" aria-label={label}>
      <tbody>
        {shortcuts.map((s) => (
          <tr key={s.does}>
            <th scope="row">{s.does}</th>
            <td>
              <span className="key-list">
                {s.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** F1: the keys of the window, those in use. */
function ShortcutsWindow({ onClose }: { onClose: () => void }) {
  const { map } = useKeys();
  const answering = shortcutsOf(map).filter((s) => s.keys.length > 0);
  return (
    <Dialog title="Raccourcis clavier" className="shortcuts-window" onClose={onClose}>
      <p className="hint">
        <SettingsLinks onGo={onClose}>
          {"Partout dans la fenêtre, hors d'un champ de texte ; les touches du lecteur vont au " +
            "lecteur intégré. Elles se changent dans Réglages › Raccourcis clavier."}
        </SettingsLinks>
      </p>
      <div className="shortcuts-scroll">
        <h3>Lecteur et fenêtre</h3>
        <ShortcutTable shortcuts={answering} label="Raccourcis de la fenêtre" />
        <h3>Listes et navigation</h3>
        <ShortcutTable shortcuts={LIST_KEYS} label="Raccourcis des listes" />
      </div>
      <DialogActions action={{ text: "Fermer", onClick: onClose }} />
    </Dialog>
  );
}

/** Ctrl+J: a time of the track playing to go to. */
function TimeWindow({
  durationMs,
  onGo,
  onClose,
}: {
  /** Null when its length is not known: any time goes. */
  durationMs: number | null;
  onGo: (ms: number) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const ms = parseTime(text);
  const tooFar = ms !== null && durationMs !== null && ms >= durationMs;
  let problem: string | null = null;
  if (text.trim() !== "" && ms === null) {
    problem = "Un temps comme 1:23, ou un nombre de secondes.";
  } else if (tooFar) {
    problem = `Le morceau dure ${clock(durationMs)}.`;
  }
  return (
    <Dialog title="Aller à un temps" className="time-window" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ms !== null && !tooFar) onGo(ms);
        }}
      >
        <label className="time-field">
          Temps
          <input
            data-first
            value={text}
            placeholder="1:23"
            inputMode="numeric"
            aria-invalid={problem !== null}
            aria-describedby="time-hint"
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
        </label>
        <p id="time-hint" className={problem ? "status status-error" : "hint"}>
          {problem ??
            (durationMs === null ? "Durée inconnue." : `Le morceau dure ${clock(durationMs)}.`)}
        </p>
        <DialogActions
          cancel={{ text: "Annuler", onClick: onClose }}
          action={{ text: "Aller", disabled: ms === null || tooFar }}
        />
      </form>
    </Dialog>
  );
}
