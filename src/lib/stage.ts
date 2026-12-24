// The Scène (KAN-158): the music over the whole screen, for listening rather
// than looking for something. « Stage » in the code, where a scene is a
// palette's picture (appearance.ts). What opens and closes it: F11, the
// player's button, Escape. The page stays as it was behind it, out of sight,
// and the window comes back to its size before the page shows again.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";

/** The window is waited for this long, to be back at its size. */
const BACK_MS = 600;

export interface Stage {
  open: boolean;
  /** Opened, or closed: F11 and the player's button. */
  toggle: () => void;
  /** Back to the page, then `next`; at once when the page already shows. */
  leave: (next?: () => void) => void;
}

export const StageContext = createContext<Stage>({
  open: false,
  toggle: () => undefined,
  leave: (next) => next?.(),
});

export function useStage(): Stage {
  return useContext(StageContext);
}

/** What the page comes back to: the window's size, and what had the focus. */
interface Before {
  width: number;
  height: number;
  focus: HTMLElement;
}

/** Refused by Windows, or without a window: the Scène shows in the window. */
async function fullScreen(on: boolean): Promise<void> {
  try {
    await invoke("window_full_screen", { on });
  } catch {
    // As said: it shows all the same.
  }
}

/** Once the window is at its size again: at once when it never changed. */
function sizeBack({ width, height }: Before): Promise<void> {
  const back = () => window.innerWidth === width && window.innerHeight === height;
  if (back()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(late);
      window.removeEventListener("resize", check);
      resolve();
    };
    const check = () => {
      if (back()) done();
    };
    const late = setTimeout(done, BACK_MS);
    window.addEventListener("resize", check);
  });
}

/**
 * The Scène of the window. `page`: what it hides. `behind` is its style
 * meanwhile: out of sight, so out of the keyboard's and the screen readers'
 * reach, and at the size it had: its lists keep their place while the window
 * is as large as the screen.
 */
export function useStageState(page: RefObject<HTMLElement | null>): {
  stage: Stage;
  behind: CSSProperties | undefined;
} {
  const [behind, setBehind] = useState<CSSProperties>();
  const before = useRef<Before>(null);
  const leaving = useRef(false);
  const after = useRef<() => void>(undefined);

  const leave = useCallback((next?: () => void) => {
    const from = before.current;
    if (!from) {
      next?.();
      return;
    }
    after.current = next ?? after.current;
    if (leaving.current) return;
    leaving.current = true;
    void fullScreen(false)
      .then(() => sizeBack(from))
      .then(() => {
        before.current = null;
        leaving.current = false;
        // The page shows before anything in it takes the focus.
        flushSync(() => {
          setBehind(undefined);
        });
        const then = after.current;
        after.current = undefined;
        if (then) then();
        else from.focus.focus({ preventScroll: true });
      });
  }, []);

  const toggle = useCallback(() => {
    if (before.current) {
      leave();
      return;
    }
    before.current = {
      width: window.innerWidth,
      height: window.innerHeight,
      // The body when nothing has it.
      focus: document.activeElement as HTMLElement,
    };
    const { width, height } = getComputedStyle(page.current as HTMLElement);
    setBehind({ visibility: "hidden", width, height });
    void fullScreen(true);
  }, [page, leave]);

  const open = behind !== undefined;
  const stage = useMemo(() => ({ open, toggle, leave }), [open, toggle, leave]);
  return { stage, behind };
}
