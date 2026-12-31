import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { clock, useAudio } from "../lib/audio";
import { askJump } from "../lib/jump";
import {
  focusOf,
  HOTKEY_SEARCH,
  keyAction,
  parseTime,
  SHORTCUTS,
  windowOpen,
  type Shortcut,
} from "../lib/keys";
import { goToSearch, useNavigation } from "../lib/navigation";
import { useGoTo } from "../lib/reveal";
import { useStage } from "../lib/stage";
import { switchTimeShown } from "../lib/timeShown";
import { useTauriEvents } from "../lib/useLibraries";
import { useOpenLibrary } from "../lib/useModules";
import { useBuiltinChosen } from "../lib/usePlayer";
import { SettingsLinks } from "./SettingsLinks";

/**
 * The built-in player's keys, Winamp's (KAN-75), anywhere in the window but
 * in a text field or an open window: Z, X, C, V, B, the arrows, the keypad…
 * (lib/keys.ts). F1 lists them; Ctrl+J asks a time to go to. Ctrl+Alt+J,
 * from any program (hotkeys.rs), comes to the search.
 */
export function PlayerKeys() {
  const { state, control } = useAudio();
  const builtin = useBuiltinChosen();
  const navigation = useNavigation();
  const { showPlaying } = useGoTo();
  const openLibrary = useOpenLibrary();
  // On the Scène (KAN-158), what looks for a track goes back to the page.
  const { open: onStage, toggle: toggleStage, leave: leaveStage } = useStage();
  const [shown, setShown] = useState<"help" | "time" | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A list's own arrows, or an editor's keys, are theirs.
      if (event.defaultPrevented || windowOpen()) return;
      const action = keyAction(event, focusOf(event.target), state, builtin);
      if (!action) return;
      event.preventDefault();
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
        case "reveal":
          leaveStage(() => showPlaying?.());
          break;
        case "time":
        case "help":
          setShown(action.kind);
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [
    state,
    builtin,
    control,
    navigation,
    showPlaying,
    openLibrary,
    onStage,
    toggleStage,
    leaveStage,
  ]);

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

/** The keys and what they do, as a table. */
export function ShortcutTable({ shortcuts, label }: { shortcuts: Shortcut[]; label: string }) {
  return (
    <table className="shortcut-table" aria-label={label}>
      <tbody>
        {shortcuts.map((s) => (
          <tr key={s.keys}>
            <th scope="row">
              <kbd>{s.keys}</kbd>
            </th>
            <td>{s.does}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Focus inside the window, then back where it was; Escape closes it, Tab
 * stays inside. Captured: before the page's own Escape (an album's
 * « back »), which then sees it handled.
 */
function useWindowKeys(dialog: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      before?.focus();
    };
  }, [dialog]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      // The one window open: the keys of the page wait (windowOpen).
      const items = [
        ...document.querySelectorAll<HTMLElement>(
          '[aria-modal="true"] input, [aria-modal="true"] button:not(:disabled)',
        ),
      ];
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      items[at === -1 ? 0 : (at + step + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [dialog, onClose]);
}

/** F1: the keys of the window. */
function ShortcutsWindow({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  useWindowKeys(dialog, onClose);
  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog shortcuts-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
      >
        <h2 id="shortcuts-title">Raccourcis clavier</h2>
        <p className="hint">
          <SettingsLinks onGo={onClose}>
            {"Ceux de Winamp, pour le lecteur intégré, partout hors d'un champ de texte. Les " +
              "raccourcis globaux se règlent dans Réglages › Raccourcis clavier."}
          </SettingsLinks>
        </p>
        <div className="shortcuts-scroll">
          <ShortcutTable shortcuts={SHORTCUTS} label="Raccourcis de la fenêtre" />
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn" data-first onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </div>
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
  const dialog = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  useWindowKeys(dialog, onClose);
  const ms = parseTime(text);
  const tooFar = ms !== null && durationMs !== null && ms >= durationMs;
  let problem: string | null = null;
  if (text.trim() !== "" && ms === null) {
    problem = "Un temps comme 1:23, ou un nombre de secondes.";
  } else if (tooFar) {
    problem = `Le morceau dure ${clock(durationMs)}.`;
  }
  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog time-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="time-title"
      >
        <h2 id="time-title">Aller à un temps</h2>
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
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className="btn btn-primary" disabled={ms === null || tooFar}>
              Aller
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
