// Réglages › Apparence › Thème (KAN-179): the themes made in advance, each a
// whole window in small, then what makes one, part by part. A palette, one of
// these parts, shows as what it is: a few colours.
import { useId, useState, type ReactNode } from "react";
import {
  ACCENTS,
  accentColors,
  choosePalette,
  CORNERS,
  FONTS,
  NEON_COLORS,
  NEON_SPEEDS,
  offeredAccent,
  PALETTES,
  presetOf,
  PRESETS,
  sceneOf,
  shownPalette,
  surfacesOf,
  themeOf,
  THEMES,
  type Appearance,
  type Palette,
  type Theme,
} from "../lib/appearance";
import { useAppearance } from "../lib/useAppearance";
import { BackgroundSettings } from "./BackgroundSettings";
import { Check, Fold, Radios, Section } from "./Choices";

type Part = "mode" | "palette" | "accent" | "font" | "background" | "neon" | "corners";

export function ThemeSettings() {
  const { appearance, theme, systemDark, loaded, update, background } = useAppearance();
  /** One part open at a time: the others stay in view, and what they hold. */
  const [open, setOpen] = useState<Part | null>(null);
  const preset = presetOf(appearance);
  const palette = shownPalette(appearance);
  const { neon } = appearance;
  const { accent } = accentColors(appearance, theme);
  const font = FONTS.find((f) => f.id === appearance.font);

  const part = (id: Part, title: string, value: ReactNode, children: ReactNode) => (
    <Fold
      id={`theme-${id}`}
      title={title}
      value={value}
      open={open === id}
      onToggle={() => {
        setOpen(open === id ? null : id);
      }}
    >
      {children}
    </Fold>
  );

  return (
    <>
      <Section title="Thèmes tout faits" disabled={!loaded}>
        <p className="hint">Un clic change tout ensemble : les couleurs, la police, le fond.</p>
        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="preset"
              aria-pressed={preset === p.id}
              onClick={() => {
                update(p.set);
              }}
            >
              <ThemePicture look={{ ...appearance, ...p.set }} systemDark={systemDark} />
              <span className="choice-name">{p.name}</span>
              <span className="choice-detail">{p.detail}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Personnaliser" disabled={!loaded}>
        <p className="hint">Une chose à la fois, le reste du thème ne bouge pas.</p>
        {part(
          "mode",
          "Clair ou sombre",
          THEMES.find((t) => t.id === appearance.theme)?.label,
          <>
            <Radios
              name="theme"
              label="Clair ou sombre"
              options={THEMES}
              value={appearance.theme}
              onChange={(chosen) => {
                update({ theme: chosen });
              }}
            />
            <p className="hint">
              {palette.modes.length === 1
                ? `La palette ${palette.label} est ${palette.modes[0] === "dark" ? "sombre" : "claire"} seulement : ce choix revient avec une autre palette.`
                : "La barre de titre de la fenêtre suit ce choix."}
            </p>
          </>,
        )}
        {part(
          "palette",
          "Palette",
          PALETTES.find((p) => p.id === appearance.palette)?.label,
          <>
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
            <p className="hint">
              {appearance.highContrast && appearance.palette !== "base"
                ? "En contraste élevé, la palette laisse la place au noir et blanc."
                : palette.detail}
            </p>
          </>,
        )}
        {part(
          "accent",
          "Couleur principale",
          <>
            <span className="fold-colour" style={{ background: accent }} aria-hidden="true" />
            {accentName(appearance.accent, palette)}
          </>,
          <>
            <AccentChoice palette={palette} shown={accent} />
            <Check
              checked={appearance.coverTint}
              onChange={(coverTint) => {
                update({ coverTint });
              }}
            >
              Teinter selon la pochette
            </Check>
            <p className="hint">
              La page d'un album ou d'une liste et la colonne « En cours » prennent la couleur de
              leur pochette. Les boutons gardent la couleur principale. Sans effet sur un fond
              d'écran ni en contraste élevé.
            </p>
          </>,
        )}
        {part(
          "font",
          "Police",
          <span style={{ fontFamily: font?.family }}>{font?.label}</span>,
          <Radios
            name="font"
            label="Police"
            options={FONTS}
            value={appearance.font}
            onChange={(chosen) => {
              update({ font: chosen });
            }}
          />,
        )}
        {part(
          "background",
          "Fond d'écran",
          backgroundText(appearance, background.url !== null),
          <BackgroundSettings />,
        )}
        {part(
          "neon",
          "Effet néon",
          neon.enabled ? "Allumé" : "Éteint",
          <NeonChoice accent={accent} />,
        )}
        {part(
          "corners",
          "Coins",
          CORNERS.find((c) => c.id === appearance.corners)?.label,
          <>
            <Radios
              name="corners"
              label="Coins"
              options={CORNERS}
              value={appearance.corners}
              onChange={(corners) => {
                update({ corners });
              }}
            />
            <p className="hint">
              Ceux de toute l'interface : les colonnes, les encadrés, les boutons, les pochettes et
              les menus.
            </p>
            {palette.id === "terminal" && (
              <p className="hint">
                La palette Terminal n'a que des coins droits : les arrondis reviennent avec une
                autre palette.
              </p>
            )}
          </>,
        )}
      </Section>
    </>
  );
}

