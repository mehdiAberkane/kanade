// The built-in player's keys, Winamp's (KAN-75): what a key pressed in the
// window does, and the lists F1 and Réglages show. Letters go by
// their label (`key`, as Winamp's), the keypad by its place (`code`):
// whatever Num Lock says, and apart from the digits of the main keys, which
// rate the tracks (KAN-32).
import { joinWords } from "./backup";
import { nextRepeat, type Control, type PlayerState } from "./audio";

/** Ctrl+Alt+J from any program (hotkeys.rs): the window's search. */
export const HOTKEY_SEARCH = "hotkey-search";

/** What a key does. */
export type KeyAction =
  | { kind: "control"; control: Control }
  /** J and Ctrl+F: the music's search. */
  | { kind: "search" }
  /** « / »: a row of the list, by its first letters (KAN-115). */
  | { kind: "jump" }
  /** Ctrl+Z, Ctrl+Maj+Z: the last gesture undone, done again (KAN-215). */
  | { kind: "undo" }
  | { kind: "redo" }
  /** Ctrl+K: the palette of commands (KAN-214). */
  | { kind: "palette" }
  /** F2: the playlist or the folder of them shown, renamed (KAN-186). */
  | { kind: "rename" }
  /** L: audio files chosen in Windows' picker, played at once. */
  | { kind: "open" }
  /** Ctrl+J: a time of the track to go to. */
  | { kind: "time" }
  /** Ctrl+T: the time left, or the track's length. */
  | { kind: "clock" }
  /** F1: the list of the keys. */
  | { kind: "help" }
  /** F11: the Scène, the music over the whole screen (KAN-158). */
  | { kind: "stage" }
  /** Space still held after it paused or resumed: no page scrolls under it. */
  | { kind: "held" }
  /** Maj+J: the track playing, in the list it is played from (KAN-93). */
  | { kind: "reveal" };

/** A key pressed, as its event says it. */
export interface Press {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat: boolean;
}

/**
 * Where the focus is: a text field takes every key, a slider its arrows, a
 * list its ↑ and ↓, a button Space, and a button of a list (a tab, a radio,
 * a header) both.
 */
export type Focus = "text" | "slider" | "list" | "button" | "choice" | "other";

const VOLUME_STEP = 0.05;
const SEEK_MS = 5000;
/** The keypad's 1 and 3 go this many tracks back or on. */
const JUMP_TRACKS = 10;

const TEXT_FIELD =
  'textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
  "input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button])" +
  ":not([type=submit]):not([type=reset]):not([type=color]):not([type=file])";
const SLIDER = 'input[type=range], [role="slider"]';
const LIST =
  '[role="grid"], [role="listbox"], [role="tree"], [role="tablist"], [role="radiogroup"], ' +
  "input[type=radio]";

/** What Space presses. */
const BUTTON =
  'button, summary, a[href], [role="button"], [role="separator"], ' +
  "input:not([type=range]), [role=tab], [role=checkbox], [role=switch], [role=radio]";

/** Where the focus of a key pressed is. */
export function focusOf(target: EventTarget | null): Focus {
  if (!(target instanceof Element)) return "other";
  if (target.closest(TEXT_FIELD)) return "text";
  if (target.closest(SLIDER)) return "slider";
  const button = target.closest(BUTTON) !== null;
  if (target.closest(LIST)) return button ? "choice" : "list";
  return button ? "button" : "other";
}

/**
 * Whether a window (an editor, a dialog) or a menu is open: it keeps its
 * keys. The player's queue panel does not.
 */
export function windowOpen(): boolean {
  return document.querySelector('[aria-modal="true"], [role="menu"]') !== null;
}

const control = (sent: Control): KeyAction => ({ kind: "control", control: sent });

/** The keys that move on while held: back and forth, the volume. */
function held(press: Press, focus: Focus, state: PlayerState): KeyAction | null {
  const arrows = focus !== "slider";
  const upDown = arrows && focus !== "list" && focus !== "choice";
  const step = (by: number) =>
    control({ action: "volume", volume: Math.min(1, Math.max(0, round(state.volume + by))) });
  const seek = (ms: number) => (state.current ? control({ action: "seekBy", ms }) : null);
  if (press.code === "Numpad7" || (arrows && press.key === "ArrowLeft")) return seek(-SEEK_MS);
  if (press.code === "Numpad9" || (arrows && press.key === "ArrowRight")) return seek(SEEK_MS);
  if (press.code === "Numpad8" || (upDown && press.key === "ArrowUp")) return step(VOLUME_STEP);
  if (press.code === "Numpad2" || (upDown && press.key === "ArrowDown")) return step(-VOLUME_STEP);
  return null;
}

/** The volume to the hundredth: 0.05 steps add up to 1, not 1.0000001. */
const round = (volume: number) => Math.round(volume * 100) / 100;

