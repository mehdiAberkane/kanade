// A cover changed, or the covers made lighter, as a gesture Ctrl+Z undoes
// (KAN-215). The cover window undoes the last change too, of another day
// maybe. Not done again: the image it was made of is not kept.
import { invoke } from "@tauri-apps/api/core";
import { forgetCovers } from "./covers";
import { count, errorText } from "./libraries";
import { say } from "./notices";
import { isWhole, reportText, type TagReport } from "./tags";
import type { Gesture } from "./undo";

const KEY = "cover";

/** Puts back the pictures the last change replaced, and says it; whether some came back. */
async function putBack(onWritten: () => void): Promise<boolean> {
  try {
    const report = await invoke<TagReport>("cover_undo");
    const back = report.written > 0;
    if (back) {
      forgetCovers();
      onWritten();
    }
    const title = back ? "Pochette d'avant remise" : "Rien n'a été rétabli";
    say({ key: KEY, text: `${title} : ${reportText(report, true)}.`, error: !isWhole(report) });
    return back;
  } catch (e) {
    say({ key: KEY, text: errorText(e), error: true });
    return false;
  }
}

/** What undoes a change of `files` covers; `done` says what it was. */
export function coverGesture(done: string, files: number, onWritten: () => void): Gesture {
  return {
    kind: "cover",
    done: `${done} : ${count(files, "fichier modifié", "fichiers modifiés")}.`,
    undone: null,
    undo: () => putBack(onWritten),
  };
}
