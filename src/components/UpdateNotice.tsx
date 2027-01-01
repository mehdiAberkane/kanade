import { useEffect, useRef, useState } from "react";
import { say, useStanding } from "../lib/notices";
import { statusLine } from "../lib/updater";
import { useUpdater } from "../lib/useUpdater";

/** Where the last version announced is kept: once per version. */
const KEY = "kanade.updateNotice";

function announcedAlready(version: string): boolean {
  try {
    return localStorage.getItem(KEY) === version;
  } catch {
    // Storage refused: announced, at worst, at each launch.
    return false;
  }
}

function remember(version: string) {
  try {
    localStorage.setItem(KEY, version);
  } catch {
    // Not kept: see above.
  }
}

/**
 * A newer version, said once (KAN-51); the top bar's button keeps saying it.
 * Or the last update, when it did not install (KAN-133): in its place, until
 * it is closed or tried again, through the window that shows the notes.
 */
export function UpdateNotice({ onOpen }: { onOpen: () => void }) {
  const { available, unfinished, status, checkNow } = useUpdater();
  const [closed, setClosed] = useState(false);
  const [tried, setTried] = useState(false);
  const open = useRef(onOpen);
  useEffect(() => {
    open.current = onOpen;
  });

  useEffect(() => {
    if (!available || announcedAlready(available)) return;
    remember(available);
    if (unfinished) return;
    say({
      key: "update",
      text: `Kanade ${available} est disponible.`,
      action: {
        label: "Voir les nouveautés…",
        primary: true,
        run: () => {
          open.current();
        },
      },
    });
  }, [available, unfinished]);

  const checking = status.kind === "checking";
  // Why a new try cannot start, if it cannot.
  const line = tried ? statusLine(status) : null;
  useStanding(
    "unfinished",
    unfinished && !closed
      ? {
          text: [
            `La mise à jour vers Kanade ${unfinished} ne s'est pas installée.`,
            ...(line ? [line.text] : []),
          ],
          action: {
            label: checking ? "Vérification…" : "Réessayer",
            primary: true,
            disabled: checking,
            run: async () => {
              // Found by the check after launch, or looked for now.
              if (available || (await checkNow())) {
                setClosed(true);
                onOpen();
              } else {
                setTried(true);
              }
            },
          },
          onClose: () => {
            setClosed(true);
          },
        }
      : null,
  );
  return null;
}
