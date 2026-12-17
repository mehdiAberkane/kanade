import { useEffect, useState } from "react";
import { statusLine } from "../lib/updater";
import { useUpdater } from "../lib/useUpdater";

/** How long the notice stays. */
export const NOTICE_MS = 12_000;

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
 * A newer version, said once (KAN-51): a small notice at the bottom right,
 * which takes no focus and goes by itself. The top bar's button stays.
 * Or the last update, when it did not install (KAN-133): in its place, until
 * it is closed or tried again.
 */
export function UpdateNotice({ onOpen }: { onOpen: () => void }) {
  const { available, unfinished } = useUpdater();
  const [shown, setShown] = useState<string | null>(null);

  useEffect(() => {
    if (!available || announcedAlready(available)) return;
    remember(available);
    if (unfinished) return;
    setShown(available);
    // It goes by itself: the top bar's button keeps saying it.
    const timer = window.setTimeout(() => {
      setShown(null);
    }, NOTICE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [available, unfinished]);

  return (
    <div className="update-notice-zone" aria-live="polite">
      {unfinished && <UnfinishedUpdate version={unfinished} onOpen={onOpen} />}
      {shown && !unfinished && (
        <div className="update-notice">
          <span>Kanade {shown} est disponible.</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setShown(null);
              onOpen();
            }}
          >
            Voir les nouveautés
          </button>
          <button
            type="button"
            className="update-notice-close"
            aria-label="Fermer"
            onClick={() => {
              setShown(null);
            }}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The update that did not install, and why a new try cannot start, if it
 * cannot. Trying again goes through the window that shows the notes.
 */
function UnfinishedUpdate({ version, onOpen }: { version: string; onOpen: () => void }) {
  const { available, status, checkNow } = useUpdater();
  const [closed, setClosed] = useState(false);
  const [tried, setTried] = useState(false);
  if (closed) return null;
  const checking = status.kind === "checking";
  const line = tried ? statusLine(status) : null;

  const retry = async () => {
    // Found by the check after launch, or looked for now.
    if (available || (await checkNow())) {
      setClosed(true);
      onOpen();
    } else {
      setTried(true);
    }
  };

  return (
    <div className="update-notice">
      <span>
        La mise à jour vers Kanade {version} ne s'est pas installée.
        {line && <span className={`update-notice-line status-${line.tone}`}>{line.text}</span>}
      </span>
      <button
        type="button"
        className="btn btn-primary"
        disabled={checking}
        onClick={() => void retry()}
      >
        {checking ? "Vérification…" : "Réessayer"}
      </button>
      <button
        type="button"
        className="update-notice-close"
        aria-label="Fermer"
        onClick={() => {
          setClosed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
