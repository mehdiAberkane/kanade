// @vitest-environment jsdom
// Winamp's keys (KAN-75): what each one does, where the focus lets it, and
// the lists shown with F1 and in the settings.
import { afterEach, describe, expect, it } from "vitest";
import type { PlayerState } from "./audio";
import {
  focusOf,
  GLOBAL_SHORTCUTS,
  keyAction,
  parseTime,
  refusedText,
  actionOf,
  changedIn,
  doesOf,
  giveKey,
  LIST_KEYS,
  mapOf,
  MOST_KEYS,
  setIn,
  SETS,
  shortcutsOf,
  takeKey,
  windowOpen,
  type Focus,
  type KeyMap,
} from "./keys";
import { isCombo, refusal, type Press } from "./combos";
import { FLAT_EQUALIZER } from "./equalizer";

const playing: PlayerState = {
  current: {
    id: 1,
    title: "Un",
    artist: null,
    album: null,
    durationMs: 180_000,
    hasCover: false,
    skip: null,
  },
  playing: true,
  positionMs: 60_000,
  volume: 0.5,
  muted: false,
  repeat: "off",
  shuffle: false,
  queueLength: 30,
  queueVersion: 1,
  at: 15,
  notice: null,
  leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
  gain: null,
  stopAfter: false,
  origin: null,
  crossfade: { seconds: 2, albumsGapless: true },
  equalizer: FLAT_EQUALIZER,
  sleep: null,
  endless: false,
  alwaysPrevious: false,
  canRefill: false,
  ended: false,
};

/** A key: a letter by its label, else by its name; `code` its place. */
function press(key: string, more: Partial<Press> = {}): Press {
  const code = key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key;
  return {
    key,
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    ...more,
  };
}

const pad = (digit: number, key = String(digit)) => press(key, { code: `Numpad${String(digit)}` });

const act = (p: Press, focus: Focus = "other", state: PlayerState | null = playing) =>
  keyAction(p, focus, state, true);
const sent = (p: Press, focus: Focus = "other", state: PlayerState | null = playing) => {
  const action = act(p, focus, state);
  return action?.kind === "control" ? action.control : action;
};

/** A key of Kanade's with nothing to do now: kept from the page under it. */
const HELD = { kind: "held" };

afterEach(() => {
  document.body.replaceChildren();
});

