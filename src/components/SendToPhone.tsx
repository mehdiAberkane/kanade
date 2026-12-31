// « Envoyer vers le téléphone » (KAN-61): in a track's menu and in « Plus » on
// the pages of an album, an artist, a genre, a folder or a playlist. It sends
// at once; greyed, it says why (no phone linked, the phone or the folder
// away, a sending already running).
import { awayReason } from "../lib/phone";
import { usePhoning, type PhoneTarget } from "../lib/usePhone";
import type { MenuEntry } from "./Menu";

/**
 * The entry of a menu; null without a phone to look for. `label`, unless the
 * menu's title already says « Envoyer ».
 */
export function usePhoneEntry(
  target: () => PhoneTarget,
  label = "Vers le téléphone",
): (MenuEntry & { why: string | null }) | null {
  const phoning = usePhoning();
  if (!phoning) return null;
  return {
    label,
    why: phoning.busy ? "Un envoi vers le téléphone est déjà en cours." : awayReason(phoning.state),
    run: () => {
      phoning.send(target());
    },
  };
}
