// The keys of the window (KAN-75): what each one does, and the lists F1 and
// Réglages show. The actions are here, with the keys two ready-made sets give
// them; those in use, which the user may change (KAN-216), are a `KeyMap`.
import { joinWords } from "./backup";
import { nextRepeat, type Control, type PlayerState } from "./audio";
import { comboOf, comboText, isCombo, keyIn, withCtrl, type Combo, type Press } from "./combos";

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
  /** Ctrl+N: the name of a new playlist (KAN-182). */
  | { kind: "newPlaylist" }
  /** F: the heart of the track playing, where no list has the key (KAN-182). */
  | { kind: "favorite" }
  /** Ctrl+,: Réglages (KAN-182). */
  | { kind: "settings" }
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
  /** A key of Kanade's with nothing (more) to do: kept from the page under it. */
  | { kind: "held" }
  /** Maj+J: the track playing, in the list it is played from (KAN-93). */
  | { kind: "reveal" };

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

/** The volume to the hundredth: 0.05 steps add up to 1, not 1.0000001. */
const round = (volume: number) => Math.round(volume * 100) / 100;

const louder = (state: PlayerState, by: number) =>
  control({ action: "volume", volume: Math.min(1, Math.max(0, round(state.volume + by))) });

const seek = (state: PlayerState, ms: number) => state.current && control({ action: "seekBy", ms });

/** The keypad's 1 and 3: ten tracks back or on, within the queue. */
function jump(state: PlayerState, by: number): KeyAction | null {
  if (state.at === null) return null;
  const position = Math.min(state.queueLength - 1, Math.max(0, state.at + by));
  return position === state.at ? null : control({ action: "jump", position });
}

/** An action a key may be given. */
interface Action {
  id: string;
  does: string;
  /** Its keys in the set « Winamp », the one Kanade comes with. */
  winamp: readonly Combo[];
  /** Its keys in the set « Courant », those of most players; Winamp's when left out. */
  usual?: readonly Combo[];
}

/** The actions, as F1 and Réglages list them. */
const ACTIONS = [
  { id: "toggle", does: "Pause, reprise", winamp: ["space", "c"], usual: ["space"] },
  {
    id: "play",
    does: "Lecture (reprend au début si déjà en lecture)",
    winamp: ["x", "pad5"],
    usual: ["pad5"],
  },
  { id: "stop", does: "Stop", winamp: ["v"], usual: ["ctrl+."] },
  { id: "fadeOut", does: "Arrêt en fondu", winamp: ["shift+v"], usual: [] },
  { id: "stopAfter", does: "Arrêt après ce morceau", winamp: ["ctrl+v"], usual: [] },
  {
    id: "previous",
    does: "Morceau précédent",
    winamp: ["z", "pad4"],
    usual: ["ctrl+arrowleft", "pad4"],
  },
  {
    id: "next",
    does: "Morceau suivant",
    winamp: ["b", "pad6"],
    usual: ["ctrl+arrowright", "pad6"],
  },
  { id: "tenBack", does: "10 morceaux en arrière", winamp: ["pad1"] },
  { id: "tenOn", does: "10 morceaux en avant", winamp: ["pad3"] },
  { id: "back", does: "Reculer de 5 secondes", winamp: ["arrowleft", "pad7"] },
  { id: "forward", does: "Avancer de 5 secondes", winamp: ["arrowright", "pad9"] },
  {
    id: "louder",
    does: "Volume plus fort",
    // With Ctrl, from a list too, which has the arrow alone.
    winamp: ["arrowup", "ctrl+arrowup", "pad8"],
  },
  {
    id: "quieter",
    does: "Volume moins fort",
    winamp: ["arrowdown", "ctrl+arrowdown", "pad2"],
  },
  { id: "mute", does: "Couper ou remettre le son", winamp: ["m"] },
  { id: "shuffle", does: "Lecture aléatoire", winamp: ["s"], usual: ["ctrl+s"] },
  {
    id: "repeat",
    does: "Répéter : la file, le morceau, non",
    winamp: ["r"],
    usual: ["ctrl+r"],
  },
  {
    id: "open",
    does: "Ouvrir des fichiers à lire",
    winamp: ["l", "pad0"],
    usual: ["ctrl+o", "pad0"],
  },
  {
    id: "palette",
    does: "Aller à une page, un réglage, une action, un artiste, un album, une liste",
    winamp: ["ctrl+k"],
  },
  { id: "undo", does: "Annuler la dernière action", winamp: ["ctrl+z"] },
  {
    id: "redo",
    does: "Rétablir ce qui vient d'être annulé",
    winamp: ["ctrl+shift+z", "ctrl+y"],
  },
  {
    id: "search",
    does: "Aller à un morceau : la recherche",
    winamp: ["j", "ctrl+f"],
    usual: ["ctrl+f"],
  },
  {
    id: "jump",
    does: "Aller à une ligne de la liste, par ses premières lettres",
    winamp: ["/"],
  },
  {
    id: "reveal",
    does: "Montrer le morceau en cours, dans la liste d'où il est lu",
    winamp: ["shift+j"],
    usual: ["ctrl+l"],
  },
  {
    id: "favorite",
    does: "Favori : la sélection d'une liste, sinon le morceau en cours",
    winamp: ["f"],
  },
  { id: "time", does: "Aller à un temps du morceau", winamp: ["ctrl+j"] },
  { id: "clock", does: "Temps restant ou durée du morceau", winamp: ["ctrl+t"] },
  { id: "stage", does: "Scène : la musique en plein écran, et retour", winamp: ["f11"] },
  { id: "rename", does: "Renommer la liste ou le groupe de listes ouvert", winamp: ["f2"] },
  { id: "newPlaylist", does: "Nouvelle liste de lecture", winamp: ["ctrl+n"] },
  { id: "settings", does: "Réglages", winamp: ["ctrl+,"] },
  { id: "help", does: "Cette liste", winamp: ["f1"] },
] as const satisfies readonly Action[];

