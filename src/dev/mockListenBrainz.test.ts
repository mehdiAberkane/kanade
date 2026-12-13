import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Sending, SendingControl } from "../lib/listenbrainz";
import {
  createMockListenBrainz,
  listenBrainzScenario,
  NOT_MINE,
  REFUSED_TOKEN,
  type ListenBrainzScenario,
} from "./mockListenBrainz";

vi.hoisted(() => {
  // @tauri-apps/api needs a window, even for its mocks.
  (globalThis as { window?: unknown }).window ??= globalThis;
});

beforeEach(() => {
  vi.useFakeTimers();
  mockIPC(() => undefined, { shouldMockEvents: true });
});
afterEach(() => {
  vi.useRealTimers();
  clearMocks();
});

function setup(scenario?: ListenBrainzScenario) {
  let listens = 200;
  const fake = createMockListenBrainz(() => listens, 10, scenario);
  return {
    get: () => fake.handle("listenbrainz_get") as Sending,
    connect: (token: string) => fake.handle("listenbrainz_connect", { token }) as Promise<Sending>,
    control: (what: SendingControl) =>
      fake.handle("listenbrainz_control", { control: { do: what } }) as Sending,
    play: () => {
      listens += 1;
      fake.played();
    },
    fake,
  };
}

describe("the fake sending to ListenBrainz (KAN-95)", () => {
  it("reads its scenario from the address", () => {
    expect(listenBrainzScenario("")).toBe("none");
    expect(listenBrainzScenario("?listenbrainz=ailleurs")).toBe("none");
    for (const known of ["connected", "offline", "refused"]) {
      expect(listenBrainzScenario(`?listenbrainz=${known}`)).toBe(known);
    }
  });

  it("sends what is played once connected, and what was before when asked", async () => {
    const { get, connect, control, play, fake } = setup();
    expect(fake.handle("audio_state")).toBe(NOT_MINE);
    play();
    expect(get()).toMatchObject({ user: null, on: false, waiting: 0, history: 201 });
    const refused = expect(connect(` ${REFUSED_TOKEN} `)).rejects.toEqual({
      code: "listenbrainz_token",
    });
    await vi.advanceTimersByTimeAsync(10);
    await refused;
    const connected = connect("un-jeton");
    await vi.advanceTimersByTimeAsync(10);
    expect(await connected).toMatchObject({ user: "melomane", on: true, history: 201 });

    play();
    expect(get()).toMatchObject({ waiting: 1, sent: 0, history: 201 });
    await vi.advanceTimersByTimeAsync(10);
    expect(get()).toMatchObject({ waiting: 0, sent: 1, history: 201 });
    expect(control("history")).toMatchObject({ waiting: 201, history: 0 });
    // Disconnected before they went: they stay here.
    expect(control("disconnect")).toMatchObject({ user: null, on: false, waiting: 0 });
    await vi.advanceTimersByTimeAsync(10);
    expect(get()).toMatchObject({ sent: 1, history: 201 });
  });

  it("keeps what waits while it is off", async () => {
    const { get, control, play } = setup("connected");
    play();
    control("off");
    await vi.advanceTimersByTimeAsync(10);
    expect(get()).toMatchObject({ on: false, waiting: 1, sent: 128 });
    control("on");
    await vi.advanceTimersByTimeAsync(10);
    expect(get()).toMatchObject({ on: true, waiting: 0, sent: 129 });
  });

  it("waits without an answer, or with a token refused", async () => {
    const offline = setup("offline");
    const later = { kind: "later", error: { kind: "offline" } };
    expect(offline.get()).toMatchObject({ waiting: 3, problem: later });
    expect(offline.control("again").problem).toBeNull();
    await vi.advanceTimersByTimeAsync(10);
    expect(offline.get()).toMatchObject({ waiting: 3, problem: later });
    const refused = expect(offline.connect("un-jeton")).rejects.toEqual({
      code: "listenbrainz",
      error: { kind: "offline" },
    });
    await vi.advanceTimersByTimeAsync(10);
    await refused;

    const old = setup("refused");
    old.play();
    await vi.advanceTimersByTimeAsync(10);
    expect(old.get()).toMatchObject({ waiting: 4, problem: { kind: "token_refused" } });
  });
});
