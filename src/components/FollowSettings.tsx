import type { Settings } from "../lib/libraries";
import { useKeys } from "../lib/useKeys";

interface Props {
  /** null until the Rust side answers: the box waits, disabled. */
  settings: Settings | null;
  save: (change: Partial<Settings>) => Promise<void>;
}

/**
 * Settings › Lecture › Morceau en cours (KAN-163): the list on the page goes
 * to each new track of the built-in player.
 */
export function FollowSettings({ settings, save }: Props) {
  const keys = useKeys();
  return (
    <div className="card settings-section">
      <h2>Morceau en cours</h2>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={settings?.followPlaying ?? false}
          disabled={!settings}
          onChange={(event) => void save({ followPlaying: event.target.checked })}
        />
        Suivre le morceau en cours dans la liste
      </label>
      <p className="hint">
        À chaque changement de morceau, la liste affichée se déplace jusqu'à lui, s'il est dedans et
        qu'on ne le voit pas. Les morceaux choisis dans la liste le restent. Sans ce réglage,{" "}
        {keys.hint("« Montrer le morceau en cours » y va à la demande", "reveal")}.
      </p>
    </div>
  );
}
