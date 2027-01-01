// A key and what is held with it, as Kanade keeps it (KAN-216):
// « ctrl+shift+z », « pad5 », « space ». Letters and signs go by their label,
// whatever the keyboard; the digits of the keypad by their place, Num Lock on
// or off. Alt is never one: it is Windows' and the history's (App).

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

export type Combo = string;

/** The keys with a name, as the French keyboard says them. */
const NAMES: Partial<Record<string, string>> = {
  space: "Espace",
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  insert: "Inser",
  // Kanade's own, in the lists and the menus (`TAKEN`).
  enter: "Entrée",
  delete: "Suppr",
  backspace: "Retour arrière",
  home: "Origine",
  end: "Fin",
  pageup: "Page préc.",
  pagedown: "Page suiv.",
  contextmenu: "Menu",
};

/** Alone, they are held with another. */
const MODIFIERS = ["control", "shift", "alt", "altgraph", "meta", "capslock", "numlock"];

const CTRL = "ctrl+";
const SHIFT = "shift+";

/** One letter, digit or sign. */
const single = (key: string) => /^.$/u.test(key);

/** The key pressed; null for one held alone, or with Alt. */
export function comboOf(press: Press): Combo | null {
  const label = press.key.toLowerCase();
  if (press.altKey || MODIFIERS.includes(label)) return null;
  const pad = /^Numpad(\d)$/.exec(press.code);
  const key = pad ? `pad${pad[1]}` : label === " " ? "space" : label;
  // A sign is its label, whatever writes it: « / » takes Maj on an AZERTY
  // keyboard, and not on a QWERTY one.
  const sign = single(key) && key === key.toUpperCase();
  const shift = press.shiftKey && !pad && !sign;
  return (press.ctrlKey || press.metaKey ? CTRL : "") + (shift ? SHIFT : "") + key;
}

/** Ctrl+↑, Ctrl+→…: a player's (KAN-216), never what moves in a list or along tabs. */
export const isCtrlArrow = ({
  key,
  ctrlKey,
  metaKey,
}: Pick<Press, "key" | "ctrlKey" | "metaKey">) => (ctrlKey || metaKey) && key.startsWith("Arrow");

/** What is held with the key, and the key. */
function parts(combo: Combo): { ctrl: boolean; shift: boolean; key: string } {
  const ctrl = combo.startsWith(CTRL);
  const rest = ctrl ? combo.slice(CTRL.length) : combo;
  const shift = rest.startsWith(SHIFT);
  return { ctrl, shift, key: shift ? rest.slice(SHIFT.length) : rest };
}

export const keyIn = (combo: Combo): string => parts(combo).key;
export const withCtrl = (combo: Combo): boolean => combo.startsWith(CTRL);

/** The name of a key; null for one Kanade has no use for. */
function nameOf(key: string): string | null {
  const pad = /^pad(\d)$/.exec(key);
  if (pad) return `pavé ${pad[1]}`;
  if (/^f([1-9]|1\d|2[0-4])$/.test(key) || (single(key) && key.trim() !== "")) {
    return key.toUpperCase();
  }
  return NAMES[key] ?? null;
}

/** « Ctrl+Maj+Z », « pavé 5 », « ← ». */
export function comboText(combo: Combo): string {
  const { ctrl, shift, key } = parts(combo);
  return `${ctrl ? "Ctrl+" : ""}${shift ? "Maj+" : ""}${nameOf(key) ?? key}`;
}

/** The same for a screen reader (`aria-keyshortcuts`): « Control+Enter ». */
export function ariaCombo(combo: Combo): string {
  const { ctrl, shift, key } = parts(combo);
  const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  const arrow = /^arrow(.+)$/.exec(key);
  const name = arrow ? `Arrow${capital(arrow[1])}` : capital(key.replace(/^pad/, ""));
  return `${ctrl ? "Control+" : ""}${shift ? "Shift+" : ""}${name}`;
}

/** What is Kanade's already, and does not change. */
const TAKEN: [RegExp, string][] = [
  [/enter$/, "ouvrir ou lire ce qui est sous le clavier"],
  [/(home|end|pageup|pagedown)$/, "parcourir une liste"],
  [/shift\+arrow(up|down)$/, "choisir plusieurs lignes"],
  [/^ctrl\+(shift\+)?space$/, "choisir la ligne sous le clavier"],
  [/^ctrl\+a$/, "tout choisir dans une liste"],
  [/^ctrl\+([0+=-]|pad0)$/, "régler le zoom"],
  [/(delete|backspace)$/, "retirer ce qui est choisi"],
  [/^contextmenu$|^shift\+f10$/, "ouvrir le menu"],
  [/^[0-5]$/, "noter les morceaux choisis"],
];

/** The digits' keys, whose label changes with the keyboard: « à » is 0's. */
function byPlace({ code, ctrlKey }: Press): Combo | null {
  const digit = /^Digit(\d)$/.exec(code);
  if (!digit) return null;
  if (ctrlKey) return digit[1] === "0" ? "ctrl+0" : null;
  return Number(digit[1]) <= 5 ? digit[1] : null;
}

/** Why what is pressed cannot be given to an action; null when it can. */
export function refusal(press: Press): string | null {
  if (press.altKey) return "Alt sert à Windows et aux pages : choisis une touche sans Alt.";
  const combo = comboOf(press);
  // Ctrl or Maj, on the way to a key.
  if (combo === null) return null;
  const place = byPlace(press);
  const taken = TAKEN.find(([keys]) => keys.test(place ?? combo));
  if (taken) {
    const named = place ?? combo;
    return `« ${comboText(named)} » sert à ${taken[1]} : elle ne se change pas.`;
  }
  return isCombo(combo) ? null : "Kanade ne reconnaît pas cette touche : choisis-en une autre.";
}

/** Whether a text kept is a key an action may have. */
export function isCombo(text: unknown): text is Combo {
  return (
    typeof text === "string" &&
    nameOf(keyIn(text)) !== null &&
    !TAKEN.some(([keys]) => keys.test(text))
  );
}
