/**
 * Where a menu opened at the mouse goes (KAN-136), as Windows and the
 * browsers place theirs: its top left corner at the pointer; above the
 * pointer when the room below is short, to its left when the room on the
 * right is; against the window's edge when neither side has the room. It is
 * never taller nor wider than the window: it scrolls then.
 */

/** Space kept between a menu and the window's edge. */
export const EDGE = 8;

export interface Size {
  width: number;
  height: number;
}

/** In the window's coordinates: the menu is `position: fixed`. */
export interface MenuPlace {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
}

/**
 * Where a menu `length` long starts along one side of the window, `room`
 * long, opened at `at`: after the pointer, else before it, else against the
 * far edge (the near one when it fills the window).
 */
function along(at: number, length: number, room: number): number {
  const pointer = Math.min(Math.max(at, 0), room);
  if (pointer + length <= room - EDGE) return pointer;
  if (pointer - length >= EDGE) return pointer - length;
  return Math.max(EDGE, room - EDGE - length);
}

/** Space between a button and the menu it opens. */
const UNDER = 4;

/** A button's sides, in the window's coordinates. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * The place of a menu of this `size` opened from a button (KAN-170): under
 * it, their left sides aligned, or their right ones near the window's edge;
 * above it when the room under it is short, and there is more above.
 */
export function placeUnder(button: Box, size: Size, view: Size): MenuPlace {
  const maxWidth = Math.max(0, view.width - 2 * EDGE);
  const width = Math.min(size.width, maxWidth);
  const under = view.height - EDGE - (button.bottom + UNDER);
  const above = button.top - UNDER - EDGE;
  const up = size.height > under && above > under;
  // What does not fit scrolls: the menu never covers its button.
  const maxHeight = Math.max(0, up ? above : under);
  return {
    left: Math.max(
      EDGE,
      button.left + width <= view.width - EDGE ? button.left : button.right - width,
    ),
    top: up ? button.top - UNDER - Math.min(size.height, maxHeight) : button.bottom + UNDER,
    maxWidth,
    maxHeight,
  };
}

/** Where a sub-menu goes: beside its entry, whose `sides` are in the window's coordinates. */
export interface Sides {
  left: number;
  right: number;
  top: number;
}

/**
 * The place of a sub-menu of this `size`: on the right of its entry, its
 * first one at the entry's height; on its left when the right has no room;
 * raised as much as the window's bottom asks for.
 */
export function placeBeside(entry: Sides, size: Size, view: Size): MenuPlace {
  const maxWidth = Math.max(0, view.width - 2 * EDGE);
  const maxHeight = Math.max(0, view.height - 2 * EDGE);
  const width = Math.min(size.width, maxWidth);
  const height = Math.min(size.height, maxHeight);
  const last = Math.max(EDGE, view.width - EDGE - width);
  const left =
    entry.right > last && entry.left - width >= EDGE
      ? entry.left - width
      : Math.min(entry.right, last);
  return {
    left,
    top: Math.max(EDGE, Math.min(entry.top, view.height - EDGE - height)),
    maxWidth,
    maxHeight,
  };
}

/** The place of a menu of this `size` opened at (`x`, `y`), in a window of `view`. */
export function placeMenu(x: number, y: number, size: Size, view: Size): MenuPlace {
  const maxWidth = Math.max(0, view.width - 2 * EDGE);
  const maxHeight = Math.max(0, view.height - 2 * EDGE);
  return {
    left: along(x, Math.min(size.width, maxWidth), view.width),
    top: along(y, Math.min(size.height, maxHeight), view.height),
    maxWidth,
    maxHeight,
  };
}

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
export function putMenu(menu: HTMLElement, at: (size: Size, view: Size) => MenuPlace) {
  const { left, top, maxWidth, maxHeight } = at(naturalSize(menu), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  menu.style.left = `${String(left)}px`;
  menu.style.top = `${String(top)}px`;
  menu.style.maxWidth = `${String(maxWidth)}px`;
  menu.style.maxHeight = `${String(maxHeight)}px`;
}
