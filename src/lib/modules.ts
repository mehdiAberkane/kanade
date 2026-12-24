// The blocks of the Modules layout (KAN-157): the player, the equalizer, the
// queue and the library, stacked in one to three columns that the user
// arranges. Pure functions: ModulesFrame draws them. Kept with the appearance
// by the Rust side (`library/appearance.rs`), which checks the same things.

export type ModuleId = "player" | "equalizer" | "queue" | "library";

export interface Modules {
  /** From left to right, each from top to bottom; every module once. */
  columns: ModuleId[][];
  /** Only their title is shown. */
  folded: ModuleId[];
  /** Not shown; their place in `columns` is kept for their return. */
  hidden: ModuleId[];
}

/** Its name, then « déplacer … », « replier … »: the name with its article. */
export const MODULES: { id: ModuleId; label: string; the: string }[] = [
  { id: "player", label: "Lecteur", the: "le lecteur" },
  { id: "equalizer", label: "Égaliseur", the: "l'égaliseur" },
  { id: "queue", label: "File d'attente", the: "la file d'attente" },
  { id: "library", label: "Bibliothèque", the: "la bibliothèque" },
];

const IDS = MODULES.map((m) => m.id);

const MOST_COLUMNS = 3;

export const FIRST_MODULES: Modules = {
  columns: [["player", "equalizer", "queue"], ["library"]],
  folded: [],
  hidden: [],
};

/**
 * Where a module goes: over or under another in its column, or in a new
 * column beside the other's.
 */
export interface Spot {
  beside: ModuleId;
  where: "above" | "below" | "left" | "right";
}

export type Move = "up" | "down" | "left" | "right";

/** A window with no room for three columns, or two: `size`, the text's, in percent. */
export const noRoomForThree = (size: number) => `(width < ${String(11 * size)}px)`;
export const noRoomForTwo = (size: number) => `(width < ${String(7 * size)}px)`;

export const isOpen = (modules: Modules, id: ModuleId) =>
  !modules.folded.includes(id) && !modules.hidden.includes(id);

/** The columns with something to show, without what is hidden. */
export function shownColumns({ columns, hidden }: Modules): ModuleId[][] {
  return columns
    .map((column) => column.filter((id) => !hidden.includes(id)))
    .filter((column) => column.length > 0);
}

/**
 * The modules in `most` columns at most: the last columns without the library
 * are stacked in one, which keeps the library its room.
 */
export function fitted(modules: Modules, most: number): Modules {
  let { columns } = modules;
  while (shownColumns({ ...modules, columns }).length > most) {
    const shown = columns
      .map((_, at) => at)
      .filter((at) => columns[at].some((id) => !modules.hidden.includes(id)));
    const others = shown.filter((at) => !columns[at].includes("library"));
    const [into, last] = (others.length > 1 ? others : shown).slice(-2);
    columns = columns
      .map((column, at) => (at === into ? [...column, ...columns[last]] : column))
      .filter((_, at) => at !== last);
  }
  return columns === modules.columns ? modules : { ...modules, columns };
}

/** `id` taken from where it is and put at `spot`; as it was if nothing moves. */
export function placed(modules: Modules, id: ModuleId, spot: Spot): Modules {
  if (spot.beside === id) return modules;
  const columns = modules.columns
    .map((column) => column.filter((other) => other !== id))
    .filter((column) => column.length > 0);
  const at = columns.findIndex((column) => column.includes(spot.beside));
  if (spot.where === "left" || spot.where === "right") {
    columns.splice(spot.where === "left" ? at : at + 1, 0, [id]);
  } else {
    const row = columns[at].indexOf(spot.beside);
    columns[at].splice(spot.where === "above" ? row : row + 1, 0, id);
  }
  // A column of hidden modules only may make one too many: with its neighbour.
  while (columns.length > MOST_COLUMNS) {
    const unseen = columns.findIndex((c) => c.every((other) => modules.hidden.includes(other)));
    const [gone] = columns.splice(unseen, 1);
    columns[Math.max(0, unseen - 1)].push(...gone);
  }
  return sameColumns(columns, modules.columns) ? modules : { ...modules, columns };
}

/**
 * Where an arrow takes a module, null at the end of its way. Sideways, it goes
 * from a column to the next through one of its own while there is room for
 * one: every arrangement can be reached with the arrows.
 */
export function spotAfter(modules: Modules, id: ModuleId, move: Move, most: number): Spot | null {
  const columns = shownColumns(modules);
  const at = columns.findIndex((column) => column.includes(id));
  const column = columns[at];
  const row = column.indexOf(id);
  if (move === "up") return row > 0 ? { beside: column[row - 1], where: "above" } : null;
  if (move === "down") {
    return row < column.length - 1 ? { beside: column[row + 1], where: "below" } : null;
  }
  if (column.length > 1 && columns.length < most) {
    return { beside: column[row === 0 ? 1 : 0], where: move };
  }
  const to = move === "left" ? at - 1 : at + 1;
  if (to < 0 || to >= columns.length) return null;
  const next = columns[to];
  return row < next.length
    ? { beside: next[row], where: "above" }
    : { beside: next[next.length - 1], where: "below" };
}

