// Where a sending to the phone stands (KAN-61), at the bottom right of the
// window, then its report: the sending has no window of its own.
import { useEffect, useRef } from "react";
import { formatNumber } from "../lib/libraries";
import { reportLines } from "../lib/send";
import type { PhoneRun } from "../lib/usePhone";
import { SettingsLinks } from "./SettingsLinks";

interface Props {
  run: PhoneRun;
  shown: boolean;
  titles: Map<number, string>;
  onShow: () => void;
  onCancel: () => void;
  onDismiss: () => void;
}

export function PhoneNotice({ run, shown, titles, onShow, onCancel, onDismiss }: Props) {
  if (shown && run.kind !== "running") {
    return <PhoneReport run={run} titles={titles} onClose={onDismiss} />;
  }
  const text =
    run.kind === "running"
      ? run.progress
        ? `Envoi vers le téléphone : ${formatNumber(run.progress.done)} sur ${formatNumber(run.progress.total)}`
        : "Envoi vers le téléphone : préparation…"
      : run.kind === "done"
        ? run.report.cancelled || run.report.stopped
          ? "Envoi vers le téléphone arrêté."
          : run.report.copied > 0
            ? "Envoi vers le téléphone terminé : Windows le passe au téléphone."
            : "Envoi vers le téléphone terminé : rien de nouveau à copier."
        : "L'envoi vers le téléphone a échoué.";
  return (
    <p className="phone-notice" role="status">
      {text}{" "}
      {run.kind === "running" ? (
        <button type="button" className="btn" onClick={onCancel}>
          Arrêter
        </button>
      ) : (
        <>
          <button type="button" className="btn" onClick={onShow}>
            Voir le bilan
          </button>
          <button
            type="button"
            className="btn"
            aria-label="Fermer l'avis d'envoi"
            onClick={onDismiss}
          >
            ✕
          </button>
        </>
      )}
    </p>
  );
}

function PhoneReport({
  run,
  titles,
  onClose,
}: {
  run: Exclude<PhoneRun, { kind: "running" }>;
  titles: Map<number, string>;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => {
      before?.focus();
    };
  }, []);
  // Escape closes it; the one button keeps the keyboard.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="phone-report-title">
        <h2 id="phone-report-title">Envoi vers le téléphone : {run.title}</h2>
        {run.kind === "failed" ? (
          <p className="status status-error" role="alert">
            {run.error}
          </p>
        ) : (
          <>
            <ul className="loudness-report" aria-label="Bilan de l'envoi">
              {reportLines(run.report, titles).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            {run.report.copied > 0 && (
              <p className="hint">
                <SettingsLinks onGo={onClose}>
                  {"Les fichiers sont d'abord gardés sur le PC, puis Windows les passe au " +
                    "téléphone quand il est joignable, parfois des heures plus tard. " +
                    "Réglages › Téléphone dit combien y sont arrivés ; une fois arrivés, leur " +
                    "place sur le PC est libérée."}
                </SettingsLinks>
              </p>
            )}
          </>
        )}
        <div className="dialog-actions">
          <button ref={close} type="button" className="btn btn-primary" onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
