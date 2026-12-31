// Apparence › Thème › Fond d'écran: what lies behind the panels, and how much
// of it they let through (KAN-44, KAN-46, KAN-116).
import { useRef } from "react";
import { sceneOf, shownPalette, TRANSPARENCIES } from "../lib/appearance";
import { useAppearance } from "../lib/useAppearance";
import { Check, Radios } from "./Choices";
import { Slider } from "./Slider";

export function BackgroundSettings() {
  const { appearance, theme, update, background, micaSupported } = useAppearance();
  const picker = useRef<HTMLInputElement>(null);
  // The image chosen, else the palette's own.
  const scene = sceneOf(appearance);
  const image = background.url ?? scene?.url ?? null;
  return (
    <>
      <div className="background-row">
        <div
          className="background-preview"
          style={image ? { backgroundImage: `url("${image}")` } : undefined}
        >
          {image ? <div className="backdrop-veil" /> : <span className="hint">Aucune image</span>}
        </div>
        <div className="background-actions">
          <button
            className="btn"
            disabled={background.busy}
            onClick={() => {
              picker.current?.click();
            }}
          >
            {background.url ? "Changer d'image…" : "Choisir une image…"}
          </button>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            hidden
            aria-label="Image de fond"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void background.choose(file);
            }}
          />
          {background.url && (
            <button
              className="btn btn-danger"
              disabled={background.busy}
              onClick={() => void background.clear()}
            >
              Retirer l'image
            </button>
          )}
        </div>
      </div>
      {background.busy && (
        <p className="status status-info" role="status">
          Préparation de l'image…
        </p>
      )}
      {background.error && (
        <p className="status status-error" role="alert">
          {background.error}
        </p>
      )}
      <label className="settings-row">
        Assombrissement
        <Slider
          min={0}
          max={90}
          step={5}
          value={appearance.backgroundDim}
          disabled={!image}
          onChange={(event) => {
            update({ backgroundDim: Number(event.target.value) });
          }}
        />
        <span>{appearance.backgroundDim} %</span>
      </label>
      <p className="hint">
        Un voile {theme === "dark" ? "sombre" : "clair"} sur l'image, pour que le texte reste
        lisible. L'image est réduite à 2 560 pixels et gardée à part de ta base.
      </p>
      {scene && !background.url && (
        <p className="hint">
          Le décor vient de la palette {shownPalette(appearance).label}. Une image choisie ici prend
          sa place.
        </p>
      )}
      <h5>Transparence des panneaux</h5>
      <Radios
        name="transparency"
        label="Transparence des panneaux"
        options={TRANSPARENCIES}
        value={appearance.transparency}
        onChange={(transparency) => {
          update({ transparency });
        }}
      />
      <p className="hint">
        Vaut pour l'image, la pochette en fond, l'effet néon et Mica.
        {appearance.highContrast && " En contraste élevé, les panneaux restent presque opaques."}
      </p>
      <Check
        checked={appearance.coverBackground}
        onChange={(coverBackground) => {
          update({ coverBackground });
        }}
      >
        Pochette du morceau en cours, floutée, à la place de l'image
      </Check>
      <p className="hint">
        Tant qu'un morceau est chargé dans le lecteur, en lecture ou en pause. Sans morceau ou sans
        pochette, l'image revient.
      </p>
      <Check
        checked={appearance.mica}
        disabled={micaSupported !== true || image !== null}
        onChange={(mica) => {
          update({ mica });
        }}
      >
        Effet Mica de Windows 11 derrière la fenêtre
      </Check>
      <p className="hint">{micaHint(micaSupported, background.url !== null, scene !== null)}</p>
    </>
  );
}

/** What the Mica box says: why it cannot be ticked, or what it does. */
function micaHint(supported: boolean | null, image: boolean, scene: boolean): string {
  if (supported === false) return "Seulement sous Windows 11.";
  if (scene) return "Pas avec cette palette, qui a son propre décor.";
  if (image) return "Sans image de fond : retire l'image pour le voir.";
  return "Les couleurs de ton bureau, floutées, derrière les panneaux, quand il n'y a pas d'image.";
}
