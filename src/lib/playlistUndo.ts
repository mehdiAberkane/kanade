// What undoes an edit of the playlists (KAN-215): another edit, or what the
// Rust side kept of it (undo.rs). Each edit then undoes the other: Ctrl+Z
// and Ctrl+Maj+Z go from one to the next, on the same playlist, its
// identifier kept.
import { count } from "./libraries";
import type { NoticeAction } from "./notices";
import type { ChosenList } from "./navigation";
import { createdId, type EditOutcome, type PlaylistEdit, type Playlists } from "./playlists";
import type { Gesture } from "./undo";

/** Said with a playlist or a folder put back: the Listes page shows it, if it is there. */
export const LIST_BACK = "kanade:list-back";

/**
 * The edit that undoes `edit`, made on `before`; null when it changed
 * nothing, or for what only the one before it undoes (an `undo`).
 */
function inverse(edit: PlaylistEdit, before: Playlists, outcome: EditOutcome): PlaylistEdit | null {
  if (outcome.undo !== null) return { kind: "undo", undo: outcome.undo };
  const at = "id" in edit ? edit.id : createdId(outcome);
  const list = before.playlists.find((p) => p.id === at);
  /** Its name as it was, if it is another one now. */
  const nameBefore = <T extends { id: number; name: string }>(was: T[], now: T[]) => {
    const [name, next] = [was, now].map((all) => all.find((one) => one.id === at)?.name);
    return name === undefined || name === next ? null : name;
  };
  switch (edit.kind) {
    case "create":
    case "import":
    case "createRule":
    case "importRule":
    case "duplicate":
      return { kind: "delete", id: createdId(outcome) };
    case "createFolder":
      return { kind: "deleteFolder", id: at };
    case "add": {
      const held = new Set(list?.tracks);
      const tracks = edit.tracks.filter((t) => !held.has(t));
      return outcome.added > 0 ? { kind: "remove", id: at, tracks } : null;
    }
    case "rename": {
      const name = nameBefore(before.playlists, outcome.playlists.playlists);
      return name === null ? null : { ...edit, name };
    }
    case "renameFolder": {
      const name = nameBefore(before.folders, outcome.playlists.folders);
      return name === null ? null : { ...edit, name };
    }
    case "moveTo":
      return list && list.folder !== edit.folder ? { ...edit, folder: list.folder } : null;
    case "setRule":
      return list?.rule ? { ...edit, rule: list.rule } : null;
    default:
      return null;
  }
}

/** What is said of an edit done, then undone, and the playlist or folder each puts back. */
interface Said {
  done: string;
  undone: string;
  back?: { way: "undo" | "redo"; list: ChosenList };
}

