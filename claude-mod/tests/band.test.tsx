import { expect, mock, test } from "claude-code/testing";
import type { On } from "claude-code";

const SURFACES = ["terminal", "desktop", "vscode", "mobile"] as const;
const BAND = {
  plugin: "kanade",
  component: "AbovePrompt",
  requestId: "band",
  surface: "desktop",
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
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
  positionMs: 60_000,
  durationMs: 218_000,
  atMs: 1_000_000,
};

/** The world beneath the mod: Windows, its PowerShell, an empty band. */
function world(on: On, { fails = false } = {}) {
  const clock = mock.clock(on, { now: 1_000_000 });
  mock.env(on, { SystemRoot: "D:\\Windows" });
  const started: (readonly string[])[] = [];
  const sent: string[] = [];
  let ended = 0;
  let isRunning = false;
  let held: Promise<void> | undefined;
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
  on("ui.log", () => ({ value: undefined }));
  on("ui.render", { component: "AbovePrompt" }, ($, e) => {
    const { Text } = $.ui.resolve(e);
    return <Text>nothing of Kanade's</Text>;
  });
  on("process.open", async (_, e) => {
    await held;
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
    ended += 1;
    if (wake !== undefined) push({ exit: { code: 0, signal: null } });
    return { value: undefined };
  });

  return {
    clock,
    started,
    sent,
    ended: () => ended,
    /** The script writes one line, in two pieces. */
    says: async (said: object) => {
      const line = `${JSON.stringify(said)}\r\n`;
      push({ stream: "stdout", text: line.slice(0, 7) });
      await clock.settle();
      push({ stream: "stdout", text: line.slice(7) });
      await clock.settle();
    },
    /** The script ends by itself. */
    ends: async () => {
      isRunning = false;
      push({ exit: { code: 1, signal: null } });
      await clock.settle();
    },
    /** The next PowerShell takes its time, until the function returned. */
    hold: () => {
      let release = () => {};
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return async () => {
        release();
        await clock.settle();
      };
    },
  };
}

test("/kanade starts the script, by Windows' own PowerShell, and ends it", async ($, on) => {
  const { clock, started, ended } = world(on);
  await $.session.start(START);
  await clock.settle();
  expect(started.length).toBe(0);

  expect((await $.command.run(RUN)).text).toBe("Musique de Kanade au-dessus de la saisie.");
  await clock.settle();
  expect(started.length).toBe(1);
  expect(started[0]?.[0]).toBe("D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  expect(started[0]?.at(-1)).toMatch(/[\\/]hooks[\\/]media\.ps1$/);

  expect((await $.command.run(RUN)).text).toBe("Musique de Kanade cachée.");
  await clock.settle();
  expect(ended()).toBe(1);

  await $.command.run(RUN);
  await clock.settle();
  expect([started.length, ended()]).toEqual([2, 1]);
});

test("a line shown before a restart listens again by itself", async ($, on) => {
  const { clock, started } = world(on);
  on("state.get", (_, e, next) =>
    e.key === "isBand" ? { value: { value: true, version: 1 } } : next(e),
  );
  await $.session.start(START);
  await clock.settle();
  expect(started.length).toBe(1);
});

test("a script that starts after the line was hidden is ended at once", async ($, on) => {
  const { clock, started, ended, hold } = world(on);
  const release = hold();
  await $.session.start(START);
  await $.command.run(RUN);
  await $.command.run(RUN);
  await clock.settle();
  expect([started.length, ended()]).toEqual([0, 0]);

  await release();
  expect([started.length, ended()]).toEqual([1, 1]);
});

test("the line shows the track and its buttons, on every surface", async ($, on) => {
  const { clock, sent, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface });
    expect(await ui.find({ type: "Text", text: /^Alone — Heart$/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /^1:00 \/ 3:38$/ })).toBeDefined();
    sent.length = 0;
    for (const key of ["previous", "toggle", "next"]) await ui.press({ key });
    expect(sent).toEqual(["previous\n", "pause\n", "next\n"]);
    await ui.unmount();
  }

  await says({ ...TRACK, status: "paused", artist: "", durationMs: 0 });
  const ui = await $.ui.mount(BAND);
  expect(await ui.find({ type: "Text", text: /^Alone$/ })).toBeDefined();
  expect(await ui.find({ type: "Text", text: /^1:00$/ })).toBeDefined();
  sent.length = 0;
  await ui.press({ key: "toggle" });
  expect(sent).toEqual(["play\n"]);
  await ui.unmount();
});

test("hidden, or while Claude Code asks something, it leaves the place", async ($, on) => {
  const { clock, says } = world(on);
  await $.session.start(START);
  const ui = await $.ui.mount(BAND);
  expect(await ui.find({ type: "Button" })).toBeUndefined();

  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);
  expect(await ui.find({ key: "toggle" })).toBeDefined();
  await ui.redraw({ ...BAND.props, hasSurvey: true });
  expect(await ui.find({ type: "Button" })).toBeUndefined();
  await ui.redraw(BAND.props);
  expect(await ui.find({ key: "toggle" })).toBeDefined();

  await $.command.run(RUN);
  await clock.settle();
  expect(await ui.find({ type: "Button" })).toBeUndefined();
  await ui.unmount();
});

test("the position moves on by itself, and stands still in pause", async ($, on) => {
  const { clock, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  await says(TRACK);
  const ui = await $.ui.mount(BAND);

  await clock.advance(3000);
  expect(await ui.find({ type: "Text", text: /^1:03 \/ 3:38$/ })).toBeDefined();

  await says({ ...TRACK, status: "paused", positionMs: 64_000, atMs: 1_004_000 });
  await clock.advance(5000);
  expect(await ui.find({ type: "Text", text: /^1:04 \/ 3:38$/ })).toBeDefined();
  await ui.unmount();
});

test("Kanade closed, empty, or not heard yet, is said", async ($, on) => {
  const { clock, says } = world(on);
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();
  const ui = await $.ui.mount(BAND);

  expect(await ui.find({ type: "Text", text: /Recherche de Kanade/ })).toBeDefined();
  await says({ app: false });
  expect(await ui.find({ type: "Text", text: /n'est pas ouvert/ })).toBeDefined();
  await says({ ...TRACK, status: "stopped", title: "" });
  expect(await ui.find({ type: "Text", text: /Rien en lecture/ })).toBeDefined();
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

  const ui = await $.ui.mount(BAND);
  expect(await ui.find({ type: "Text", text: /Impossible d'écouter Windows/ })).toBeDefined();
  await ui.press({ key: "retry" });
  await clock.settle();
  expect(started.length).toBe(2);
  await says(TRACK);
  expect(await ui.find({ key: "toggle" })).toBeDefined();
  await ui.unmount();
});

test("a PowerShell that cannot start is said", async ($, on) => {
  const { clock } = world(on, { fails: true });
  await $.session.start(START);
  await $.command.run(RUN);
  await clock.settle();

  const ui = await $.ui.mount(BAND);
  expect(await ui.find({ key: "retry" })).toBeDefined();
  await ui.unmount();
});
