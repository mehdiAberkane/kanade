import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { KeyboardEvent, PointerEvent, ReactElement, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { placeBeside, placeMenu, placeUnder, type MenuPlace, type Size } from "../lib/menuPlace";
import { Icon, type IconName } from "./Icon";

/** The keys an entry says, and their names for a screen reader. */
const KEYS = {
  Entrée: "Enter",
  "Ctrl+Entrée": "Control+Enter",
  Suppr: "Delete",
} as const;

/** An entry of a menu. */
export interface MenuEntry {
  label: string;
  /** What it does; an entry with a `panel` may do nothing else. */
  run?: () => void;
  /** Shown in the menu in place of its entries (choosing a playlist); `done` closes it. */
  panel?: (done: () => void) => ReactNode;
  icon?: IconName;
  /** The key that does the same without the menu, said on its right. */
  keys?: keyof typeof KEYS;
  /** More about it, under the mouse. */
  hint?: string;
  /** One of a few choices: whether it is the one in use. */
  checked?: boolean;
  /** It takes something away: in red. */
  danger?: boolean;
  /** Greyed: why it cannot be used now. */
  why?: string | null;
  /** The menu stays: `run` closes it, or says something in it. */
  stays?: boolean;
}

/** An entry that opens others beside it. */
export interface SubMenu {
  label: string;
  icon?: IconName;
  groups: MenuGroup[];
}

/**
 * Entries that go together, a line between them and the next ones. What is
 * not there now (`false`, `null`) is left out, and a group left empty too.
 */
export type MenuGroup = (MenuEntry | SubMenu | ReactElement | false | null | undefined)[];

const ITEMS = "[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]";
/** Entries side by side (a rating's stars): one stop of ↑ and ↓, ← and → go along it. */
const ALONG = ".menu-along";

/** How long the mouse stays on an entry before its sub-menu opens, or the one open closes. */
const HOVER_MS = 150;

/** The sub-menu open, by its entry's name; `focus`: the keyboard goes into it. */
interface Opened {
  label: string;
  focus: boolean;
}

interface Shared {
  opened: Opened | null;
  open: (opened: Opened) => void;
  /** The entry whose panel is shown, by its name. */
  panel: string | null;
  showPanel: (label: string) => void;
  /** Closes the whole menu. */
  close: () => void;
}

const nothing = () => undefined;

const MenuContext = createContext<Shared>({
  opened: null,
  open: nothing,
  panel: null,
  showPanel: nothing,
  close: nothing,
});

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

/** Puts a menu where `at` says, in the window. */
function place(menu: HTMLElement, at: (size: Size, view: Size) => MenuPlace) {
  const { left, top, maxWidth, maxHeight } = at(naturalSize(menu), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  menu.style.left = `${String(left)}px`;
  menu.style.top = `${String(top)}px`;
  menu.style.maxWidth = `${String(maxWidth)}px`;
  menu.style.maxHeight = `${String(maxHeight)}px`;
}

const opensMore = (entry: Element) => entry.getAttribute("aria-haspopup") === "menu";

const itemsOf = (menu: Element) => [...menu.querySelectorAll<HTMLElement>(ITEMS)];

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** ↑ ↓ from an entry to the next, ← → along those side by side; whether it moved. */
function step(menu: HTMLElement, key: string): boolean {
  const here = document.activeElement as HTMLElement;
  // A name being typed (a new playlist) keeps its keys.
  if (!(key in STEPS) || here.matches("input")) return false;
  const by = STEPS[key];
  const row = here.closest(ALONG);
  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (!row) return false;
    const along = itemsOf(row);
    along[(along.indexOf(here) + by + along.length) % along.length].focus();
    return true;
  }
  // One stop for each row: its first entry.
  const first = (item: HTMLElement) => {
    const beside = item.closest(ALONG);
    return beside ? itemsOf(beside)[0] : item;
  };
  const stops = [...new Set(itemsOf(menu).map(first))];
  stops[(stops.indexOf(first(here)) + by + stops.length) % stops.length].focus();
  return true;
}

/** The mouse, or the button that opens the menu: it goes under it. */
type From =
  | { x: number; y: number; from?: undefined }
  | { from: RefObject<HTMLElement | null>; x?: undefined; y?: undefined };

/**
 * A menu opened by a right click, or by a button. It is drawn on the page itself, out of
 * the columns: a panel of glass (`backdrop-filter`, KAN-116) would place a
 * `position: fixed` menu from its own corner, not the window's (KAN-136).
 */
export function Menu({
  x,
  y,
  from,
  label,
  onClose,
  children,
}: From & {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  /** Drawn again, so placed again, when the window changes size. */
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [panel, showPanel] = useState<string | null>(null);
  const hover = useRef<number | undefined>(undefined);

  // Again once a panel takes the place of its entries.
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>(ITEMS)?.focus();
  }, [panel]);

  // After every drawing, before it shows: what it holds changes its size
  // (choosing a playlist, an error).
  useLayoutEffect(() => {
    if (!menu.current) return;
    const button = from?.current?.getBoundingClientRect();
    place(menu.current, (size, view) =>
      button ? placeUnder(button, size, view) : placeMenu(x ?? 0, y ?? 0, size, view),
    );
  });

  // The window changing size: kept in it rather than closed, as WebView2
  // may resize a window that is still settling.
  useEffect(() => {
    window.addEventListener("resize", redraw);
    return () => {
      window.removeEventListener("resize", redraw);
      window.clearTimeout(hover.current);
    };
  }, []);

  useEffect(() => {
    // Its sub-menu is beside it on the page, not in it. The button it is
    // opened from closes it by itself.
    const outside = (event: globalThis.MouseEvent) => {
      const target = event.target as Element;
      if (!target.closest(".track-menu") && !from?.current?.contains(target)) onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("mousedown", outside);
    };
  }, [onClose, from]);

  // What happens in a sub-menu comes here too: it is a child of this one,
  // wherever it is drawn.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    const inside = event.currentTarget.contains(event.target as Node);
    if (key === "Tab" || (key === "Escape" && inside)) onClose();
    else if (!inside && (key === "Escape" || key === "ArrowLeft")) {
      // Back on its entry.
      event.currentTarget.querySelector<HTMLElement>("[aria-expanded=true]")?.focus();
      setOpened(null);
    } else {
      const here = (event.target as HTMLElement).closest<HTMLElement>("[role=menu]");
      if (key === "ArrowRight" && opensMore(event.target as Element)) {
        (event.target as HTMLElement).click();
      } else if (!here || !step(here, key)) return;
    }
    event.preventDefault();
  }

  /** The mouse resting on an entry opens its sub-menu, or closes another's. */
  function onPointerOver(event: PointerEvent<HTMLDivElement>) {
    window.clearTimeout(hover.current);
    const entry = (event.target as Element).closest<HTMLElement>(ITEMS);
    // In the sub-menu, or on the way to it.
    if (!entry || !event.currentTarget.contains(entry)) return;
    hover.current = window.setTimeout(() => {
      const label = entry.dataset.sub;
      if (label === opened?.label) return;
      // The one that closes had the keyboard: it goes where the mouse is.
      if (!menu.current?.contains(document.activeElement)) entry.focus();
      setOpened(label === undefined ? null : { label, focus: false });
    }, HOVER_MS);
  }

  const shared = useMemo(() => {
    // Clicked before the mouse rested there: what that would have done is done.
    const open = (next: Opened) => {
      window.clearTimeout(hover.current);
      setOpened(next);
    };
    return { opened, open, panel, showPanel, close: onClose };
  }, [opened, panel, onClose]);
  return createPortal(
    <div
      ref={menu}
      className="track-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerOver={onPointerOver}
      // The browser's own: Windows asks for it as the menu's key comes up,
      // on what this menu has just given the keyboard to.
      onContextMenu={(event) => {
        event.preventDefault();
      }}
    >
      <MenuContext.Provider value={shared}>{children}</MenuContext.Provider>
    </div>,
    document.body,
  );
}