/** The main colour in words: its name, else what was picked. */
function accentName(accent: string, palette: Palette): string {
  const named = ACCENTS.find((a) => a.light === accent);
  return named?.name ?? (palette.accent.light === accent ? palette.label : accent);
}

/** What lies behind the panels, the first of what is asked for. */
function backgroundText(appearance: Appearance, image: boolean): string {
  if (appearance.coverBackground) return "Pochette du morceau en cours";
  if (image) return "Ton image";
  if (sceneOf(appearance)) return "Décor de la palette";
  return appearance.mica ? "Mica" : "Aucune image";
}

/** A theme as a window in small: its page, its panels, its font, its colour. */
function ThemePicture({ look, systemDark }: { look: Appearance; systemDark: boolean }) {
  const glow = useId();
  const mode: Theme = themeOf(look, systemDark);
  const colours = surfacesOf(look, mode);
  const { accent, accentText } = accentColors(look, mode);
  const scene = sceneOf(look);
  const round = look.corners === "square" || look.palette === "terminal" ? 0 : 3;
  const panel = { fill: colours.panel, stroke: colours.border, rx: round };
  const line = (x: number, y: number, width: number, fill: string) => (
    <rect x={x} y={y} width={width} height={2.5} rx={1.25} fill={fill} />
  );
  const light = look.neon.color || accent;
  return (
    <svg className="theme-picture" viewBox="0 0 120 60" aria-hidden="true">
      <rect width={120} height={60} fill={colours.bg} />
      {scene && (
        <image href={scene.url} width={120} height={60} preserveAspectRatio="xMidYMid slice" />
      )}
      {look.neon.enabled && (
        <>
          <linearGradient id={glow} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0.2" stopColor={light} stopOpacity={0} />
            <stop offset="0.5" stopColor={light} stopOpacity={0.8} />
            <stop offset="0.8" stopColor={light} stopOpacity={0} />
          </linearGradient>
          <rect width={120} height={60} fill={`url(#${glow})`} />
        </>
      )}
      <rect x={5} y={5} width={28} height={37} {...panel} />
      {line(9, 11, 19, accent)}
      {line(9, 18, 15, colours.muted)}
      {line(9, 25, 19, colours.muted)}
      {line(9, 32, 12, colours.muted)}
      <rect x={37} y={5} width={78} height={37} {...panel} />
      <text
        x={43}
        y={24}
        fill={colours.text}
        fontFamily={FONTS.find((f) => f.id === look.font)?.family}
        fontSize={17}
        fontWeight={600}
      >
        Aa
      </text>
      {line(74, 12, 34, colours.text)}
      {line(74, 19, 24, colours.muted)}
      {line(43, 32, 65, colours.border)}
      <rect x={5} y={46} width={110} height={11} {...panel} />
      {line(20, 50.25, 26, colours.text)}
      <circle cx={60} cy={51.5} r={4} fill={accent} />
      <path d="M58.8 49.5v4l3.2-2Z" fill={accentText} />
      {line(70, 50.25, 38, accent)}
    </svg>
  );
}

