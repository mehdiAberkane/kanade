import type { Audio, PlayerState } from "../lib/audio";
import { CrossfadeLength } from "./CrossfadeSettings";
import { EqualizerBlock } from "./EqualizerSettings";
import { Icon } from "./Icon";
import { LevelingChoice } from "./LevelingSettings";
import { PopoverButton } from "./PopoverButton";
import { SettingsLinks } from "./SettingsLinks";

/**
 * « Son », in the player (KAN-222): what is set by ear while a track plays,
 * without leaving the page. The equalizer, how long a track fades into the
 * next, the evened volume: the same as in Réglages, which has the rest.
 */
export function SoundButton({ audio, state }: { audio: Audio; state: PlayerState }) {
  const { on } = state.equalizer;
  return (
    <PopoverButton
      className={`now-btn${on ? " now-on" : ""}`}
      content={<Icon name="sound" />}
      name={on ? "Son : égaliseur activé" : "Son : égaliseur, fondu, volume égalisé"}
      label="Son"
      floating
    >
      {(close) => (
        <div className="sound-panel">
          <EqualizerBlock audio={audio} />
          <CrossfadeLength audio={audio} />
          <LevelingChoice state={state} control={audio.control} />
          <p className="hint">
            <SettingsLinks onGo={close}>
              Le reste est dans Réglages › Fondu enchaîné et Réglages › Volume égalisé.
            </SettingsLinks>
          </p>
        </div>
      )}
    </PopoverButton>
  );
}