export type ActionId = (typeof ACTIONS)[number]["id"];

/** The keys of each action; no key is twice in it. */
export type KeyMap = Record<ActionId, readonly Combo[]>;

/** The keys that differ from Winamp's, as Kanade keeps them (`Settings`). */
export type ChangedKeys = Partial<Record<string, string[]>>;

/** The ready-made sets. */
export const KEY_SETS = [
  {
    id: "winamp",
    label: "Winamp",
    detail: "Des lettres seules : X, C, V, B, Z… Celui de départ.",
  },
  {
    id: "usual",
    label: "Courant",
    detail: "Comme la plupart des lecteurs : Espace, Ctrl+→, Ctrl+←, Ctrl+S…",
  },
] as const;
export type KeySet = (typeof KEY_SETS)[number]["id"];

const mapBy = (keys: (action: Action) => readonly Combo[]): KeyMap =>
  Object.fromEntries(ACTIONS.map((a: Action) => [a.id, keys(a)])) as KeyMap;

/** The keys of each ready-made set. */
export const SETS: Record<KeySet, KeyMap> = {
  winamp: mapBy((a) => a.winamp),
  usual: mapBy((a) => a.usual ?? a.winamp),
};

const same = (a: readonly Combo[], b: readonly Combo[]) => a.join(" ") === b.join(" ");

/** The ready-made set these keys are, if they are one. */
export const setIn = (map: KeyMap): KeySet | null =>
  KEY_SETS.find(({ id }) => ACTIONS.every((a) => same(map[a.id], SETS[id][a.id])))?.id ?? null;

/** An action has this many keys at most. */
export const MOST_KEYS = 4;

/**
 * The keys in use from those kept. Read from the disk: what is not a key is
 * left out, and a key is given once, the user's choice before the set's.
 */
export function mapOf(changed: unknown): KeyMap {
  const kept = (typeof changed === "object" && changed !== null ? changed : {}) as ChangedKeys;
  const given = new Set<Combo>();
  const free = (keys: readonly unknown[]) =>
    keys.filter((key): key is Combo => {
      if (!isCombo(key) || given.has(key)) return false;
      given.add(key);
      return true;
    });
  const chosen = new Map<string, Combo[]>(
    ACTIONS.flatMap(({ id }) => {
      const keys: unknown = kept[id];
      return Array.isArray(keys) ? [[id, free(keys.slice(0, MOST_KEYS))]] : [];
    }),
  );
  return mapBy((a) => chosen.get(a.id) ?? free(a.winamp));
}

/** What to keep of the keys in use. */
export const changedIn = (map: KeyMap): ChangedKeys =>
  Object.fromEntries(
    ACTIONS.filter((a) => !same(map[a.id], a.winamp)).map((a) => [a.id, [...map[a.id]]]),
  );

/** What a key does; null for one that is no action's. */
export const actionOf = (map: KeyMap, combo: Combo): ActionId | null =>
  ACTIONS.find((a) => map[a.id].includes(combo))?.id ?? null;

