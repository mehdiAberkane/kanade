// Réglages › Apparence › Confort (KAN-179): what makes the window easier to
// read, whatever it looks like.
import { TEXT_SIZES, ZOOM_LEVELS } from "../lib/appearance";
import { useAppearance } from "../lib/useAppearance";
import { Check, Radios, Section } from "./Choices";

const SIZES = TEXT_SIZES.map(({ size, label }) => ({ id: size, label }));

export function ComfortSettings() {
  const { appearance, loaded, update, zoomBy, zoomTo } = useAppearance();
  return (
    <>
      <Section title="Taille du texte" disabled={!loaded}>
        <Radios
          name="text-size"
          label="Taille du texte"
          options={SIZES}
          value={appearance.textSize}
          onChange={(textSize) => {
            update({ textSize });
          }}
        />
        <p className="hint">
          Le texte seul : les images et la fenêtre gardent leur taille. Pour tout agrandir, le zoom.
        </p>
      </Section>

      <Section title="Zoom" disabled={!loaded}>
        <div className="settings-row">
          <button
            className="btn"
            aria-label="Zoom arrière"
            disabled={appearance.zoom <= ZOOM_LEVELS[0]}
            onClick={() => {
              zoomBy(-1);
            }}
          >
            −
          </button>
          <button
            className="btn zoom-value"
            title="Revenir à 100 %"
            onClick={() => {
              zoomTo(100);
            }}
          >
            {appearance.zoom} %
          </button>
          <button
            className="btn"
            aria-label="Zoom avant"
            disabled={appearance.zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
            onClick={() => {
              zoomBy(1);
            }}
          >
            +
          </button>
        </div>
        <p className="hint">
          Toute la fenêtre, de 50 à 300 %. Aussi Ctrl + molette, Ctrl + +, Ctrl + − et Ctrl + 0.
        </p>
      </Section>

      <Section title="Lisibilité" disabled={!loaded}>
        <Check
          checked={appearance.compact}
          onChange={(compact) => {
            update({ compact });
          }}
        >
          Affichage compact : lignes plus serrées, marges réduites
        </Check>
        <Check
          checked={appearance.highContrast}
          onChange={(highContrast) => {
            update({ highContrast });
          }}
        >
          Contraste élevé
        </Check>
      </Section>

      <Section title="Animations" disabled={!loaded}>
        <Check
          checked={appearance.reduceMotion}
          onChange={(reduceMotion) => {
            update({ reduceMotion });
          }}
        >
          Réduire les animations
        </Check>
        <p className="hint">
          Quand Windows demande moins d'animations ou un contraste élevé, Kanade le suit aussi.
        </p>
        <Check
          checked={appearance.waves}
          disabled={appearance.reduceMotion}
          onChange={(waves) => {
            update({ waves });
          }}
        >
          Ondes du son autour de la position du morceau
        </Check>
        <p className="hint">
          Elles suivent la musique jouée par le lecteur intégré. Sans animations, elles ne sont pas
          montrées.
        </p>
      </Section>
    </>
  );
}
