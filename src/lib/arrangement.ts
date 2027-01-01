// Where the médiathèque's blocks are and how wide its columns (KAN-155):
// chosen on the Appearance page, or by dragging a column's edge. Kept with
// the appearance by the Rust side (`library/appearance.rs`), which knows the
// same places and widths. Platine (KAN-156) and the classic layout have
// their own.

export type Side = "left" | "right";
export type PlayerPlace = "bottom" | "top" | Side;
/** A column whose width can change: the pages and lists, or what plays. */
export type Column = "menu" | "now";

export interface Arrangement {
  /** A bar at the bottom or the top, or a column at one side. */
  player: PlayerPlace;
  /** The pages, the libraries and the playlists. */
  menu: Side;
  /** In pixels; null: as wide as the window has it (App.css). */
  menuWidth: number | null;
  /** The « En cours » column's, or the player's when it is a column. */
  nowWidth: number | null;
}

export const FIRST_ARRANGEMENT: Arrangement = {
  player: "bottom",
  menu: "left",
  menuWidth: null,
  nowWidth: null,
};

export const PLAYER_PLACES: { id: PlayerPlace; label: string }[] = [
  { id: "bottom", label: "En bas" },
  { id: "top", label: "En haut" },
  { id: "left", label: "À gauche" },
  { id: "right", label: "À droite" },
];

export const MENU_PLACES: { id: Side; label: string }[] = [
  { id: "left", label: "À gauche" },
  { id: "right", label: "À droite" },
];

/** The narrowest and the widest a column may be made, in pixels. */
export const WIDTHS: Record<Column, [number, number]> = {
  menu: [180, 480],
  now: [220, 520],
};

/** How wide they are at first in a large window (App.css). */
export const FIRST_WIDTHS: Record<Column, number> = { menu: 300, now: 320 };

/** The field of the arrangement and the CSS variable of each column's width. */
export const WIDTH_OF = {
  menu: { field: "menuWidth", variable: "--menu-chosen" },
  now: { field: "nowWidth", variable: "--now-chosen" },
} as const;

/** A window with no room for the player's column: it is a bar again. */
export const NO_ROOM_FOR_PLAYER = "(width < 960px)";

/**
 * A window with no room for Platine's column (KAN-156), sooner with a larger
 * text, `size` in percent.
 */
export const noRoomForDeck = (size: number) => `(width < ${String(Math.round(8.6 * size))}px)`;

/**
 * A window too low for the whole left column (KAN-192): its pages are a row
 * of pictures, so that the médiathèque has the height. Sooner with a larger
 * text, as Platine's column.
 */
export const lowWindow = (size: number) => `(height < ${String(Math.round(7.6 * size))}px)`;

/** A window too narrow for it: a rail of pictures, which opens the médiathèque beside it. */
export const narrowWindow = (size: number) => `(width < ${String(9 * size)}px)`;

/** Where each block is shown, in a window with room for them all or not. */
export interface Places {
  player: "bottom" | "top" | "column";
  menu: Side;
  /** The « En cours » column, or the player's in its place. */
  now: Side;
}

export function placesOf({ player, menu }: Arrangement, narrow: boolean): Places {
  const opposite = menu === "left" ? "right" : "left";
  if (player === "top" || player === "bottom") return { player, menu, now: opposite };
  return narrow
    ? { player: "bottom", menu, now: opposite }
    : { player: "column", menu, now: player };
}

/**
 * The columns from left to right, in the order of the page's elements too, so
 * that the keyboard goes through them as they are seen. At the same side, the
 * player is at the window's edge, the menu beside the page.
 */
export function columnsOf({ menu, now }: Places): (Column | "page")[] {
  const columns: (Column | "page")[] = ["page"];
  if (menu === "left") columns.unshift("menu");
  else columns.push("menu");
  if (now === "left") columns.unshift("now");
  else columns.push("now");
  return columns;
}

/** A width the column may have, in whole pixels. */
export function clampWidth(column: Column, width: number): number {
  const [least, most] = WIDTHS[column];
  return Math.min(most, Math.max(least, Math.round(width)));
}

/** What was kept, made safe as the Rust side does. */
export function checkedArrangement(value: unknown): Arrangement {
  const given = (typeof value === "object" && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const width = (column: Column, kept: unknown) =>
    typeof kept === "number" && Number.isFinite(kept) ? clampWidth(column, kept) : null;
  return {
    player: PLAYER_PLACES.find((p) => p.id === given.player)?.id ?? FIRST_ARRANGEMENT.player,
    menu: MENU_PLACES.find((m) => m.id === given.menu)?.id ?? FIRST_ARRANGEMENT.menu,
    menuWidth: width("menu", given.menuWidth),
    nowWidth: width("now", given.nowWidth),
  };
}

/** Nothing moved nor made wider since the first launch. */
export function isFirstArrangement(arrangement: Arrangement): boolean {
  return (
    arrangement.player === FIRST_ARRANGEMENT.player &&
    arrangement.menu === FIRST_ARRANGEMENT.menu &&
    arrangement.menuWidth === null &&
    arrangement.nowWidth === null
  );
}

/** The widths chosen, for App.css, which keeps them to what the window allows. */
export function applyWidths(root: HTMLElement, arrangement: Arrangement): void {
  for (const { field, variable } of Object.values(WIDTH_OF)) {
    const width = arrangement[field];
    if (width === null) root.style.removeProperty(variable);
    else root.style.setProperty(variable, `${String(width)}px`);
  }
}

const NAMES: Record<Column | "page", string> = {
  menu: "le menu",
  page: "la page",
  now: "« En cours »",
};

/** The arrangement in words, for who does not see its small picture. */
export function arrangementText(places: Places): string {
  const column = places.player === "column";
  const names = columnsOf(places).map((c) => (c === "now" && column ? "le lecteur" : NAMES[c]));
  const bar = column ? "" : `, le lecteur en ${places.player === "top" ? "haut" : "bas"}`;
  return `De gauche à droite : ${names.join(", ")}${bar}.`;
}