describe("keyAction", () => {
  it("drives the player with Winamp's letters", () => {
    expect(sent(press("z"))).toEqual({ action: "previous" });
    expect(sent(press("x"))).toEqual({ action: "play" });
    expect(sent(press("c"))).toEqual({ action: "toggle" });
    expect(sent(press("v"))).toEqual({ action: "stop" });
    expect(sent(press("b"))).toEqual({ action: "next" });
    expect(sent(press("s"))).toEqual({ action: "shuffle", shuffle: true });
    expect(sent(press("s"), "other", { ...playing, shuffle: true })).toEqual({
      action: "shuffle",
      shuffle: false,
    });
    expect(sent(press("r"))).toEqual({ action: "repeat", repeat: "all" });
    expect(sent(press("r"), "other", { ...playing, repeat: "one" })).toEqual({
      action: "repeat",
      repeat: "off",
    });
    expect(sent(press("m"))).toEqual({ action: "mute", muted: true });
    expect(sent(press("m"), "list", { ...playing, muted: true })).toEqual({
      action: "mute",
      muted: false,
    });
    expect(act(press("l"))).toEqual({ kind: "open" });
    expect(act(press("j"))).toEqual({ kind: "search" });
    // Caps Lock on: the same letters.
    expect(sent(press("B"))).toEqual({ action: "next" });
    // On an AZERTY keyboard, the key labelled Z, wherever it is.
    expect(sent(press("z", { code: "KeyW" }))).toEqual({ action: "previous" });
    // Nothing to pause or resume without a track.
    expect(act(press("c"), "other", { ...playing, current: null })).toBeNull();
    // Another letter, or a digit of the main keys (the ratings'): none.
    expect(act(press("q"))).toBeNull();
    expect(act(press("5", { code: "Digit5" }))).toBeNull();
  });

  it("pauses and resumes with Space, but on a control that takes it (KAN-180)", () => {
    expect(sent(press(" "))).toEqual({ action: "toggle" });
    expect(sent(press(" "), "list")).toEqual({ action: "toggle" });
    for (const focus of ["text", "slider", "button", "choice"] as const) {
      expect(act(press(" "), focus)).toBeNull();
    }
    // Held, it toggles once, and scrolls no page.
    expect(act(press(" ", { repeat: true }), "list")).toEqual({ kind: "held" });
    // Ctrl+Espace is the list's; without a track, or with another player, none.
    expect(act(press(" ", { ctrlKey: true }), "list")).toBeNull();
    expect(act(press(" ", { shiftKey: true }))).toBeNull();
    expect(act(press(" "), "other", { ...playing, current: null })).toBeNull();
    expect(keyAction(press(" "), "other", playing, false)).toBeNull();
    // A tab keeps ↑ and ↓ too, a button does not.
    expect(act(press("ArrowDown"), "choice")).toBeNull();
    expect(sent(press("ArrowDown"), "button")).toEqual({ action: "volume", volume: 0.45 });
  });

  it("stops in a fade with Maj+V, after the track with Ctrl+V", () => {
    expect(sent(press("V", { shiftKey: true }))).toEqual({ action: "fadeOut" });
    expect(sent(press("v", { ctrlKey: true }))).toEqual({ action: "stopAfter", on: true });
    expect(sent(press("v", { metaKey: true }), "other", { ...playing, stopAfter: true })).toEqual({
      action: "stopAfter",
      on: false,
    });
    // Maj with another letter, or held: none.
    expect(act(press("B", { shiftKey: true }))).toBeNull();
    expect(act(press("V", { shiftKey: true, repeat: true }))).toEqual(HELD);
    expect(act(press("v", { ctrlKey: true, repeat: true }))).toEqual(HELD);
    expect(act(press("v", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(act(press("v", { ctrlKey: true }), "other", null)).toEqual(HELD);
  });

  it("shows the track playing with Maj+J, one of the libraries' (KAN-93)", () => {
    expect(act(press("J", { shiftKey: true }))).toEqual({ kind: "reveal" });
    // Held, without a track, or played in passing: none.
    expect(act(press("J", { shiftKey: true, repeat: true }))).toEqual(HELD);
    expect(act(press("J", { shiftKey: true }), "other", { ...playing, current: null })).toBeNull();
    const passing = { ...playing, current: { ...playing.current, id: -2 } } as PlayerState;
    expect(act(press("J", { shiftKey: true }), "other", passing)).toBeNull();
    // Another player chosen: the built-in one has no track to show.
    expect(keyAction(press("J", { shiftKey: true }), "other", playing, false)).toBeNull();
  });

  it("goes to a row of the list with « / », whatever the player (KAN-115)", () => {
    for (const focus of ["other", "list", "slider"] as const) {
      expect(act(press("/", { code: "Slash" }), focus)).toEqual({ kind: "jump" });
    }
    // On an AZERTY keyboard, with Maj; on the keypad; another player chosen.
    expect(act(press("/", { code: "Period", shiftKey: true }))).toEqual({ kind: "jump" });
    expect(act(press("/", { code: "NumpadDivide" }))).toEqual({ kind: "jump" });
    expect(keyAction(press("/"), "list", null, false)).toEqual({ kind: "jump" });
    // A character of a field, or with Ctrl or Alt: none.
    expect(act(press("/"), "text")).toBeNull();
    expect(act(press("/", { ctrlKey: true }))).toBeNull();
    expect(act(press("/", { altKey: true }))).toBeNull();
  });

  it("moves in the track and sets the volume, held or not", () => {
    expect(sent(press("ArrowLeft"))).toEqual({ action: "seekBy", ms: -5000 });
    expect(sent(press("ArrowRight", { repeat: true }))).toEqual({ action: "seekBy", ms: 5000 });
    expect(sent(press("ArrowUp"))).toEqual({ action: "volume", volume: 0.55 });
    expect(sent(press("ArrowDown"))).toEqual({ action: "volume", volume: 0.45 });
    // Never past 100 % nor under 0, steps that add up.
    expect(sent(press("ArrowUp"), "other", { ...playing, volume: 0.98 })).toEqual({
      action: "volume",
      volume: 1,
    });
    expect(sent(press("ArrowDown"), "other", { ...playing, volume: 0.02 })).toEqual({
      action: "volume",
      volume: 0,
    });
    expect(sent(press("ArrowUp"), "other", { ...playing, volume: 0.15 })).toEqual({
      action: "volume",
      volume: 0.2,
    });
    // Nothing to move in without a track.
    expect(act(press("ArrowRight"), "other", { ...playing, current: null })).toBeNull();
  });

  it("gives the keypad Winamp's keys, Num Lock on or off", () => {
    expect(sent(pad(4))).toEqual({ action: "previous" });
    expect(sent(pad(4, "ArrowLeft"))).toEqual({ action: "previous" });
    expect(sent(pad(5))).toEqual({ action: "play" });
    expect(sent(pad(6))).toEqual({ action: "next" });
    expect(sent(pad(7))).toEqual({ action: "seekBy", ms: -5000 });
    expect(sent(pad(9, "PageUp"))).toEqual({ action: "seekBy", ms: 5000 });
    expect(sent(pad(8, "ArrowUp"))).toEqual({ action: "volume", volume: 0.55 });
    expect(sent(pad(2))).toEqual({ action: "volume", volume: 0.45 });
    expect(act(pad(0, "Insert"))).toEqual({ kind: "open" });
    // Ten tracks back or on, within the queue.
    expect(sent(pad(1))).toEqual({ action: "jump", position: 5 });
    expect(sent(pad(3))).toEqual({ action: "jump", position: 25 });
    expect(sent(pad(1), "other", { ...playing, at: 4 })).toEqual({ action: "jump", position: 0 });
    expect(sent(pad(3), "other", { ...playing, at: 25 })).toEqual({ action: "jump", position: 29 });
    expect(act(pad(3), "other", { ...playing, at: 29 })).toBeNull();
    expect(act(pad(1), "other", { ...playing, at: null })).toBeNull();
    // The keypad's other keys: none.
    expect(act(press("+", { code: "NumpadAdd" }))).toBeNull();
  });

  it("toggles once for a key held down", () => {
    for (const key of [press("b"), press("s"), press("l"), pad(5), pad(3)]) {
      expect(act({ ...key, repeat: true })).toEqual(HELD);
    }
  });

  it("leaves the keys of a field, a slider, a list and the history", () => {
    for (const key of [press("x"), press("ArrowLeft"), pad(5), press("v", { ctrlKey: true })]) {
      expect(act(key, "text")).toBeNull();
    }
    expect(act(press("ArrowLeft"), "slider")).toBeNull();
    expect(act(press("ArrowUp"), "slider")).toBeNull();
    expect(sent(pad(8), "slider")).toEqual({ action: "volume", volume: 0.55 });
    // A list moves with ↑ and ↓; ← and → still move in the track.
    expect(act(press("ArrowDown"), "list")).toBeNull();
    expect(sent(press("ArrowRight"), "list")).toEqual({ action: "seekBy", ms: 5000 });
    expect(sent(press("b"), "slider")).toEqual({ action: "next" });
    // Alt+← and Alt+→ go back and forth in the pages.
    expect(act(press("ArrowLeft", { altKey: true }))).toBeNull();
    expect(act(press("b", { altKey: true }))).toBeNull();
    // Ctrl with another letter: the page's (Ctrl+A selects all).
    expect(act(press("a", { ctrlKey: true }))).toBeNull();
  });

  it("opens the Scène with F11, from a field too, for Kanade's own player (KAN-158)", () => {
    expect(act(press("F11"))).toEqual({ kind: "stage" });
    expect(keyAction(press("F11"), "text", playing, true)).toEqual({ kind: "stage" });
    // With nothing playing too: it says so.
    expect(keyAction(press("F11"), "other", null, true)).toEqual({ kind: "stage" });
    expect(act(press("F11", { repeat: true }))).toEqual(HELD);
    expect(act(press("F11", { ctrlKey: true }))).toBeNull();
    expect(act(press("F11", { shiftKey: true }))).toBeNull();
    expect(keyAction(press("F11"), "other", playing, false)).toBeNull();
  });

  it("answers the search, F1 and the clock whatever the player", () => {
    const other = (p: Press, focus: Focus = "other") => keyAction(p, focus, playing, false);
    expect(other(press("j"))).toEqual({ kind: "search" });
    expect(other(press("f", { ctrlKey: true }))).toEqual({ kind: "search" });
    expect(other(press("k", { ctrlKey: true }))).toEqual({ kind: "palette" });
    // Ctrl+F from a field too, not F with Maj.
    expect(other(press("F", { ctrlKey: true }), "text")).toEqual({ kind: "search" });
    expect(other(press("F", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(other(press("J", { shiftKey: true }))).toBeNull();
    expect(other(press("F1"), "text")).toEqual({ kind: "help" });
    expect(other(press("F1", { shiftKey: true }))).toBeNull();
    expect(other(press("t", { ctrlKey: true }))).toEqual({ kind: "clock" });
    // With another player chosen, the player's keys do nothing.
    for (const key of [press("x"), press("ArrowLeft"), pad(1), press("V", { shiftKey: true })]) {
      expect(other(key)).toBeNull();
    }
    expect(other(press("j", { ctrlKey: true }))).toEqual(HELD);
    expect(other(press("v", { ctrlKey: true }))).toEqual(HELD);
    // The player not read yet: nothing either.
    expect(act(press("x"), "other", null)).toBeNull();
  });

  it("undoes and does again whatever the player, but in a field (KAN-215)", () => {
    for (const builtin of [true, false]) {
      const keys = (key: string, more: Partial<Press> = {}, focus: Focus = "list") =>
        keyAction(press(key, { ctrlKey: true, ...more }), focus, null, builtin);
      expect(keys("z")).toEqual({ kind: "undo" });
      expect(keys("Z", { shiftKey: true })).toEqual({ kind: "redo" });
      expect(keys("y")).toEqual({ kind: "redo" });
      // Held: one gesture, not every one of the day.
      expect(keys("z", { repeat: true })).toEqual(HELD);
      expect(keys("Y", { shiftKey: true })).toBeNull();
      expect(keys("z", {}, "text")).toBeNull();
    }
  });

  it("asks a time to go to only with a track", () => {
    expect(act(press("j", { ctrlKey: true }))).toEqual({ kind: "time" });
    const none = { ...playing, current: null };
    expect(act(press("j", { ctrlKey: true }), "other", none)).toEqual(HELD);
    expect(act(press("j", { ctrlKey: true }), "other", null)).toEqual(HELD);
  });

  it("answers the keys of another set, and no longer Winamp's (KAN-216)", () => {
    const usual = (p: Press, focus: Focus = "other", state: PlayerState | null = playing) =>
      keyAction(p, focus, state, true, SETS.usual);
    const next = { kind: "control", control: { action: "next" } };
    for (const focus of ["other", "list", "choice", "button", "slider"] as const) {
      expect(usual(press("ArrowRight", { ctrlKey: true }), focus)).toEqual(next);
    }
    // A field moves by words with it.
    expect(usual(press("ArrowRight", { ctrlKey: true }), "text")).toBeNull();
    expect(usual(press("ArrowUp", { ctrlKey: true }), "list")).toEqual({
      kind: "control",
      control: { action: "volume", volume: 0.55 },
    });
    expect(usual(press("b"))).toBeNull();
    expect(usual(press(" "))).toEqual({ kind: "control", control: { action: "toggle" } });
    // The browser reads the page again with Ctrl+R: never, held or without a player.
    expect(usual(press("r", { ctrlKey: true, repeat: true }))).toEqual(HELD);
    expect(usual(press("r", { ctrlKey: true }), "other", null)).toEqual(HELD);
  });

  it("answers from a field by a key that writes nothing in it, whichever it is", () => {
    const own = (keys: Record<string, string[]>, p: Press) =>
      keyAction(p, "text", playing, true, mapOf(keys));
    expect(own({ search: ["ctrl+e"] }, press("e", { ctrlKey: true }))).toEqual({ kind: "search" });
    expect(own({ palette: ["f4"] }, press("F4"))).toEqual({ kind: "palette" });
    expect(own({ palette: ["p"] }, press("p"))).toBeNull();
    // Ctrl+C is the field's; another action is not for a field.
    expect(own({ search: ["ctrl+c"] }, press("c", { ctrlKey: true }))).toBeNull();
    expect(own({ next: ["ctrl+e"] }, press("e", { ctrlKey: true }))).toBeNull();
  });
});

describe("focusOf and windowOpen", () => {
  function make(html: string): Element {
    document.body.innerHTML = html;
    return document.querySelector("#target") as Element;
  }

  it("tells a field, a slider, a list from the rest", () => {
    expect(focusOf(make('<input id="target">'))).toBe("text");
    expect(focusOf(make('<input id="target" type="search">'))).toBe("text");
    expect(focusOf(make('<textarea id="target"></textarea>'))).toBe("text");
    expect(focusOf(make('<select id="target"></select>'))).toBe("text");
    expect(focusOf(make('<div contenteditable="true"><b id="target">x</b></div>'))).toBe("text");
    expect(focusOf(make('<div contenteditable="false" id="target"></div>'))).toBe("other");
    expect(focusOf(make('<input id="target" type="range">'))).toBe("slider");
    expect(focusOf(make('<div role="slider" id="target"></div>'))).toBe("slider");
    expect(focusOf(make('<div role="grid"><div id="target"></div></div>'))).toBe("list");
    expect(focusOf(make('<div role="tablist"><button id="target"></button></div>'))).toBe("choice");
    expect(focusOf(make('<input id="target" type="radio">'))).toBe("choice");
    expect(focusOf(make('<input id="target" type="checkbox">'))).toBe("button");
    expect(focusOf(make('<button><b id="target"></b></button>'))).toBe("button");
    expect(focusOf(make('<div id="target" tabindex="0"></div>'))).toBe("other");
    expect(focusOf(document)).toBe("other");
    expect(focusOf(null)).toBe("other");
  });

  it("sees a window or a menu open, not the player's panels", () => {
    expect(windowOpen()).toBe(false);
    make('<div role="dialog" aria-label="File d\'attente"></div>');
    expect(windowOpen()).toBe(false);
    make('<div role="dialog" aria-modal="true"></div>');
    expect(windowOpen()).toBe(true);
    make('<div role="menu"></div>');
    expect(windowOpen()).toBe(true);
  });
});

describe("the lists of keys", () => {
  it("lists every action of the sets, each key once", () => {
    for (const map of [SETS.winamp, SETS.usual]) {
      const keys = Object.values(map).flat();
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys.filter((key) => !isCombo(key))).toEqual([]);
    }
    const shown = shortcutsOf(SETS.winamp);
    expect(shown.map((s) => s.id)).toEqual(Object.keys(SETS.winamp));
    expect(shown[0]).toEqual({
      id: "toggle",
      does: "Pause, reprise",
      combos: ["space", "c"],
      keys: ["Espace", "C"],
    });
  });

  it("lists the keys that are no action's, all those an action is refused (KAN-181)", () => {
    const told = LIST_KEYS.flatMap((s) => s.keys);
    expect(new Set(told).size).toBe(told.length);
    const refused: [string, string, Partial<Press>?][] = [
      ["Entrée", "Enter"],
      ["Ctrl+Entrée", "Enter", { ctrlKey: true }],
      ["Maj+Entrée", "Enter", { shiftKey: true }],
      ["Origine", "Home"],
      ["Fin", "End"],
      ["Page préc.", "PageUp"],
      ["Page suiv.", "PageDown"],
      ["Ctrl+Espace", " ", { ctrlKey: true }],
      ["Ctrl+A", "a", { ctrlKey: true }],
      ["Ctrl++", "+", { ctrlKey: true }],
      ["Ctrl+-", "-", { ctrlKey: true }],
      ["Ctrl+0", "0", { ctrlKey: true }],
      ["Suppr", "Delete"],
      ["Menu", "ContextMenu"],
      ["Maj+F10", "F10", { shiftKey: true }],
      ["Alt+↑", "ArrowUp", { altKey: true }],
      ["Alt+↓", "ArrowDown", { altKey: true }],
      ["Alt+←", "ArrowLeft", { altKey: true }],
      ["Alt+→", "ArrowRight", { altKey: true }],
      ["Échap", "Escape"],
    ];
    for (const [name, key, more] of refused) {
      expect([name, refusal(press(key, more)) !== null]).toEqual([name, true]);
      expect(told).toContain(name);
    }
    // The rest: the mouse's, those rated by, and the arrows, the player's
    // where no list has them.
    expect(told.filter((name) => !refused.some(([other]) => other === name))).toEqual([
      "↑",
      "↓",
      "0 à 5",
      "Ctrl+clic",
      "←",
      "→",
      "Ctrl+molette",
    ]);
  });

  it("lists every global key", () => {
    expect(GLOBAL_SHORTCUTS.map((s) => s.hotkey)).toEqual([
      "play",
      "pause",
      "stop",
      "previous",
      "next",
      "louder",
      "quieter",
      "back",
      "forward",
      "search",
      "open",
    ]);
  });

  it("says which global keys another program holds", () => {
    expect(refusedText([])).toBeNull();
    expect(refusedText(["pause"])).toBe(
      "Ctrl+Alt+Origine est déjà pris par un autre programme : Kanade le lui laisse.",
    );
    expect(refusedText(["search", "play"])).toBe(
      "Ctrl+Alt+Inser et Ctrl+Alt+J sont déjà pris par un autre programme : Kanade les leur laisse.",
    );
  });
});

describe("parseTime", () => {
  it("reads seconds, minutes and hours", () => {
    expect(parseTime("83")).toBe(83_000);
    expect(parseTime(" 1:23 ")).toBe(83_000);
    expect(parseTime("0:05")).toBe(5000);
    expect(parseTime("1:02:03")).toBe(3_723_000);
    expect(parseTime("90:00")).toBe(5_400_000);
  });

  it("refuses what is not a time", () => {
    for (const text of ["", "1:60", "1:2:3:4", "1,5", "-3", "a", "1:", "1234"]) {
      expect(parseTime(text)).toBeNull();
    }
  });
});

describe("the keys chosen (KAN-216)", () => {
  const winamp = SETS.winamp;

  it("keeps what differs from Winamp's, and finds it again", () => {
    expect(changedIn(winamp)).toEqual({});
    expect(setIn(winamp)).toBe("winamp");
    for (const map of [winamp, SETS.usual, giveKey(winamp, "next", "n", "b")]) {
      expect(mapOf(JSON.parse(JSON.stringify(changedIn(map))))).toEqual(map);
    }
    expect(setIn(mapOf(changedIn(SETS.usual)))).toBe("usual");
    expect(setIn(giveKey(winamp, "next", "n", null))).toBeNull();
  });

  it("gives a key in place of another, or after them, and takes it from the other action", () => {
    expect(giveKey(winamp, "next", "n", "b").next).toEqual(["n", "pad6"]);
    expect(giveKey(winamp, "next", "n", null).next).toEqual(["b", "pad6", "n"]);
    const taken = giveKey(winamp, "stop", "b", "v");
    expect([taken.stop, taken.next]).toEqual([["b"], ["pad6"]]);
    // Its own key again, or another of its own: never twice.
    expect(giveKey(winamp, "next", "b", "b")).toEqual(winamp);
    expect(giveKey(winamp, "next", "pad6", "b").next).toEqual(["pad6"]);
    expect(takeKey(winamp, "stop", "v").stop).toEqual([]);
    expect(actionOf(taken, "b")).toBe("stop");
    expect(actionOf(taken, "v")).toBeNull();
    expect(doesOf("stop")).toBe("Stop");
  });

  it("leaves out what is not a key, and gives none twice", () => {
    expect(mapOf(null)).toEqual(winamp);
    expect(mapOf("touches")).toEqual(winamp);
    expect(mapOf({ next: "b", other: ["k"] })).toEqual(winamp);
    const many: KeyMap = mapOf({
      // B is Kanade's own for « next »: the user's choice goes first.
      stop: ["b", "enter", 3],
      play: ["b", "x", "b"],
      repeat: ["a", "d", "e", "f", "g"],
    });
    // Two actions with the same one, a file changed by hand: the first listed.
    expect(many.stop).toEqual([]);
    expect(many.play).toEqual(["b", "x"]);
    expect(many.next).toEqual(["pad6"]);
    expect(many.repeat).toHaveLength(MOST_KEYS);
  });
});