const DOES = Object.fromEntries(ACTIONS.map((a) => [a.id, a.does])) as Record<ActionId, string>;

/** What an action does, in words. */
export const doesOf = (id: ActionId): string => DOES[id];

/** `combo` given to an action, in place of one of its keys or after them; taken from any other. */
export function giveKey(map: KeyMap, id: ActionId, combo: Combo, old: Combo | null): KeyMap {
  return mapBy((a) => {
    const keys = map[a.id as ActionId];
    if (a.id !== id) return keys.filter((key) => key !== combo);
    const others = keys.filter((key) => key !== combo || key === old);
    return old === null ? [...others, combo] : others.map((key) => (key === old ? combo : key));
  });
}

/** An action without one of its keys. */
export const takeKey = (map: KeyMap, id: ActionId, combo: Combo): KeyMap => ({
  ...map,
  [id]: map[id].filter((key) => key !== combo),
});

/** What answers from a text field too, by a key that writes nothing in it. */
const FROM_FIELD: readonly ActionId[] = ["help", "stage", "search", "palette"];
/** What a field does itself with Ctrl. */
const FIELD_KEYS = /^ctrl\+([acvxyz]|arrow.+)$/;
/** What goes on while the key is held. */
const HOLDS: readonly ActionId[] = ["back", "forward", "louder", "quieter"];

/** Whether the key is the action's where the focus is, or the control's there. */
function reaches(id: ActionId, combo: Combo, focus: Focus): boolean {
  const key = keyIn(combo);
  const ctrl = withCtrl(combo);
  if (focus === "text") {
    const writes = ctrl ? FIELD_KEYS.test(combo) : !/^f\d/.test(key);
    return FROM_FIELD.includes(id) && !writes;
  }
  if (ctrl) return true;
  if (key === "space") return focus === "other" || focus === "list";
  if (focus === "slider") return !key.startsWith("arrow");
  if (focus === "list" || focus === "choice") return key !== "arrowup" && key !== "arrowdown";
  return true;
}

/**
 * What an action does now; null for nothing. `state`: of Kanade's own player,
 * null when it is not read yet, or when another one is chosen.
 */
function doing(id: ActionId, state: PlayerState | null, builtin: boolean): KeyAction | null {
  switch (id) {
    case "palette":
    case "undo":
    case "redo":
    case "search":
    case "jump":
    case "clock":
    case "rename":
    case "newPlaylist":
    case "settings":
    case "help":
      return { kind: id };
    case "stage":
      // With nothing playing too: the Scène says so.
      return builtin ? { kind: "stage" } : null;
  }
  if (!state) return null;
  switch (id) {
    case "toggle":
      return state.current && control({ action: "toggle" });
    case "play":
    case "stop":
    case "fadeOut":
    case "previous":
    case "next":
      return control({ action: id });
    case "stopAfter":
      return control({ action: "stopAfter", on: !state.stopAfter });
    case "tenBack":
      return jump(state, -JUMP_TRACKS);
    case "tenOn":
      return jump(state, JUMP_TRACKS);
    case "back":
      return seek(state, -SEEK_MS);
    case "forward":
      return seek(state, SEEK_MS);
    case "louder":
      return louder(state, VOLUME_STEP);
    case "quieter":
      return louder(state, -VOLUME_STEP);
    case "mute":
      return control({ action: "mute", muted: !state.muted });
    case "shuffle":
      return control({ action: "shuffle", shuffle: !state.shuffle });
    case "repeat":
      return control({ action: "repeat", repeat: nextRepeat(state.repeat) });
    case "open":
      return { kind: "open" };
    case "time":
      return state.current && { kind: "time" };
    case "reveal":
    case "favorite":
      // A track of the libraries: one played in passing is in no list, and no
      // favourite.
      return (state.current?.id ?? 0) > 0 ? { kind: id } : null;
  }
}

/**
 * What a key pressed in the window does; null for one that is no action's.
 * `builtin`: Kanade's own player is the one chosen; with another (« Lire avec
 * VLC »), only what is not the player's answers.
 */
export function keyAction(
  press: Press,
  focus: Focus,
  state: PlayerState | null,
  builtin: boolean,
  map: KeyMap = SETS.winamp,
): KeyAction | null {
  const combo = comboOf(press);
  const id = combo === null ? null : actionOf(map, combo);
  if (combo === null || id === null || !reaches(id, combo, focus)) return null;
  const action = doing(id, builtin ? state : null, builtin);
  // A key with Ctrl may be the browser's too (Ctrl+R reads the page again):
  // Kanade's, it is kept from it, whatever there is to do.
  if (!action) return withCtrl(combo) ? { kind: "held" } : null;
  return press.repeat && !HOLDS.includes(id) ? { kind: "held" } : action;
}

