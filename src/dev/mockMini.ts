// The mini player's window (KAN-78), faked for the browser preview and the
// tests: what mini.rs and Tauri's window plugin do. In the preview, opening
// it goes to /mini.html and closing it back to the main page, the
// scenarios of the address kept: the two windows are two pages there.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { NOT_MINE } from "./mockLibraries";

export interface MockMini {
  handle: (cmd: string, args?: InvokeArgs) => unknown;
  /** What the windows were asked: the mini opened, pinned, closed, higher. */
  window: { opened: number; onTop: boolean | null; closed: number; next: boolean };
}

export function createMockMini(
  options: {
    /** The browser preview: the page goes to the other window's. */
    pages?: boolean;
  } = {},
): MockMini {
  const window: MockMini["window"] = { opened: 0, onTop: null, closed: 0, next: false };
  const go = (page: string) => {
    if (options.pages) globalThis.location.assign(page + globalThis.location.search);
  };

  function handle(cmd: string, args?: InvokeArgs): unknown {
    const named = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "mini_open":
        window.opened += 1;
        window.onTop = named.onTop === true;
        window.next = named.next === true;
        go("/mini.html");
        return null;
      case "mini_next":
        // Always room below: a page has no screen.
        window.next = named.show === true;
        return false;
      case "plugin:window|set_always_on_top":
        window.onTop = named.value === true;
        return null;
      case "plugin:window|close":
        // Only the mini player closes itself: the main window comes back.
        window.closed += 1;
        go("/");
        return null;
      case "plugin:window|start_dragging":
        // The window follows the mouse: nothing to fake.
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle, window };
}
