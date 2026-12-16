import { expect, mock, test } from "claude-code/testing";
import type { On } from "claude-code";

const SURFACES = ["terminal", "desktop", "vscode", "mobile"] as const;
const PANE = {
  plugin: "kanade",
  component: "Pane",
  requestId: "kanade",
  props: {
    title: "Kanade",
    isFocused: false,
    bodyColumns: 40,
    placement: "dock",
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const;
const START = { cwd: "/", surface: "desktop", isInteractive: true } as const;
const RUN = {
  command: "kanade",
  args: "",
  origin: { kind: "composer" },
  presentation: { isFullscreen: true, columns: 160 },
} as const;
const TRACK = {
  app: true,
  status: "playing",
  title: "Alone",
  artist: "Heart",
  album: "Bad Animals",
  positionMs: 60_000,
  durationMs: 218_000,
  atMs: 1_000_000,
};

/** The world beneath the mod: Windows, its PowerShell, the panes. */
function world(on: On, { isOpen = false, fails = false } = {}) {
  const clock = mock.clock(on, { now: 1_000_000 });
  mock.env(on, { SystemRoot: "D:\\Windows" });
  const started: (readonly string[])[] = [];
  const sent: string[] = [];
  let isRunning = false;
  // What the script said and the mod has not read yet, or the read waiting.
  const pieces: object[] = [];
  let wake: ((piece: object) => void) | undefined;
  const push = (piece: object) => {
    if (wake === undefined) pieces.push(piece);
    else wake(piece);
    wake = undefined;
  };

  on("command.register", () => ({ value: { command: "kanade" } }));
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("ui.open", () => ({ value: { isPlaced: true } }));
  on("ui.close", () => ({ value: undefined }));
  on("ui.log", () => ({ value: undefined }));
  on("ui.panes", () => ({
    value: isOpen
      ? [{ id: "kanade", title: "Kanade", isShown: true, isFocused: false, isPlaced: true }]
      : [],
  }));
  on("process.open", (_, e) => {
    if (fails) return { deny: "no PowerShell" };
    started.push(e.argv);
    isRunning = true;
    return { value: { pid: started.length } };
  });
  on("process.read", async () => ({
    value: (pieces.shift() ??
      (await new Promise<object>((resolve) => {
        wake = resolve;
      }))) as never,
  }));
  on("process.send", (_, e) => {
    sent.push(e.text);
    return { value: undefined };
  });
  on("process.close", () => {
    if (!isRunning) return { deny: "the child is gone" };
    isRunning = false;
    push({ exit: { code: 0, signal: null } });
    return { value: undefined };
  });

  return {
    clock,
    started,
    sent,
    /** The script writes one line, in two pieces. */
    says: async (said: object) => {
      const line = `${JSON.stringify(said)}\r\n`;
      push({ stream: "stdout", text: line.slice(0, 7) });
      await clock.settle();
      push({ stream: "stdout", text: line.slice(7) });
      await clock.settle();
    },
    ends: async () => {
      isRunning = false;
      push({ exit: { code: 1, signal: null } });
      await clock.settle();
    },
  };
}

test("/kanade starts the script once, by Windows' own PowerShell", async ($, on) => {
  const { clock, started } = world(on);
  await $.session.start(START);
  await clock.settle();
  expect(started.length).toBe(0);

  const ran = await $.command.run(RUN);
  await $.command.run(RUN);
  await clock.settle();
  expect(ran.text).toBe("Panneau de Kanade ouvert.");
  expect(started.length).toBe(1);
  expect(started[0]?.[0]).toBe("D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  expect(started[0]?.at(-1)).toMatch(/[\\/]hooks[\\/]media\.ps1$/);
});

test("the pane shows the track and its buttons, on every surface", async ($, on) => {
  const { clock, sent, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface });
    for (const text of ["Alone", "Heart", "Bad Animals"]) {
      expect(await ui.find({ type: "Text", text: new RegExp(`^${text}$`) })).toBeDefined();
    }
    expect((await ui.find({ key: "toggle" }))?.text).toBe("Pause");
    sent.length = 0;
    for (const key of ["previous", "toggle", "next"]) await ui.press({ key });
    expect(sent).toEqual(["previous\n", "pause\n", "next\n"]);
    await ui.unmount();
  }

  await says({ ...TRACK, status: "paused" });
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect((await ui.find({ key: "toggle" }))?.text).toBe("Lecture");
  sent.length = 0;
  await ui.press({ key: "toggle" });
  expect(sent).toEqual(["play\n"]);
  await ui.unmount();
});

test("the position moves on by itself, and stands still in pause", async ($, on) => {
  const { clock, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  const shown = async () => JSON.stringify(await ui.drawn());

  expect(await shown()).toMatch(/1:00 \/ 3:38/);
  expect(await shown()).toMatch(/En lecture/);
  await clock.advance(3000);
  expect(await shown()).toMatch(/1:03 \/ 3:38/);

  await says({ ...TRACK, status: "paused", positionMs: 64_000, atMs: 1_004_000 });
  await clock.advance(5000);
  expect(await shown()).toMatch(/1:04 \/ 3:38/);
  expect(await shown()).toMatch(/En pause/);
  await ui.unmount();
});

test("Kanade closed, empty, or not heard yet, is said", async ($, on) => {
  const { clock, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });

  expect(await ui.find({ type: "Text", text: /Recherche de Kanade/ })).toBeDefined();
  await says({ app: false });
  expect(await ui.find({ type: "Text", text: /n'est pas ouvert/ })).toBeDefined();
  expect(await ui.find({ type: "Button" })).toBeUndefined();
  await says({ ...TRACK, status: "stopped", title: "" });
  expect(await ui.find({ type: "Text", text: /Rien en lecture/ })).toBeDefined();
  await ui.unmount();
});

test("minimized to a widget, it keeps no button", async ($, on) => {
  const { clock, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);

  const ui = await $.ui.mount({
    ...PANE,
    props: { ...PANE.props, placement: "widget" },
    surface: "desktop",
  });
  expect(await ui.find({ type: "Text", text: /^Alone$/ })).toBeDefined();
  expect(await ui.find({ type: "Button" })).toBeUndefined();
  await ui.unmount();
});

test("a script that ends by itself is said, and can be tried again", async ($, on) => {
  const { clock, started, says, ends } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);
  await ends();

  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await ui.find({ type: "Text", text: /Impossible d'écouter Windows/ })).toBeDefined();
  await ui.press({ key: "retry" });
  await clock.settle();
  expect(started.length).toBe(2);
  await says(TRACK);
  expect(await ui.find({ type: "Text", text: /^Alone$/ })).toBeDefined();
  await ui.unmount();
});

test("a PowerShell that cannot start is said", async ($, on) => {
  const { clock } = world(on, { fails: true });
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await ui.find({ key: "retry" })).toBeDefined();
  await ui.unmount();
});

test("a pane still open after a reload listens again", async ($, on) => {
  const { clock, started } = world(on, { isOpen: true });
  await $.session.start(START);
  await clock.settle();
  expect(started.length).toBe(1);
});
