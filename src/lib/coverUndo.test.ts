// @vitest-environment jsdom
// A cover changed, undone by Ctrl+Z (KAN-215) once its window is closed.
import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { coverGesture } from "./coverUndo";
import { useNotices } from "./notices";
import type { TagReport } from "./tags";

const report = (more: Partial<TagReport>): TagReport => ({
  written: 0,
  unchanged: 0,
  refused: [],
  moreRefused: 0,
  cancelled: false,
  ...more,
});

const said = () => {
  const { result, unmount } = renderHook(useNotices);
  const [{ text, error, action }] = result.current;
  unmount();
  return { text, error, action };
};

afterEach(clearMocks);

it("puts the covers back, and says it", async () => {
  let answer: () => unknown = () => report({ written: 4 });
  mockIPC((cmd) => (cmd === "cover_undo" ? answer() : null));
  const onWritten = vi.fn();
  const gesture = coverGesture("Pochette changée", 4, onWritten);
  expect(gesture.done).toBe("Pochette changée : 4 fichiers modifiés.");
  expect(await gesture.undo()).toBe(true);
  expect(said()).toEqual({
    text: "Pochette d'avant remise : 4 fichiers rétablis.",
    error: false,
    action: undefined,
  });
  expect(onWritten).toHaveBeenCalledTimes(1);

  answer = () => report({ refused: [{ id: 1, name: "a.flac", kind: "read_only" }] });
  expect(await gesture.undo()).toBe(false);
  expect(said()).toMatchObject({ text: "Rien n'a été rétabli : 1 refusé.", error: true });
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  answer = () => Promise.reject({ code: "no_cover_change" });
  expect(await gesture.undo()).toBe(false);
  expect(said().error).toBe(true);
  expect(onWritten).toHaveBeenCalledTimes(1);
});
