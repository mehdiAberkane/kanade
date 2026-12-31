// « Envoyer vers le téléphone » (KAN-61): in a track's menu and on the pages
// of an album, an artist, a genre, a folder or a playlist. It sends at
// once; greyed, it says why (no phone linked, the phone or the folder
// away, a sending already running).
import { awayReason } from "../lib/phone";
import { usePhoning, type PhoneTarget } from "../lib/usePhone";
import type { MenuEntry } from "./Menu";

const LABEL = "Envoyer vers le téléphone";

/** Why the entry is greyed, or null. */
function useWhy(): { why: string | null; send: ((target: PhoneTarget) => void) | null } {
  const phoning = usePhoning();
  if (!phoning) return { why: null, send: null };
  const why = phoning.busy
    ? "Un envoi vers le téléphone est déjà en cours."
    : awayReason(phoning.state);
  return { why, send: phoning.send };
}

/** The entry of a menu whose title says « Envoyer »; null without a phone to look for. */
export function usePhoneEntry(target: () => PhoneTarget): MenuEntry | null {
  const { why, send } = useWhy();
  if (!send) return null;
  return {
    label: "Vers le téléphone",
    why,
    run: () => {
      send(target());
    },
  };
}

/** The button of a page; greyed also when there is nothing to send. */
export function SendToPhoneButton({ target }: { target: () => PhoneTarget }) {
  const { why, send } = useWhy();
  if (!send) return null;
  return (
    <button
      type="button"
      className="btn"
      disabled={why !== null || target().tracks.length === 0}
      title={why ?? undefined}
      onClick={() => {
        send(target());
      }}
    >
      {LABEL}
    </button>
  );
}