function sayings(edit: PlaylistEdit, before: Playlists, outcome: EditOutcome): Said {
  const { playlists: after } = outcome;
  const id = "id" in edit && edit.kind !== "duplicate" ? edit.id : createdId(outcome);
  const listIn = ({ playlists }: Playlists) => playlists.find((p) => p.id === id);
  const folderIn = ({ folders }: Playlists, of = id) =>
    String(folders.find((f) => f.id === of)?.name);
  const list: ChosenList = { kind: "playlist", id };
  const folder: ChosenList = { kind: "folder", id };
  const was = listIn(before);
  const name = String((edit.kind === "delete" ? was : listIn(after))?.name);
  switch (edit.kind) {
    case "delete":
      return {
        done: `Liste « ${name} » supprimée.`,
        undone: `Liste « ${name} » restaurée.`,
        back: { way: "undo", list },
      };
    case "createFolder":
      return {
        done: `Groupe « ${folderIn(after)} » créé.`,
        undone: `Groupe « ${folderIn(after)} » supprimé.`,
        back: { way: "redo", list: folder },
      };
    case "deleteFolder":
      return {
        done: `Groupe « ${folderIn(before)} » supprimé : ses listes restent.`,
        undone: `Groupe « ${folderIn(before)} » restauré.`,
        back: { way: "undo", list: folder },
      };
    case "renameFolder":
      return {
        done: `Le groupe « ${folderIn(before)} » s'appelle « ${folderIn(after)} ».`,
        undone: `Le groupe « ${folderIn(after)} » s'appelle de nouveau « ${folderIn(before)} ».`,
      };
    case "rename":
      return {
        done: `La liste « ${String(was?.name)} » s'appelle « ${name} ».`,
        undone: `La liste « ${name} » s'appelle de nouveau « ${String(was?.name)} ».`,
      };
    case "add":
      return {
        done: `${count(outcome.added, "morceau ajouté", "morceaux ajoutés")} à « ${name} ».`,
        undone: `${count(outcome.added, "morceau retiré", "morceaux retirés")} de « ${name} ».`,
      };
    case "remove": {
      const held = new Set(was?.tracks);
      const gone = edit.tracks.filter((t) => held.has(t)).length;
      return {
        done: `${count(gone, "morceau retiré", "morceaux retirés")} de « ${name} ».`,
        undone: `${count(gone, "morceau remis", "morceaux remis")} dans « ${name} ».`,
      };
    }
    case "reorder":
      return {
        done: `Ordre de « ${name} » changé.`,
        undone: `« ${name} » a retrouvé son ordre.`,
      };
    case "moveTo": {
      const filed = (all: Playlists, folder?: number | null) =>
        typeof folder === "number"
          ? `« ${name} » rangée dans « ${folderIn(all, folder)} ».`
          : `« ${name} » sortie de son groupe.`;
      return { done: filed(after, edit.folder), undone: filed(before, was?.folder) };
    }
    case "setRule":
      return {
        done: `Règle de « ${name} » changée.`,
        undone: `« ${name} » a retrouvé sa règle d'avant.`,
      };
    case "freeze":
      return { done: `« ${name} » est figée.`, undone: `« ${name} » suit de nouveau sa règle.` };
    default:
      return {
        done: `Liste « ${name} » créée.`,
        undone: `Liste « ${name} » supprimée.`,
        back: { way: "redo", list },
      };
  }
}

/** Shows what is back on the Listes page; elsewhere, a button to go to it. */
function offerList(list: ChosenList): NoticeAction | undefined {
  const event = new CustomEvent(LIST_BACK, { detail: list, cancelable: true });
  if (!window.dispatchEvent(event)) return undefined;
  return {
    label: list.kind === "folder" ? "Ouvrir le groupe" : "Ouvrir la liste",
    run: (go) => {
      go({ page: "playlists", list });
    },
  };
}

/** The playlists as they are now, and how an edit is made. */
export interface Editor {
  now: () => Playlists | null;
  send: (edit: PlaylistEdit) => Promise<EditOutcome>;
}

/** What undoes `edit`, made on `before`; null when it changed nothing. */
export function editGesture(
  edit: PlaylistEdit,
  before: Playlists,
  outcome: EditOutcome,
  { now, send }: Editor,
): Gesture | null {
  const first = inverse(edit, before, outcome);
  if (!first) return null;
  /** The next to make, which undoes `made`. */
  let next = first;
  let made = edit;
  const flip = async () => {
    const was = now() ?? before;
    const sent = next;
    const answer = await send(sent);
    next = inverse(sent, was, answer) ?? made;
    made = sent;
  };
  const { done, undone, back } = sayings(edit, before, outcome);
  return {
    kind: "list",
    done,
    undone,
    undo: flip,
    redo: flip,
    offer: (way) => (back?.way === way ? offerList(back.list) : undefined),
  };
}

/** Undoes an import: every playlist it made, at once. */
export function importGesture(ids: number[], { send }: Editor): Gesture {
  let undos: number[] = [];
  return {
    kind: "list",
    done: `${count(ids.length, "liste importée", "listes importées")}.`,
    undone: `${count(ids.length, "liste importée retirée", "listes importées retirées")}.`,
    undo: async () => {
      undos = [];
      for (const id of ids) undos.push(Number((await send({ kind: "delete", id })).undo));
    },
    redo: async () => {
      for (const undo of undos) await send({ kind: "undo", undo });
    },
  };
}
