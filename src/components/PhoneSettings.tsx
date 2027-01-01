import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "../lib/libraries";
import { followingLine, placeName, templateLabel, type PhoneState } from "../lib/phone";
import { usePhoning } from "../lib/usePhone";

/**
 * Réglages › Téléphone (KAN-61): the phone « Envoyer vers le téléphone »
 * sends to (those Windows shows, or a folder chosen in their place), the
 * names of the files there, the playlists, and what has reached it.
 */
export function PhoneSettings() {
  const phoning = usePhoning();
  const [failure, setFailure] = useState<string | null>(null);
  if (!phoning) return null;
  const { state, replace } = phoning;

  async function change(command: string, args?: Record<string, unknown>) {
    setFailure(null);
    try {
      const next = await invoke<PhoneState | null>(command, args);
      if (next) replace(next);
    } catch (e) {
      setFailure(errorText(e));
    }
  }

  const to = state?.to ?? null;
  /** The phone chosen, unlinked since: still shown, to say so. */
  const away = to?.kind === "phone" && !state?.phones.includes(to.name) ? to.name : null;
  const line = state && followingLine(state.following);
  return (
    <div className="card settings-section">
      <h2>Téléphone</h2>
      <p className="hint">
        « Envoyer vers le téléphone », dans le menu d'un morceau et sur la page d'un album, d'un
        artiste ou d'une liste, copie les morceaux dans le dossier Musique du téléphone relié à
        Windows par « Appareils mobiles » (l'app « Lien avec Windows » sur le téléphone). Windows
        les garde d'abord sur le PC, puis les passe au téléphone quand il est joignable. Rien
        d'autre n'est écrit, changé ni supprimé sur le téléphone.
      </p>
      {failure && (
        <p className="status status-error" role="alert">
          {failure}
        </p>
      )}
      {state && state.phones.length === 0 && to?.kind !== "folder" && (
        <p className="notice">
          Aucun téléphone relié à Windows. Relie-le dans les Paramètres de Windows, Bluetooth et
          appareils › Appareils mobiles, ou choisis un dossier ci-dessous.
        </p>
      )}
      <fieldset className="phone-targets" disabled={!state}>
        <legend>Envoyer vers</legend>
        {state?.phones.map((name) => (
          <label key={name} className="settings-row">
            <input
              type="radio"
              name="phone-target"
              checked={to?.kind === "phone" && to.name === name}
              onChange={() => void change("phone_choose", { name })}
            />
            {name}
          </label>
        ))}
        {away && (
          <label className="settings-row">
            <input type="radio" name="phone-target" checked readOnly />
            {away} (pas relié à Windows en ce moment)
          </label>
        )}
        {to?.kind === "folder" && (
          <label className="settings-row">
            <input type="radio" name="phone-target" checked readOnly />
            {placeName(to)}
            {!to.here && " (absent en ce moment)"}
          </label>
        )}
        <div className="settings-row">
          <button type="button" className="btn" onClick={() => void change("phone_pick_folder")}>
            Choisir un autre dossier…
          </button>
        </div>
        <p className="hint">
          Une carte SD, ou un dossier qu'une autre app synchronise avec le téléphone. Ni le dossier
          d'une bibliothèque, ni un dossier qui en contient une.
        </p>
      </fieldset>
      {state && (
        <>
          <label className="settings-row">
            Noms des fichiers
            <select
              value={state.template}
              onChange={(event) =>
                void change("phone_set", {
                  template: event.target.value,
                  playlists: state.playlists,
                })
              }
            >
              {[...new Set([state.template, ...state.templates])].map((template) => (
                <option key={template} value={template}>
                  {templateLabel(template)}
                </option>
              ))}
            </select>
          </label>
          <label className="settings-row">
            <input
              type="checkbox"
              checked={state.playlists}
              onChange={(event) =>
                void change("phone_set", {
                  template: state.template,
                  playlists: event.target.checked,
                })
              }
            />
            Avec une liste, écrire aussi son fichier M3U8 dans le dossier
          </label>
          <p className="hint">
            Un fichier déjà sur le téléphone, même nom et même taille, n'est pas recopié : Kanade ne
            le relit pas, ce qui le ferait revenir du téléphone.
          </p>
        </>
      )}
      {line && (
        <p className="status status-info" role="status">
          {line}
        </p>
      )}
    </div>
  );
}
