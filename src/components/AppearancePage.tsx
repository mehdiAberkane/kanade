// The Appearance page (KAN-44): each change shows at once and is kept from
// one launch to the next (AppearanceProvider).
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ACCENTS,
  accentColors,
  choosePalette,
  CORNERS,
  FONTS,
  LAYOUTS,
  NEON_COLORS,
  NEON_SPEEDS,
  offeredAccent,
  PALETTES,
  presetOf,
  PRESETS,
  sceneOf,
  shownPalette,
  surfacesOf,
  TEXT_SIZES,
  themeOf,
  THEMES,
  TRANSPARENCIES,
  ZOOM_LEVELS,
  type Appearance,
  type Layout,
  type Palette,
  type Theme,
} from "../lib/appearance";
import { useAppearance } from "../lib/useAppearance";
import { ArrangementSettings } from "./ArrangementSettings";
import { Slider } from "./Slider";

/** A layout just chosen: the page may be another one by the time it shows. */
let layoutChosen = false;

function LayoutChoice({
  layout,
  onChange,
}: {
  layout: Layout;
  onChange: (layout: Layout) => void;
}) {
  const list = useRef<HTMLDivElement>(null);

  // Some layouts draw the page anew (Modules, the wall, the classic one): the choice
  // comes back in view, with the keyboard, as in the layouts that keep it.
  // Once AppearanceProvider has applied the layout: it scrolls to its place.
  useEffect(() => {
    if (!layoutChosen) return;
    layoutChosen = false;
    list.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, [layout]);

  return (
    <div ref={list} className="font-list" role="radiogroup" aria-label="Disposition">
      {LAYOUTS.map((l) => (
        <label key={l.id} className="choice font-choice">
          <input
            type="radio"
            name="layout"
            checked={layout === l.id}
            onChange={() => {
              layoutChosen = true;
              onChange(l.id);
            }}
          />
          <span>{l.label}</span>
          <span className="hint">{l.detail}</span>
        </label>
      ))}
    </div>
  );
}

export function AppearancePage() {
  const {
    appearance,
    theme,
    systemDark,
    loaded,
    failure,
    update,
    zoomBy,
    zoomTo,
    reset,
    background,
    micaSupported,
  } = useAppearance();
  const [confirming, setConfirming] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const preset = presetOf(appearance);
  const palette = shownPalette(appearance);
  // The palette's own colour first (KAN-117), then the colours offered with any.
  const accents = [
    ...(palette.id === "base" ? [] : [{ name: palette.label, ...palette.accent }]),
    ...ACCENTS,
  ];
  const offered = offeredAccent(appearance.accent) !== undefined;
  const { accent } = accentColors(appearance, theme);
  const adjusted = !offered && accent !== appearance.accent;
  const { neon } = appearance;
  // What lies behind the panels: the image chosen, else the palette's own.
  const scene = sceneOf(appearance);
  const image = background.url ?? scene?.url ?? null;
  const zoomMin = appearance.zoom <= ZOOM_LEVELS[0];
  const zoomMax = appearance.zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1];

  return (
    <section className="page appearance">
      <h1>Apparence</h1>
      <p className="hint">
        Chaque changement se voit tout de suite et reste d'un lancement à l'autre.
      </p>
      {failure && (
        <p className="status status-error settings-failure" role="alert">
          {failure}
        </p>
      )}

      <Section title="Thèmes tout faits" disabled={!loaded}>
        <p className="hint">Un clic choisit ensemble le thème, la couleur, la police et le néon.</p>
        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              className="preset"
              aria-pressed={preset === p.id}
              onClick={() => {
                update(p.set);
              }}
            >
              <span
                className="preset-swatch"
                style={{ background: swatchOf(p.set.accent, p.set.theme, theme) }}
                aria-hidden="true"
              />
              <span className="preset-name">{p.name}</span>
              <span className="preset-detail">{p.detail}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Palette" disabled={!loaded}>
        <p className="hint">
          Les couleurs, la forme et les dessins de la fenêtre. Une palette propose sa couleur
          principale, que tu peux changer ensuite.
        </p>
        <div className="palette-grid" role="radiogroup" aria-label="Palette">
          {PALETTES.map((p) => (
            <PaletteChoice
              key={p.id}
              palette={p}
              appearance={appearance}
              systemDark={systemDark}
              onChoose={() => {
                update(choosePalette(appearance, p.id));
              }}
            />
          ))}
        </div>
        {appearance.highContrast && appearance.palette !== "base" && (
          <p className="hint">En contraste élevé, la palette laisse la place au noir et blanc.</p>
        )}
      </Section>

      <Section title="Disposition" disabled={!loaded}>
        <LayoutChoice
          layout={appearance.layout}
          onChange={(layout) => {
            update({ layout });
          }}
        />
        {appearance.layout === "library" && (
          <ArrangementSettings
            arrangement={appearance.arrangement}
            onChange={(arrangement) => {
              update({ arrangement });
            }}
          />
        )}
        {appearance.layout === "wall" && (
          <p className="hint">
            Les pochettes tiennent lieu de fond : l'image, le néon et Mica reviennent avec une autre
            disposition.
          </p>
        )}
      </Section>

      <Section title="Coins des panneaux" disabled={!loaded}>
        <div className="choice-row" role="radiogroup" aria-label="Coins des panneaux">
          {CORNERS.map((c) => (
            <label key={c.id} className="choice">
              <input
                type="radio"
                name="corners"
                checked={appearance.corners === c.id}
                onChange={() => {
                  update({ corners: c.id });
                }}
              />
              {c.label}
            </label>
          ))}
        </div>
        <p className="hint">
          Ceux des colonnes, du lecteur et des encadrés de la page. Les boutons, les pochettes et
          les menus gardent leurs petits arrondis.
        </p>
        {palette.id === "terminal" && (
          <p className="hint">
            La palette Terminal n'a que des coins droits : les arrondis reviennent avec une autre
            palette.
          </p>
        )}
      </Section>

      <Section title="Thème" disabled={!loaded}>
        <div className="choice-row" role="radiogroup" aria-label="Thème">
          {THEMES.map((t) => (
            <label key={t.id} className="choice">
              <input
                type="radio"
                name="theme"
                checked={appearance.theme === t.id}
                onChange={() => {
                  update({ theme: t.id });
                }}
              />
              {t.label}
            </label>
          ))}
        </div>
        <p className="hint">
          {palette.modes.length === 1
            ? `La palette ${palette.label} est ${palette.modes[0] === "dark" ? "sombre" : "claire"} seulement : le thème choisi revient avec une autre palette.`
            : "La barre de titre de la fenêtre suit le thème choisi."}
        </p>
      </Section>

      <Section title="Couleur principale" disabled={!loaded}>
        <div className="swatches" role="radiogroup" aria-label="Couleur principale">
          {accents.map((a) => (
            <label key={a.light} className="swatch" title={a.name}>
              <input
                type="radio"
                name="accent"
                className="sr-only"
                checked={appearance.accent === a.light}
                onChange={() => {
                  update({ accent: a.light });
                }}
              />
              <span className="swatch-color" style={{ background: a[theme] }} aria-hidden="true" />
              <span className="sr-only">{a.name}</span>
            </label>
          ))}
          <label className="swatch swatch-free" title="Autre couleur">
            <input
              type="color"
              value={appearance.accent}
              aria-label="Autre couleur"
              onChange={(event) => {
                update({ accent: event.target.value });
              }}
            />
          </label>
        </div>
        <p className="hint">
          {adjusted
            ? `Ta couleur est un peu ${theme === "dark" ? "éclaircie" : "foncée"} (${accent}) pour que le texte reste lisible.`
            : "Boutons, sélection et liens. Chaque couleur a sa variante pour le thème clair et le sombre."}
        </p>
      </Section>

      <Section title="Police" disabled={!loaded}>
        <div className="font-list" role="radiogroup" aria-label="Police">
          {FONTS.map((f) => (
            <label key={f.id} className="choice font-choice">
              <input
                type="radio"
                name="font"
                checked={appearance.font === f.id}
                onChange={() => {
                  update({ font: f.id });
                }}
              />
              <span style={{ fontFamily: f.family }}>{f.label}</span>
              <span className="hint">{f.detail}</span>
            </label>
          ))}
        </div>
      </Section>

      <Section title="Taille du texte" disabled={!loaded}>
        <div className="choice-row" role="radiogroup" aria-label="Taille du texte">
          {TEXT_SIZES.map((t) => (
            <label key={t.size} className="choice">
              <input
                type="radio"
                name="text-size"
                checked={appearance.textSize === t.size}
                onChange={() => {
                  update({ textSize: t.size });
                }}
              />
              {t.label}
            </label>
          ))}
        </div>
        <p className="hint">
          Le texte seul : les images et la fenêtre gardent leur taille. Pour tout agrandir, le zoom
          plus bas.
        </p>
      </Section>

      <Section title="Affichage" disabled={!loaded}>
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
          Ondes du son derrière la barre du lecteur
        </Check>
        <p className="hint">
          Elles suivent la musique jouée par le lecteur intégré. Sans animations, elles ne sont pas
          montrées.
        </p>
      </Section>

      <Section title="Fond d'écran" disabled={!loaded}>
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
                className="btn"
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
            Le décor vient de la palette {palette.label}. Une image choisie ici prend sa place.
          </p>
        )}
        <h3 id="transparency-title">Transparence des panneaux</h3>
        <div className="font-list" role="radiogroup" aria-labelledby="transparency-title">
          {TRANSPARENCIES.map((t) => (
            <label key={t.id} className="choice font-choice">
              <input
                type="radio"
                name="transparency"
                checked={appearance.transparency === t.id}
                onChange={() => {
                  update({ transparency: t.id });
                }}
              />
              <span>{t.label}</span>
              <span className="hint">{t.detail}</span>
            </label>
          ))}
        </div>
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
          Tant qu'un morceau est chargé dans le lecteur, en lecture ou en pause. Sans morceau ou
          sans pochette, l'image revient.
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
      </Section>

      <Section title="Effet néon" disabled={!loaded}>
        <Check
          checked={neon.enabled}
          onChange={(enabled) => {
            update({ neon: { ...neon, enabled } });
          }}
        >
          Une lumière qui passe en fond, comme une vague
        </Check>
        <div className="swatches" role="radiogroup" aria-label="Couleur du néon">
          <label className="swatch" title="Couleur principale">
            <input
              type="radio"
              name="neon-color"
              className="sr-only"
              checked={neon.color === ""}
              disabled={!neon.enabled}
              onChange={() => {
                update({ neon: { ...neon, color: "" } });
              }}
            />
            <span className="swatch-color" style={{ background: accent }} aria-hidden="true" />
            <span className="sr-only">Couleur principale</span>
          </label>
          {NEON_COLORS.map((c) => (
            <label key={c.color} className="swatch" title={c.name}>
              <input
                type="radio"
                name="neon-color"
                className="sr-only"
                checked={neon.color === c.color}
                disabled={!neon.enabled}
                onChange={() => {
                  update({ neon: { ...neon, color: c.color } });
                }}
              />
              <span className="swatch-color" style={{ background: c.color }} aria-hidden="true" />
              <span className="sr-only">{c.name}</span>
            </label>
          ))}
          <label className="swatch swatch-free" title="Autre couleur du néon">
            <input
              type="color"
              value={neon.color || accent}
              aria-label="Autre couleur du néon"
              disabled={!neon.enabled}
              onChange={(event) => {
                update({ neon: { ...neon, color: event.target.value } });
              }}
            />
          </label>
        </div>
        <div className="choice-row" role="radiogroup" aria-label="Vitesse du néon">
          {NEON_SPEEDS.map((s) => (
            <label key={s.id} className="choice">
              <input
                type="radio"
                name="neon-speed"
                checked={neon.speed === s.id}
                disabled={!neon.enabled}
                onChange={() => {
                  update({ neon: { ...neon, speed: s.id } });
                }}
              />
              {s.label}
            </label>
          ))}
        </div>
        {neon.enabled && appearance.reduceMotion && (
          <p className="hint">Les animations sont réduites : la lumière reste immobile.</p>
        )}
      </Section>

      <Section title="Zoom" disabled={!loaded}>
        <div className="settings-row">
          <button
            className="btn"
            aria-label="Zoom arrière"
            disabled={zoomMin}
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
            disabled={zoomMax}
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

      <div className="settings-section">
        {confirming ? (
          <div className="confirm" role="alertdialog" aria-label="Revenir à l'apparence par défaut">
            <p>Tout remettre comme au premier lancement ? L'image de fond sera retirée.</p>
            <div className="settings-row">
              <button
                className="btn btn-danger"
                onClick={() => {
                  setConfirming(false);
                  void reset();
                }}
              >
                Tout remettre
              </button>
              <button
                className="btn"
                onClick={() => {
                  setConfirming(false);
                }}
              >
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <button
            className="btn"
            disabled={!loaded}
            onClick={() => {
              setConfirming(true);
            }}
          >
            Revenir à l'apparence par défaut
          </button>
        )}
      </div>
    </section>
  );
}