/** What keys do, and these keys one by one. */
export interface Shortcut {
  keys: string[];
  does: string;
}

/** « Listes et navigation »: the keys that are no action's, which do not change. */
export const LIST_KEYS: Shortcut[] = [
  {
    keys: ["↑", "↓", "Page préc.", "Page suiv.", "Origine", "Fin"],
    does: "Parcourir une liste ; avec Maj, choisir les lignes parcourues",
  },
  { keys: ["Ctrl+A"], does: "Tout choisir dans une liste" },
  { keys: ["Ctrl+Espace"], does: "Choisir ou laisser la ligne sous le clavier, dans une liste" },
  {
    keys: ["Entrée"],
    does: "Lire le morceau ou la sélection ; ouvrir l'album, l'artiste ou la liste sous le clavier",
  },
  {
    keys: ["Ctrl+Entrée"],
    does: "Lire ensuite les morceaux choisis ; lire, sans l'ouvrir, l'album, l'artiste ou la liste sous le clavier",
  },
  { keys: ["Maj+Entrée"], does: "Ajouter les morceaux choisis à la file d'attente" },
  { keys: ["Menu", "Maj+F10"], does: "Ouvrir le menu du clic droit" },
  {
    keys: ["Suppr"],
    does: "Retirer la sélection d'une liste faite à la main, ou de la file ; ailleurs, la mettre à la corbeille, après une question",
  },
  {
    keys: ["Alt+↑", "Alt+↓"],
    does: "Déplacer la sélection dans une liste faite à la main, ou dans la file",
  },
  { keys: ["0 à 5"], does: "Noter la sélection (chiffres au-dessus des lettres)" },
  { keys: ["Ctrl+clic"], does: "Ouvrir la page de l'artiste ou de l'album cliqué sur une ligne" },
  { keys: ["Alt+←", "Alt+→"], does: "Page précédente, page suivante" },
  { keys: ["Échap"], does: "Fermer ce qui est ouvert, ou revenir à la page du dessus" },
  {
    keys: ["←", "→"],
    does: "Sous le clavier : changer d'onglet, régler un curseur ou la largeur d'une colonne, déplacer un bloc",
  },
  {
    keys: ["Ctrl++", "Ctrl+-", "Ctrl+molette", "Ctrl+0"],
    does: "Agrandir ou réduire l'affichage ; Ctrl+0 le remet à sa taille",
  },
];

/** The actions and their keys, as F1 and Réglages list them. */
export const shortcutsOf = (
  map: KeyMap,
): (Shortcut & { id: ActionId; combos: readonly Combo[] })[] =>
  ACTIONS.map(({ id, does }) => ({
    id,
    does,
    combos: map[id],
    keys: map[id].map(comboText),
  }));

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
  { hotkey: "play", keys: ["Ctrl+Alt+Inser"], does: "Lecture" },
  { hotkey: "pause", keys: ["Ctrl+Alt+Origine"], does: "Pause, reprise" },
  { hotkey: "stop", keys: ["Ctrl+Alt+Fin"], does: "Stop" },
  { hotkey: "previous", keys: ["Ctrl+Alt+Page préc."], does: "Morceau précédent" },
  { hotkey: "next", keys: ["Ctrl+Alt+Page suiv."], does: "Morceau suivant" },
  { hotkey: "louder", keys: ["Ctrl+Alt+↑"], does: "Volume plus fort" },
  { hotkey: "quieter", keys: ["Ctrl+Alt+↓"], does: "Volume moins fort" },
  { hotkey: "back", keys: ["Ctrl+Alt+←"], does: "Reculer de 5 secondes" },
  { hotkey: "forward", keys: ["Ctrl+Alt+→"], does: "Avancer de 5 secondes" },
  { hotkey: "search", keys: ["Ctrl+Alt+J"], does: "Aller à un morceau" },
  { hotkey: "open", keys: ["Ctrl+Alt+L"], does: "Ouvrir des fichiers à lire" },
];

/** What to say of the keys another program holds; nothing when none. */
export function refusedText(refused: Hotkey[]): string | null {
  const keys = GLOBAL_SHORTCUTS.filter((s) => refused.includes(s.hotkey)).flatMap((s) => s.keys);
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
