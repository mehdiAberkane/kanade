// @vitest-environment jsdom
// Réglages › Lecture › Bouton « Précédent » (KAN-145) as a user meets it:
// turned on, « Précédent » goes to the track before at once.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { Control, PlayerState } from "../lib/audio";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;
let refused = false;

function backend() {
  const sent: Control[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  mockIPC(
    (cmd, args?: InvokeArgs) => {
      if (cmd === "audio_control") {
        sent.push((args as { control: Control }).control);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
        if (refused) return Promise.reject({ code: "database", message: "fermée" });
      }
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  const control = (action: Control) =>
    mock.handle("audio_control", { control: action }) as PlayerState;
  return { sent, control, state: () => mock.handle("audio_state") as PlayerState, mock };
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  refused = false;
  clearMocks();
  localStorage.clear();
});

describe("Réglages › Lecture › Bouton « Précédent » (KAN-145)", () => {
  it("is off until turned on; « Précédent » then goes to the track before", async () => {
    const { sent, control, state, mock } = backend();
    const tracks = (mock.handle("tracks_list") as TrackRow[])
      .filter((row) => row[2] === 0 && row[13] === "FLAC")
      .slice(0, 3)
      .map((row) => row[0]);
    mock.handle("audio_add", { ids: tracks, start: 2, mode: "play" });
    control({ action: "toggle" });
    const app = await renderApp();
    const previous = await app.screen.findByRole("button", { name: "Précédent" });

    // Off: the start of the track first.
    control({ action: "seek", ms: 9000 });
    await app.user.click(previous);
    await app.waitFor(() => {
      expect(state()).toMatchObject({ at: 2, positionMs: 0 });
    });

    await app.user.click(await app.screen.findByRole("button", { name: /^Réglages/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Lecture et son" }));
    const box = await app.screen.findByRole<HTMLInputElement>("checkbox", {
      name: "« Précédent » change toujours de morceau",
    });
    await app.waitFor(() => {
      expect(box.disabled).toBe(false);
    });
    expect(box.checked).toBe(false);
    await app.user.click(box);
    await app.waitFor(() => {
      expect(box.checked).toBe(true);
    });
    expect(sent[sent.length - 1]).toEqual({ action: "alwaysPrevious", on: true });

    control({ action: "seek", ms: 9000 });
    await app.user.click(previous);
    await app.waitFor(() => {
      expect(state().at).toBe(1);
    });

    // Refused: said, and still as it was.
    refused = true;
    await app.user.click(box);
    expect((await app.screen.findAllByText(/fermée/)).length).toBeGreaterThan(0);
    expect(box.checked).toBe(true);
  });
});