/** The keypad's 1 and 3: ten tracks back or on, within the queue. */
function jump(state: PlayerState, by: number): KeyAction | null {
  if (state.at === null) return null;
  const position = Math.min(state.queueLength - 1, Math.max(0, state.at + by));
  return position === state.at ? null : control({ action: "jump", position });
}

/** Space (KAN-180): the pause of every player, but where it is a control's. */
function space(press: Press, focus: Focus, state: PlayerState): KeyAction | null {
  if (!state.current || (focus !== "other" && focus !== "list")) return null;
  return press.repeat ? { kind: "held" } : control({ action: "toggle" });
}

/** The keys pressed once: a held key does not toggle again and again. */
function once(press: Press, state: PlayerState): KeyAction | null {
  const letter = press.key.toLowerCase();
  const pad = press.code.startsWith("Numpad") ? press.code.slice(6) : null;
  if (letter === "z" || pad === "4") return control({ action: "previous" });
  if (letter === "x" || pad === "5") return control({ action: "play" });
  if (letter === "b" || pad === "6") return control({ action: "next" });
  if (letter === "l" || pad === "0") return { kind: "open" };
  if (pad === "1") return jump(state, -JUMP_TRACKS);
  if (pad === "3") return jump(state, JUMP_TRACKS);
  if (letter === "c") return state.current ? control({ action: "toggle" }) : null;
  if (letter === "v") return control({ action: "stop" });
  if (letter === "s") return control({ action: "shuffle", shuffle: !state.shuffle });
  if (letter === "r") return control({ action: "repeat", repeat: nextRepeat(state.repeat) });
  return null;
}

/**
 * What a key pressed in the window does; nothing for one that is not the
 * player's. `builtin`: Kanade's own player is the one chosen; with another
 * (« Lire avec VLC »), only the search, « / » and the lists answer.
 */
export function keyAction(
  press: Press,
  focus: Focus,
  state: PlayerState | null,
  builtin: boolean,
): KeyAction | null {
  const ctrl = press.ctrlKey || press.metaKey;
  // Alt+← and Alt+→ are the history's (App).
  if (press.altKey) return null;
  const letter = press.key.toLowerCase();
  if (press.key === "F1" && !ctrl && !press.shiftKey) return { kind: "help" };
  if (press.key === "F11" && !ctrl && !press.shiftKey) {
    return builtin && !press.repeat ? { kind: "stage" } : null;
  }
  // Ctrl+F and Ctrl+K from anywhere, a field included.
  if (ctrl && !press.shiftKey && letter === "f") return { kind: "search" };
  if (ctrl && !press.shiftKey && letter === "k") return { kind: "palette" };
  if (focus === "text") return null;
  if (press.key === "F2" && !ctrl && !press.shiftKey) return { kind: "rename" };
  if (ctrl) {
    // A field has its own, above.
    if (press.repeat) return null;
    if (letter === "z") return { kind: press.shiftKey ? "redo" : "undo" };
    if (press.shiftKey) return null;
    if (letter === "y") return { kind: "redo" };
    if (letter === "t") return { kind: "clock" };
    if (letter === "j" && builtin && state?.current) return { kind: "time" };
    if (letter === "v" && builtin && state)
      return control({ action: "stopAfter", on: !state.stopAfter });
    return null;
  }
  if (letter === "j" && !press.shiftKey) return { kind: "search" };
  // By its label: with Shift on an AZERTY keyboard, or the keypad's.
  if (press.key === "/") return { kind: "jump" };
  if (!builtin || !state) return null;
  if (press.shiftKey) {
    if (press.repeat) return null;
    if (letter === "v") return control({ action: "fadeOut" });
    // A track of the libraries: one played in passing is in no list.
    return letter === "j" && (state.current?.id ?? 0) > 0 ? { kind: "reveal" } : null;
  }
  if (press.key === " ") return space(press, focus, state);
  return held(press, focus, state) ?? (press.repeat ? null : once(press, state));
}

/** A key of the list, and what it does. */
export interface Shortcut {
  keys: string;
  does: string;
}

