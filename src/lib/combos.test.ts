// The name of a key and of what is held with it (KAN-216): from what is
// pressed to what is kept, shown and read aloud, and what no action may have.
import { describe, expect, it } from "vitest";
import { ariaCombo, comboOf, comboText, isCombo, isCtrlArrow, refusal, type Press } from "./combos";

const press = (key: string, more: Partial<Press> = {}): Press => ({
  key,
  code: "",
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  repeat: false,
  ...more,
});
const ctrl = { ctrlKey: true };
const shift = { shiftKey: true };

describe("comboOf", () => {
  it("says a key by its label, with what is held", () => {
    expect(comboOf(press("x"))).toBe("x");
    // Caps Lock: the same key.
    expect(comboOf(press("X"))).toBe("x");
    expect(comboOf(press("V", shift))).toBe("shift+v");
    expect(comboOf(press("Z", { ...ctrl, ...shift }))).toBe("ctrl+shift+z");
    expect(comboOf(press("k", { metaKey: true }))).toBe("ctrl+k");
    expect(comboOf(press(" "))).toBe("space");
    expect(comboOf(press("F11"))).toBe("f11");
    expect(comboOf(press("ArrowRight", ctrl))).toBe("ctrl+arrowright");
  });

  it("says a sign without what writes it, and the keypad by its place", () => {
    expect(comboOf(press("/", { ...shift, code: "Period" }))).toBe("/");
    expect(comboOf(press("/", { code: "NumpadDivide" }))).toBe("/");
    expect(comboOf(press(".", { ...ctrl, ...shift }))).toBe("ctrl+.");
    expect(comboOf(press("4", { code: "Numpad4" }))).toBe("pad4");
    // Num Lock off.
    expect(comboOf(press("ArrowLeft", { code: "Numpad4" }))).toBe("pad4");
  });

  it("is nothing for a key held alone, or with Alt", () => {
    for (const key of ["Control", "Shift", "Alt", "AltGraph", "Meta", "CapsLock"]) {
      expect(comboOf(press(key))).toBeNull();
    }
    expect(comboOf(press("x", { altKey: true }))).toBeNull();
  });
});

describe("the names of the keys", () => {
  it("are those of a French keyboard, and the web's for a screen reader", () => {
    const names = (combo: string) => [comboText(combo), ariaCombo(combo)];
    expect(names("ctrl+shift+z")).toEqual(["Ctrl+Maj+Z", "Control+Shift+Z"]);
    expect(names("pad5")).toEqual(["pavé 5", "5"]);
    expect(names("space")).toEqual(["Espace", "Space"]);
    expect(names("ctrl+arrowright")).toEqual(["Ctrl+→", "Control+ArrowRight"]);
    expect(names("f2")).toEqual(["F2", "F2"]);
    expect(names("delete")).toEqual(["Suppr", "Delete"]);
    expect(names("ctrl+enter")).toEqual(["Ctrl+Entrée", "Control+Enter"]);
    expect(names("/")).toEqual(["/", "/"]);
    // One without a name, as it is.
    expect(comboText("audiovolumeup")).toBe("audiovolumeup");
  });
});

describe("what an action may have", () => {
  it("is a key with a name, that Kanade has no fixed use for", () => {
    for (const key of ["x", "é", "ctrl+s", "shift+arrowright", "pad0", "f12", "insert", "+"]) {
      expect(isCombo(key)).toBe(true);
    }
    for (const key of ["", "xy", "ctrl+", "f25", "enter", "ctrl+a", "ctrl++", "3", " ", 4, null]) {
      expect(isCombo(key)).toBe(false);
    }
  });

  it("is refused with what the key does, or why", () => {
    const why = (key: string, more: Partial<Press> = {}) => refusal(press(key, more));
    expect(why("x")).toBeNull();
    // On the way to Ctrl+X.
    expect(why("Control", ctrl)).toBeNull();
    expect(why("a", ctrl)).toBe(
      "« Ctrl+A » sert à tout choisir dans une liste : elle ne se change pas.",
    );
    expect(why("Enter")).toMatch(/^« Entrée » sert à ouvrir ou lire/);
    expect(why("PageDown", shift)).toMatch(/^« Maj\+Page suiv\. » sert à parcourir une liste/);
    expect(why("ArrowDown", shift)).toMatch(/sert à choisir plusieurs lignes/);
    expect(why(" ", ctrl)).toMatch(/^« Ctrl\+Espace » sert à choisir la ligne/);
    expect(why("Backspace")).toMatch(/^« Retour arrière » sert à retirer/);
    expect(why("F10", shift)).toMatch(/^« Maj\+F10 » sert à ouvrir le menu/);
    // By their place, whatever the keyboard: « à » and « & » on a French one.
    expect(why("à", { ...ctrl, code: "Digit0" })).toMatch(/^« Ctrl\+0 » sert à régler le zoom/);
    expect(why("&", { code: "Digit1" })).toMatch(/^« 1 » sert à noter les morceaux choisis/);
    expect(why("&", { ...ctrl, code: "Digit1" })).toBeNull();
    expect(why("è", { code: "Digit7" })).toBeNull();
    expect(why("x", { altKey: true })).toMatch(/^Alt sert à Windows/);
    expect(why("AudioVolumeUp")).toMatch(/ne reconnaît pas cette touche/);
  });
});

it("tells Ctrl and an arrow from the arrow alone", () => {
  expect(isCtrlArrow(press("ArrowUp", ctrl))).toBe(true);
  expect(isCtrlArrow(press("ArrowUp", { metaKey: true }))).toBe(true);
  expect(isCtrlArrow(press("ArrowUp"))).toBe(false);
  expect(isCtrlArrow(press("a", ctrl))).toBe(false);
});
