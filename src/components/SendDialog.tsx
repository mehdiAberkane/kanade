// « Envoyer vers un dossier… » (KAN-34): the folder chosen in Windows'
// dialog, the template of the names, the preview of what is copied and what
// stays, then the progress of the copy and its report. Nothing is ever
// written over, and the originals are never touched.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText, formatNumber } from "../lib/libraries";
import {
  itemReason,
  previewLine,
  reportLines,
  SEND_EVENTS,
  spaceLine,
  type SendPreview,
  type SendProgress,
  type SendReport,
  type SendRequest,
  type SendState,
  type SendTarget,
} from "../lib/send";
import type { SendTarget as What } from "../lib/useSend";
import { Dialog, DialogActions } from "./Dialog";

/** The files left the preview names; past them, only their count. */
const SHOWN = 100;

interface Props {
  what: What;
  onClose: () => void;
}

type Step =
  | { kind: "setup" }
  | { kind: "sending"; progress: SendProgress | null }
  | { kind: "done"; report: SendReport };

export function SendDialog({ what, onClose }: Props) {
  const [state, setState] = useState<SendState | null>(null);
  const [template, setTemplate] = useState("");
  const [folder, setFolder] = useState<SendTarget | null>(null);
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "setup" });
  const sending = step.kind === "sending";
  const titles = new Map(what.tracks.map((t) => [t.id, t.title]));

  const request: SendRequest = {
    ids: what.tracks.map((t) => t.id),
    playlists: what.playlists,
    template,
  };

  useEffect(() => {
    invoke<SendState>("send_state").then(
      (answer) => {
        setState(answer);
        setTemplate(answer.template);
      },
      (e: unknown) => {
        setError(errorText(e));
      },
    );
  }, []);

  // The preview, again whenever the folder or the template changes.
  const asked = JSON.stringify(request);
  useEffect(() => {
    if (!folder || !template) return;
    setPreview(null);
    invoke<SendPreview>("send_preview", { request: JSON.parse(asked) as SendRequest }).then(
      setPreview,
      (e: unknown) => {
        setError(errorText(e));
      },
    );
  }, [folder, template, asked]);

  async function choose() {
    setError(null);
    try {
      const chosen = await invoke<SendTarget | null>("send_folder");
      if (chosen) setFolder(chosen);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function send() {
    setError(null);
    setStep({ kind: "sending", progress: null });
    const unlisten = await listen<SendProgress>(SEND_EVENTS.progress, (event) => {
      setStep({ kind: "sending", progress: event.payload });
    });
    try {
      const report = await invoke<SendReport>("send_start", { request });
      setStep({ kind: "done", report });
    } catch (e) {
      setError(errorText(e));
      setStep({ kind: "setup" });
    } finally {
      unlisten();
    }
  }

  const space = preview && spaceLine(preview);
  const left = preview?.items.filter((i) => itemReason(i.state) !== null) ?? [];

  return (
    <Dialog
      title={`Envoyer vers un dossier : ${what.title}`}
      className="send-dialog"
      step={step.kind}
      busy={sending}
      onClose={onClose}
    >
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      {step.kind === "done" ? (
        <>
          <ul className="send-report" aria-label="Bilan de l'envoi">
            {reportLines(step.report, titles).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <DialogActions action={{ text: "Fermer", onClick: onClose }} />
        </>
      ) : sending ? (
        <>
          <p role="status">
            {step.progress
              ? `${formatNumber(step.progress.done)} sur ${formatNumber(step.progress.total)} fichiers copiés…`
              : "Préparation de l'envoi…"}
          </p>
          <progress
            max={step.progress?.total ?? 1}
            value={step.progress?.done ?? 0}
            aria-label="Avancement de l'envoi"
          />
          <DialogActions cancel={{ text: "Arrêter", onClick: () => void invoke("send_cancel") }} />
        </>
      ) : (
        <>
          <p className="hint">
            Une clé USB, une carte SD ou un dossier synchronisé : les fichiers y sont copiés, rangés
            d'après leurs tags. Les originaux ne bougent pas, et rien n'est écrasé.
          </p>
          <div className="settings-row">
            <span>{folder ? folder.folder : "Aucun dossier choisi."}</span>
            <button type="button" className="btn" data-first onClick={() => void choose()}>
              {folder ? "Changer de dossier…" : "Choisir le dossier…"}
            </button>
          </div>
          {state && (
            <label className="settings-row">
              Noms des fichiers
              <select
                value={template}
                onChange={(event) => {
                  setTemplate(event.target.value);
                }}
              >
                {[...new Set([template, ...state.templates])].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {folder && !preview && <p className="hint">Préparation de l'aperçu…</p>}
          {preview && (
            <>
              <p>{previewLine(preview)}</p>
              {space && (
                <p className={space.short ? "status status-error" : "hint"}>{space.text}</p>
              )}
              {preview.playlists.length > 0 && (
                <p className="hint">Listes écrites à la racine : {preview.playlists.join(", ")}.</p>
              )}
              {left.length > 0 && (
                <ul className="send-left" aria-label="Fichiers laissés">
                  {left.slice(0, SHOWN).map((item) => (
                    <li key={item.id}>
                      {titles.get(item.id) ?? item.to} : {itemReason(item.state)}
                    </li>
                  ))}
                  {left.length > SHOWN && <li>… et {formatNumber(left.length - SHOWN)} autres</li>}
                </ul>
              )}
            </>
          )}
          <DialogActions
            cancel={{ text: "Annuler", onClick: onClose }}
            action={{
              text: "Envoyer",
              disabled:
                !preview || preview.copyFiles + preview.playlists.length === 0 || !!space?.short,
              onClick: () => void send(),
            }}
          />
        </>
      )}
    </Dialog>
  );
}
