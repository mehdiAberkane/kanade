// The statistics' export (KAN-36, KAN-50): copy the summary, or save it
// as text or as a picture, by Windows' dialog. The text is made when asked;
// the picture is the SVG card the page shows.
import { useState, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "../lib/libraries";
import { summaryPng } from "../lib/summaryImage";

export function StatsExport(props: { text: () => string; card: RefObject<SVGSVGElement | null> }) {
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setStatus(null);
    try {
      const said = await action();
      if (said) setStatus({ text: said, error: false });
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stats-export">
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await navigator.clipboard.writeText(props.text());
            return "Résumé copié.";
          })
        }
      >
        Copier le résumé
      </button>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(async () =>
            (await invoke<boolean>("stats_save_text", { text: props.text() }))
              ? "Résumé enregistré."
              : null,
          )
        }
      >
        Enregistrer en texte…
      </button>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const png = await summaryPng(props.card.current as SVGSVGElement);
            return (await invoke<boolean>("stats_save_image", png)) ? "Image enregistrée." : null;
          })
        }
      >
        Enregistrer en image…
      </button>
      {status && (
        <span
          className={`status ${status.error ? "status-error" : "status-ok"}`}
          role={status.error ? "alert" : "status"}
        >
          {status.text}
        </span>
      )}
    </div>
  );
}
