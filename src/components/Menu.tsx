import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { placeMenu, type Size } from "../lib/menuPlace";

/** An entry of a menu. */
export interface MenuEntry {
  label: string;
  run: () => void;
}

const ITEMS = "[role=menuitem], [role=menuitemradio]";

/**
 * The menu's size with nothing holding it: its content, borders and scroll
 * bar included, whatever height or width it was given before.
 */
function naturalSize(menu: HTMLElement): Size {
  return {
    width: menu.scrollWidth + menu.offsetWidth - menu.clientWidth,
    height: menu.scrollHeight + menu.offsetHeight - menu.clientHeight,
  };
}

/** Puts the menu opened at (`x`, `y`) where it goes in the window (KAN-136). */
function place(menu: HTMLElement, x: number, y: number) {
  const at = placeMenu(x, y, naturalSize(menu), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  menu.style.left = `${String(at.left)}px`;
  menu.style.top = `${String(at.top)}px`;
  menu.style.maxWidth = `${String(at.maxWidth)}px`;
  menu.style.maxHeight = `${String(at.maxHeight)}px`;
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * A menu opened by a right click. It is drawn on the page itself, out of
 * the columns: a panel of glass (`backdrop-filter`, KAN-116) would place a
 * `position: fixed` menu from its own corner, not the window's (KAN-136).
 */
export function Menu({
  x,
  y,
  label,
  step,
  onClose,
  children,
}: {
  x: number;
  y: number;
  label: string;
  /** What it shows: once it changes, the keyboard goes to its first entry. */
  step?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  /** Drawn again, so placed again, when the window changes size. */
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>(ITEMS)?.focus();
  }, [step]);

  // After every drawing, before it shows: what it holds changes its size
  // (choosing a playlist, an error).
  useLayoutEffect(() => {
    if (menu.current) place(menu.current, x, y);
  });

  // The window changing size: kept in it rather than closed, as WebView2
  // may resize a window that is still settling.
  useEffect(() => {
    window.addEventListener("resize", redraw);
    return () => {
      window.removeEventListener("resize", redraw);
    };
  }, []);

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("mousedown", outside);
    };
  }, [onClose]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose();
    } else if (event.key in STEPS) {
      // Left and right too, along the stars.
      event.preventDefault();
      const by = STEPS[event.key];
      items[(at + by + items.length) % items.length].focus();
    }
  }

  return createPortal(
    <div
      ref={menu}
      className="track-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // The browser's own: Windows asks for it as the menu's key comes up,
      // on what this menu has just given the keyboard to.
      onContextMenu={(event) => {
        event.preventDefault();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Entries of a menu, which closes as one is chosen. */
export function MenuEntries({ entries, onClose }: { entries: MenuEntry[]; onClose: () => void }) {
  return entries.map(({ label, run }) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      onClick={() => {
        run();
        onClose();
      }}
    >
      {label}
    </button>
  ));
}