/** A palette: its colours side by side, in the mode it would show. */
function PaletteChoice(props: {
  palette: Palette;
  appearance: Appearance;
  systemDark: boolean;
  onChoose: () => void;
}) {
  const { palette, appearance } = props;
  const look = { ...appearance, palette: palette.id, highContrast: false };
  const mode = themeOf(look, props.systemDark);
  const { bg, panel, muted, text } = surfacesOf(look, mode);
  return (
    <label className="palette-choice">
      <input
        type="radio"
        name="palette"
        className="sr-only"
        checked={appearance.palette === palette.id}
        onChange={props.onChoose}
      />
      <span className="palette-colours" aria-hidden="true">
        {[bg, panel, palette.accent[mode], muted, text].map((colour, i) => (
          <span key={i} style={{ background: colour }} />
        ))}
      </span>
      <span className="choice-name">{palette.label}</span>
    </label>
  );
}

/** One colour of a row; `colour` is as the page shows it. */
function Swatch(props: {
  group: string;
  name: string;
  colour: string;
  checked: boolean;
  disabled?: boolean;
  onChoose: () => void;
}) {
  return (
    <label className="swatch" title={props.name}>
      <input
        type="radio"
        name={props.group}
        className="sr-only"
        checked={props.checked}
        disabled={props.disabled}
        onChange={props.onChoose}
      />
      <span className="swatch-color" style={{ background: props.colour }} aria-hidden="true" />
      <span className="sr-only">{props.name}</span>
    </label>
  );
}

/** Any colour, from the browser's own picker. */
function FreeColour(props: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (colour: string) => void;
}) {
  return (
    <label className="swatch swatch-free" title={props.label}>
      <input
        type="color"
        value={props.value}
        aria-label={props.label}
        disabled={props.disabled}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
    </label>
  );
}

function AccentChoice({ palette, shown }: { palette: Palette; shown: string }) {
  const { appearance, theme, update } = useAppearance();
  // The palette's own colour first (KAN-117), then the colours offered with any.
  const accents = [
    ...(palette.id === "base" ? [] : [{ name: palette.label, ...palette.accent }]),
    ...ACCENTS,
  ];
  const adjusted = !offeredAccent(appearance.accent) && shown !== appearance.accent;
  return (
    <>
      <div className="swatches" role="radiogroup" aria-label="Couleur principale">
        {accents.map((a) => (
          <Swatch
            key={a.light}
            group="accent"
            name={a.name}
            colour={a[theme]}
            checked={appearance.accent === a.light}
            onChoose={() => {
              update({ accent: a.light });
            }}
          />
        ))}
        <FreeColour
          label="Autre couleur"
          value={appearance.accent}
          onChange={(accent) => {
            update({ accent });
          }}
        />
      </div>
      <p className="hint">
        {adjusted
          ? `Ta couleur est un peu ${theme === "dark" ? "éclaircie" : "foncée"} (${shown}) pour que le texte reste lisible.`
          : "Boutons, sélection et liens. Chaque couleur a sa variante en clair et en sombre."}
      </p>
    </>
  );
}

function NeonChoice({ accent }: { accent: string }) {
  const { appearance, update } = useAppearance();
  const { neon } = appearance;
  const set = (change: Partial<typeof neon>) => {
    update({ neon: { ...neon, ...change } });
  };
  return (
    <>
      <Check
        checked={neon.enabled}
        onChange={(enabled) => {
          set({ enabled });
        }}
      >
        Une lumière qui passe en fond, comme une vague
      </Check>
      <div className="swatches" role="radiogroup" aria-label="Couleur du néon">
        {[{ name: "Couleur principale", color: "" }, ...NEON_COLORS].map(({ name, color }) => (
          <Swatch
            key={color}
            group="neon-color"
            name={name}
            colour={color || accent}
            checked={neon.color === color}
            disabled={!neon.enabled}
            onChoose={() => {
              set({ color });
            }}
          />
        ))}
        <FreeColour
          label="Autre couleur du néon"
          value={neon.color || accent}
          disabled={!neon.enabled}
          onChange={(color) => {
            set({ color });
          }}
        />
      </div>
      <Radios
        name="neon-speed"
        label="Vitesse du néon"
        options={NEON_SPEEDS}
        value={neon.speed}
        disabled={!neon.enabled}
        onChange={(speed) => {
          set({ speed });
        }}
      />
      {neon.enabled && appearance.reduceMotion && (
        <p className="hint">Les animations sont réduites : la lumière reste immobile.</p>
      )}
    </>
  );
}
