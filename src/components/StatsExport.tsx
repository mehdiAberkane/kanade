// The statistics' export (KAN-36, KAN-50): copy the summary, or save it
// as text or as a picture, by Windows' dialog. The text is made when asked;
// the picture is the SVG card the page shows.
import type { RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { summaryPng } from "../lib/summaryImage";
import { useAction } from "../lib/useAction";

export function StatsExport(props: { text: () => string; card: RefObject<SVGSVGElement | null> }) {
  const { busy, run } = useAction();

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
    </div>
  );
}