/** The keys of the window, as F1 and Réglages list them. */
export const SHORTCUTS = [
  { id: "toggle", keys: "Espace · C", does: "Pause, reprise" },
  { id: "play", keys: "X · pavé 5", does: "Lecture (reprend au début si déjà en lecture)" },
  { id: "stop", keys: "V", does: "Stop" },
  { id: "fadeOut", keys: "Maj+V", does: "Arrêt en fondu" },
  { id: "stopAfter", keys: "Ctrl+V", does: "Arrêt après ce morceau" },
  { id: "previous", keys: "Z · pavé 4", does: "Morceau précédent" },
  { id: "next", keys: "B · pavé 6", does: "Morceau suivant" },
  { id: "tenTracks", keys: "Pavé 1 · pavé 3", does: "10 morceaux en arrière, en avant" },
  { id: "seek", keys: "← → · pavé 7 · pavé 9", does: "Reculer, avancer de 5 secondes" },
  { id: "volume", keys: "↑ ↓ · pavé 8 · pavé 2", does: "Volume plus fort, moins fort" },
  { id: "shuffle", keys: "S", does: "Lecture aléatoire" },
  { id: "repeat", keys: "R", does: "Répéter : la file, le morceau, non" },
  { id: "open", keys: "L · pavé 0", does: "Ouvrir des fichiers à lire" },
  {
    id: "palette",
    keys: "Ctrl+K",
    does: "Aller à une page, un réglage, une action, un artiste, un album, une liste",
  },
  { id: "undo", keys: "Ctrl+Z", does: "Annuler la dernière action" },
  { id: "redo", keys: "Ctrl+Maj+Z · Ctrl+Y", does: "Rétablir ce qui vient d'être annulé" },
  { id: "search", keys: "J · Ctrl+F", does: "Aller à un morceau : la recherche" },
  { id: "jump", keys: "/", does: "Aller à une ligne de la liste, par ses premières lettres" },
  {
    id: "reveal",
    keys: "Maj+J",
    does: "Montrer le morceau en cours, dans la liste d'où il est lu",
  },
  { id: "time", keys: "Ctrl+J", does: "Aller à un temps du morceau" },
  { id: "clock", keys: "Ctrl+T", does: "Temps restant ou durée du morceau" },
  { id: "stage", keys: "F11", does: "Scène : la musique en plein écran, et retour" },
  {
    id: "choose",
    keys: "Ctrl+Espace",
    does: "Choisir ou laisser la ligne sous le clavier, dans une liste",
  },
  {
    id: "playGroup",
    keys: "Ctrl+Entrée",
    does: "Lire l'album, l'artiste, le genre ou le dossier sous le clavier, sans l'ouvrir",
  },
  { id: "rename", keys: "F2", does: "Renommer la liste ou le groupe de listes ouvert" },
  { id: "rate", keys: "0 à 5", does: "Noter la sélection (chiffres au-dessus des lettres)" },
  { id: "help", keys: "F1", does: "Cette liste" },
] as const satisfies (Shortcut & { id: string })[];

/** What a key does, by its name: the same in the lists and in the palette. */
export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

/** The keys of `id`, as F1 lists them. */
export const keysOf = (id: ShortcutId): string =>
  (SHORTCUTS.find((s) => s.id === id) as Shortcut).keys;

/** A global hotkey, as hotkeys.rs names it. */
export type Hotkey =
  | "play"
  | "pause"
  | "stop"
  | "previous"
  | "next"
  | "louder"
  | "quieter"
  | "back"
  | "forward"
  | "search"
  | "open";

/** The global hotkeys and what they say (KAN-75, hotkeys.rs). */
export interface HotkeysState {
  on: boolean;
  /** Those another program holds: Kanade leaves them to it. */
  refused: Hotkey[];
}

/** The keys anywhere in Windows, Winamp 5's, in hotkeys.rs's order. */
export const GLOBAL_SHORTCUTS: (Shortcut & { hotkey: Hotkey })[] = [
  { hotkey: "play", keys: "Ctrl+Alt+Inser", does: "Lecture" },
  { hotkey: "pause", keys: "Ctrl+Alt+Origine", does: "Pause, reprise" },
  { hotkey: "stop", keys: "Ctrl+Alt+Fin", does: "Stop" },
  { hotkey: "previous", keys: "Ctrl+Alt+Page préc.", does: "Morceau précédent" },
  { hotkey: "next", keys: "Ctrl+Alt+Page suiv.", does: "Morceau suivant" },
  { hotkey: "louder", keys: "Ctrl+Alt+↑", does: "Volume plus fort" },
  { hotkey: "quieter", keys: "Ctrl+Alt+↓", does: "Volume moins fort" },
  { hotkey: "back", keys: "Ctrl+Alt+←", does: "Reculer de 5 secondes" },
  { hotkey: "forward", keys: "Ctrl+Alt+→", does: "Avancer de 5 secondes" },
  { hotkey: "search", keys: "Ctrl+Alt+J", does: "Aller à un morceau" },
  { hotkey: "open", keys: "Ctrl+Alt+L", does: "Ouvrir des fichiers à lire" },
];

/** What to say of the keys another program holds; nothing when none. */
export function refusedText(refused: Hotkey[]): string | null {
  const keys = GLOBAL_SHORTCUTS.filter((s) => refused.includes(s.hotkey)).map((s) => s.keys);
  if (keys.length === 0) return null;
  return keys.length === 1
    ? `${keys[0]} est déjà pris par un autre programme : Kanade le lui laisse.`
    : `${joinWords(keys)} sont déjà pris par un autre programme : Kanade les leur laisse.`;
}

/**
 * A time typed for Ctrl+J, in milliseconds: « 83 » seconds, « 1:23 », or
 * « 1:02:03 » past an hour; null for anything else.
 */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  const numbers = parts.map(Number);
  // After the first, minutes and seconds stay under 60.
  if (numbers.slice(1).some((n) => n >= 60)) return null;
  return numbers.reduce((total, n) => total * 60 + n, 0) * 1000;
}