/** The accent of a preset as the theme it sets shows it. */
function swatchOf(accent: string, set: Theme | "system", shown: Theme): string {
  const offered = offeredAccent(accent);
  return offered ? offered[set === "system" ? shown : set] : accent;
}

/**
 * A palette to choose (KAN-117), with a small picture of it in the mode it
 * would show: its page, a panel, its text and its own colour.
 */
function PaletteChoice(props: {
  palette: Palette;
  appearance: Appearance;
  systemDark: boolean;
  onChoose: () => void;
}) {
  const { palette, appearance } = props;
  const look = { ...appearance, palette: palette.id, highContrast: false };
  const mode = themeOf(look, props.systemDark);
  const colours = surfacesOf(look, mode);
  const accent = palette.accent[mode];
  return (
    <label className="palette-choice">
      <input
        type="radio"
        name="palette"
        className="sr-only"
        checked={appearance.palette === palette.id}
        onChange={props.onChoose}
      />
      <span
        className="palette-picture"
        style={{
          backgroundColor: colours.bg,
          backgroundImage: palette.scene && `url("${palette.scene.url}")`,
        }}
        aria-hidden="true"
      >
        <span
          className="palette-panel"
          style={{ background: colours.panel, borderColor: colours.border }}
        >
          <span className="palette-line" style={{ background: colours.text }} />
          <span className="palette-line palette-short" style={{ background: colours.muted }} />
          <span className="palette-dot" style={{ background: accent }} />
        </span>
      </span>
      <span className="palette-name">{palette.label}</span>
      <span className="palette-detail">{palette.detail}</span>
    </label>
  );
}

function Section(props: { title: string; disabled: boolean; children: ReactNode }) {
  return (
    <fieldset className="settings-section" disabled={props.disabled}>
      <legend>
        <h2>{props.title}</h2>
      </legend>
      {props.children}
    </fieldset>
  );
}

/** What the Mica box says: why it cannot be ticked, or what it does. */
function micaHint(supported: boolean | null, image: boolean, scene: boolean): string {
  if (supported === false) return "Seulement sous Windows 11.";
  if (scene) return "Pas avec cette palette, qui a son propre décor.";
  if (image) return "Sans image de fond : retire l'image pour le voir.";
  return "Les couleurs de ton bureau, floutées, derrière les panneaux, quand il n'y a pas d'image.";
}

function Check(props: {
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  children: string;
}) {
  return (
    <label className="settings-row">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => {
          props.onChange(event.target.checked);
        }}
      />
      {props.children}
    </label>
  );
}