/** Folded to its title, or opened again. */
export function folding(modules: Modules, id: ModuleId, folded: boolean): Modules {
  return { ...modules, folded: withOrWithout(modules.folded, id, folded) };
}

/** Taken off the window; back, it is open. */
export function hiding(modules: Modules, id: ModuleId, hidden: boolean): Modules {
  return {
    ...modules,
    folded: withOrWithout(modules.folded, id, false),
    hidden: withOrWithout(modules.hidden, id, hidden),
  };
}

/** In the modules' own order, so that two same choices are written the same. */
function withOrWithout(ids: ModuleId[], id: ModuleId, has: boolean): ModuleId[] {
  return IDS.filter((other) => (other === id ? has : ids.includes(other)));
}

/**
 * The modules of a column that share the height left by the others: the
 * library and the queue, whose lists fill it, else the player, whose cover
 * grows, else the equalizer. None when all are folded.
 */
export function growing(modules: Modules, column: ModuleId[]): ModuleId[] {
  const open = column.filter((id) => isOpen(modules, id));
  const lists = open.filter((id) => id === "library" || id === "queue");
  return lists.length > 0 ? lists : open.slice(0, 1);
}

/**
 * How wide a column is: « wide » shares the width the others leave, « side »
 * has its own, « folded » only its titles'. The library is the wide one;
 * without it, every column with a module open is.
 */
export function widthOf(modules: Modules, column: ModuleId[]): "wide" | "side" | "folded" {
  if (!column.some((id) => isOpen(modules, id))) return "folded";
  return column.includes("library") || !isOpen(modules, "library") ? "wide" : "side";
}

/** Where a module is, for who does not see it move. */
export function placeText(modules: Modules, id: ModuleId): string {
  const columns = shownColumns(modules);
  const at = columns.findIndex((column) => column.includes(id));
  const { label } = MODULES[IDS.indexOf(id)];
  const row = columns[at].indexOf(id) + 1;
  return `${label} : colonne ${String(at + 1)} sur ${String(columns.length)}, bloc ${String(row)} sur ${String(columns[at].length)}.`;
}

function sameColumns(a: ModuleId[][], b: ModuleId[][]): boolean {
  return a.length === b.length && a.every((column, i) => column.join() === b[i].join());
}

export function isFirstModules({ columns, folded, hidden }: Modules): boolean {
  return folded.length === 0 && hidden.length === 0 && sameColumns(columns, FIRST_MODULES.columns);
}

/**
 * What was kept, made safe as the Rust side does: columns that do not hold
 * every module once give way to the first ones, with nothing folded nor hidden.
 */
export function checkedModules(value: unknown): Modules {
  const given = (typeof value === "object" && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const known = (kept: unknown) => IDS.filter((id) => Array.isArray(kept) && kept.includes(id));
  const columns = Array.isArray(given.columns) ? (given.columns as unknown[]) : [];
  const whole =
    columns.length <= MOST_COLUMNS &&
    columns.every((column) => Array.isArray(column) && column.length > 0) &&
    [...columns.flat()].sort().join() === [...IDS].sort().join();
  if (!whole) return FIRST_MODULES;
  return {
    columns: columns as ModuleId[][],
    folded: known(given.folded),
    hidden: known(given.hidden),
  };
}

/** Where each column and its modules are on the screen, for a drag. */
export interface ColumnBox {
  left: number;
  right: number;
  modules: { id: ModuleId; top: number; bottom: number }[];
}

/** How near a column's side a module dropped makes one of its own, in pixels. */
const SIDE = 28;

/**
 * Where a module dragged to `x`, `y` would go: beside a column near one of its
 * sides, else in the column under it, above the first module whose middle is
 * lower. Null where it already is. `sideways`: it was moved to a side too. Its
 * handle is near one, and a module pulled straight down keeps to its column.
 */
export function spotAt(
  modules: Modules,
  boxes: ColumnBox[],
  id: ModuleId,
  { x, y, sideways }: { x: number; y: number; sideways: boolean },
  most: number,
): Spot | null {
  const others = boxes
    .map((box) => ({ ...box, modules: box.modules.filter((m) => m.id !== id) }))
    .filter((box) => box.modules.length > 0);
  if (others.length === 0) return null;
  let spot: Spot | undefined;
  if (sideways && others.length < most) {
    const last = others[others.length - 1];
    const before = others.find(
      (box) => x < box.left + SIDE && (x > box.left - SIDE || box === others[0]),
    );
    if (before) spot = { beside: before.modules[0].id, where: "left" };
    else if (x > last.right - SIDE) spot = { beside: last.modules[0].id, where: "right" };
  }
  if (!spot) {
    const away = (box: ColumnBox) => Math.max(box.left - x, x - box.right, 0);
    const over = others.reduce((best, box) => (away(box) < away(best) ? box : best));
    const under = over.modules.find((m) => y < (m.top + m.bottom) / 2);
    spot = under
      ? { beside: under.id, where: "above" }
      : { beside: over.modules[over.modules.length - 1].id, where: "below" };
  }
  return placed(modules, id, spot) === modules ? null : spot;
}
