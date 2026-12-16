// The kit has no way to close a pane as a person does, so these tests run the
// mod's own hooks over an engine of their own: its state, and a script that
// says nothing until it is closed.
import { expect, test } from "claude-code/testing";
import type { EngineInterface, On } from "claude-code";

import { register } from "../hooks/register";

type Hook = ($: EngineInterface, e: object, next: (e: object) => unknown) => Promise<unknown>;

function engine() {
  const opened: number[] = [];
  const closed: number[] = [];
  const exits = new Map<number, (piece: object) => void>();
  let held: (() => void) | undefined;
  const states = new Map<string, unknown>();
  const $ = {
    plugin: { name: "kanade", root: "C:/mods/kanade" },
    clock: { now: async () => 0, every: () => ({ cancel: () => undefined }) },
    env: { get: async () => "C:\\Windows" },
    state: {
      get: async ({ key }: { key: string }) => ({ value: states.get(key), version: 1 }),
      set: async ({ key }: { key: string }, value: unknown) => {
        states.set(key, value);
        return { isSet: true, version: 2 };
      },
    },
    ui: { open: async () => ({ isPlaced: true }), log: () => undefined },
    process: {
      open: async () => {
        if (held !== undefined) await new Promise<void>((resolve) => (held = resolve));
        opened.push(opened.length + 1);
        return { token: opened.length };
      },
      read: ({ token }: { token: number }) =>
        new Promise<object>((resolve) => exits.set(token, resolve)),
      close: async ({ token }: { token: number }) => {
        closed.push(token);
        exits.get(token)?.({ exit: { code: 0, signal: null } });
      },
    },
  } as unknown as EngineInterface;

  const hooks = new Map<string, Hook>();
  const on = (event: string, ...rest: unknown[]) => hooks.set(event, rest.at(-1) as Hook);
  register(on as unknown as On, {});
  const run = (event: string) => hooks.get(event)?.($, {}, () => undefined);

  return {
    opened,
    closed,
    /** /kanade, then what it started, as far as it goes. */
    open: async () => {
      await run("command.run");
      await settle();
    },
    close: async () => {
      await run("ui.close");
      await settle();
    },
    /** The next PowerShell takes its time, until the function returned. */
    hold: () => {
      held = () => undefined;
      return async () => {
        const go = held;
        held = undefined;
        go?.();
        await settle();
      };
    },
  };
}

async function settle() {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
}

test("closing the pane ends the script, and opening it again starts another", async () => {
  const { opened, closed, open, close } = engine();
  await open();
  expect(opened).toEqual([1]);

  await close();
  expect(closed).toEqual([1]);

  await open();
  expect(opened).toEqual([1, 2]);
  await close();
  expect(closed).toEqual([1, 2]);
});

test("a script that starts after the pane closed is ended at once", async () => {
  const { opened, closed, open, close, hold } = engine();
  const release = hold();
  await open();
  await close();
  expect(opened).toEqual([]);

  await release();
  expect(opened).toEqual([1]);
  expect(closed).toEqual([1]);
});