const isSub = (entry: MenuEntry | SubMenu): entry is SubMenu => "groups" in entry;

/** Its entries that are there now, the sub-menus left empty aside. */
function present(group: MenuGroup): (MenuEntry | SubMenu | ReactElement)[] {
  return group.filter(
    (entry) =>
      Boolean(entry) &&
      (isValidElement(entry) ||
        !isSub(entry as MenuEntry | SubMenu) ||
        (entry as SubMenu).groups.some((inner) => present(inner).length > 0)),
  ) as (MenuEntry | SubMenu | ReactElement)[];
}

const isEntry = (entry: MenuEntry | SubMenu | ReactElement): entry is MenuEntry =>
  !isValidElement(entry) && !isSub(entry);

/**
 * The entries of a menu, a line between the groups; it closes as one is
 * chosen, or shows that one's panel.
 */
export function MenuGroups({ groups }: { groups: MenuGroup[] }) {
  const { panel, close } = useContext(MenuContext);
  const there = groups.map(present);
  const chosen = there.flat().find((entry) => isEntry(entry) && entry.label === panel) as
    MenuEntry | undefined;
  if (chosen?.panel) return chosen.panel(close);
  return there
    .filter((group) => group.length > 0)
    .map((group, i) => (
      <div key={i} className="menu-group" role="none">
        {i > 0 && <hr className="menu-line" />}
        {group.map((entry) => {
          if (isValidElement(entry)) return entry;
          return isSub(entry) ? (
            <SubEntry key={entry.label} entry={entry} />
          ) : (
            <Entry key={entry.label} entry={entry} />
          );
        })}
      </div>
    ));
}

