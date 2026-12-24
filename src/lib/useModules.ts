import { useCallback } from "react";
import { hiding, isOpen } from "./modules";
import { useAppearance } from "./useAppearance";

/**
 * Shows the library's block of the Modules layout (KAN-157), folded or
 * hidden: what leads to a page, or to its search, would seem to do nothing.
 */
export function useOpenLibrary(): () => void {
  const { appearance, update } = useAppearance();
  const { layout, modules } = appearance;
  return useCallback(() => {
    if (layout !== "modules" || isOpen(modules, "library")) return;
    update({ modules: hiding(modules, "library", false) });
  }, [layout, modules, update]);
}
