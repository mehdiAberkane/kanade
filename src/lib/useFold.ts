// What the left column folds (KAN-171): the libraries, the playlists, the
// pages of « Entretien ». Kept by the window's storage from one launch to the
// next: it is how this window is, not a setting.
import { useState } from "react";

const FOLDS = "kanade.folds";

function kept(): Record<string, unknown> {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(FOLDS) ?? "{}");
    return typeof read === "object" && read !== null ? { ...read } : {};
  } catch {
    return {};
  }
}

/** Whether a part is folded, and what folds or unfolds it. */
export function useFold(part: string, atFirst: boolean): [folded: boolean, turn: () => void] {
  const [folded, setFolded] = useState(() => {
    const value = kept()[part];
    return typeof value === "boolean" ? value : atFirst;
  });
  return [
    folded,
    () => {
      setFolded(!folded);
      try {
        localStorage.setItem(FOLDS, JSON.stringify({ ...kept(), [part]: !folded }));
      } catch {
        // Not kept: as at first at the next launch.
      }
    },
  ];
}