function Entry({ entry }: { entry: MenuEntry }) {
  const { close, showPanel } = useContext(MenuContext);
  const { label, run, panel, icon, checked, keys, hint, danger, why, stays } = entry;
  const reason = useId();
  const greyed = Boolean(why);
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      className={["menu-entry", danger && "menu-danger", greyed && "menu-greyed"]
        .filter(Boolean)
        .join(" ")}
      title={hint}
      aria-label={greyed ? label : undefined}
      aria-disabled={why === undefined ? undefined : greyed}
      aria-describedby={greyed ? reason : undefined}
      aria-keyshortcuts={keys && KEYS[keys]}
      onClick={() => {
        if (greyed) return;
        run?.();
        if (panel) showPanel(label);
        else if (!stays) close();
      }}
    >
      {icon && <Icon name={icon} size={16} />}
      {checked !== undefined && (
        <span className="menu-check">{checked && <Icon name="check" size={16} />}</span>
      )}
      <span className="menu-label">
        {label}
        {greyed && (
          <span id={reason} className="menu-why">
            {why}
          </span>
        )}
      </span>
      {keys && <kbd aria-hidden="true">{keys}</kbd>}
    </button>
  );
}

function SubEntry({ entry }: { entry: SubMenu }) {
  const { opened, open } = useContext(MenuContext);
  const button = useRef<HTMLButtonElement>(null);
  const here = opened?.label === entry.label ? opened : null;
  return (
    <>
      <button
        ref={button}
        type="button"
        role="menuitem"
        className="menu-entry"
        aria-haspopup="menu"
        aria-expanded={here !== null}
        data-sub={entry.label}
        onClick={() => {
          open({ label: entry.label, focus: true });
        }}
      >
        {entry.icon && <Icon name={entry.icon} size={16} />}
        <span className="menu-label">{entry.label}</span>
        <Icon name="forward" size={14} />
      </button>
      {here && <SubMenuPanel entry={entry} from={button} focus={here.focus} />}
    </>
  );
}

/** The entries of a sub-menu, beside the one that opens it. */
function SubMenuPanel({
  entry,
  from,
  focus,
}: {
  entry: SubMenu;
  from: RefObject<HTMLElement | null>;
  focus: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!panel.current || !from.current) return;
    const { left, right, top } = from.current.getBoundingClientRect();
    place(panel.current, (size, view) => placeBeside({ left, right, top }, size, view));
  });
  useEffect(() => {
    if (focus) panel.current?.querySelector<HTMLElement>(ITEMS)?.focus();
  }, [focus]);
  return createPortal(
    <div
      ref={panel}
      className="track-menu sub-menu"
      role="menu"
      aria-label={entry.label}
      tabIndex={-1}
    >
      <MenuGroups groups={entry.groups} />
    </div>,
    document.body,
  );
}
