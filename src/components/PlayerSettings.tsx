import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DATA_IMPORTED } from "../lib/backup";
import { errorText } from "../lib/libraries";
import { BUILTIN, playerIcon, type Player, type Players } from "../lib/player";
import { PLAYER_CHOSEN } from "../lib/usePlayer";

/** The icon Windows shows for a player, once it came; nothing otherwise. */
function PlayerIcon({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void playerIcon(id).then((icon) => {
      if (live) setUrl(icon);
    });
    return () => {
      live = false;
    };
  }, [id]);
  return url ? <img className="player-icon" src={url} alt="" /> : <span className="player-icon" />;
}

/**
 * Settings › Lecture (KAN-45, KAN-8): which player plays the tracks.
 * Kanade's own by default; Windows' own; a player found in the registry; or
 * a program picked in Windows' picker, opened on the Rust side. « Essayer »
 * starts a player of Windows.
 */
export function PlayerSettings() {
  const [players, setPlayers] = useState<Players | null>(null);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);

  // Read again after a backup was brought in (KAN-42): it may choose another.
  useEffect(() => {
    const read = () => {
      invoke<Players>("players_list").then(setPlayers, (e: unknown) => {
        setStatus({ text: errorText(e), error: true });
      });
    };
    read();
    window.addEventListener(DATA_IMPORTED, read);
    return () => {
      window.removeEventListener(DATA_IMPORTED, read);
    };
  }, []);

  async function run(action: () => Promise<string | null>) {
    setStatus(null);
    try {
      const said = await action();
      if (said) setStatus({ text: said, error: false });
    } catch (e) {
      setStatus({ text: errorText(e), error: true });
    }
  }

  /** A player chosen: shown, and the keys told (KAN-75). */
  const chosenNow = (next: Players) => {
    setPlayers(next);
    window.dispatchEvent(new Event(PLAYER_CHOSEN));
  };

  const choose = (id: string | null) =>
    void run(async () => {
      chosenNow(await invoke<Players>("player_set", { id }));
      return null;
    });

  const chosen = players?.chosen;
  const chosenId = chosen?.kind === "program" ? chosen.player.id : null;
  // A program picked by hand is offered too, even if not found again.
  const options: Player[] = players
    ? [
        ...players.detected,
        ...(chosen?.kind === "program" && !players.detected.some((p) => p.id === chosen.player.id)
          ? [chosen.player]
          : []),
      ]
    : [];
  const opensWith = chosen && chosen.kind !== "program" ? chosen.opensWith : null;

  return (
    <div className="settings-section">
      <h2>Lecture</h2>
      <p className="hint">
        Ce que font le double clic et Entrée dans la liste, et « Lire » dans le menu du morceau.
      </p>
      <div className="player-choices" role="radiogroup" aria-label="Lire avec">
        <label className="player-choice">
          <input
            type="radio"
            name="player"
            checked={chosen?.kind === "builtin"}
            disabled={!players}
            onChange={() => {
              choose(BUILTIN);
            }}
          />
          <span className="player-icon" />
          <span className="player-name">Lecteur intégré de Kanade</span>
          <span className="hint player-path">
            MP3, FLAC, M4A, Ogg Vorbis, WAV, AIFF ; les autres formats partent vers le lecteur de
            Windows
          </span>
        </label>
        <label className="player-choice">
          <input
            type="radio"
            name="player"
            checked={chosen?.kind === "default"}
            disabled={!players}
            onChange={() => {
              choose(null);
            }}
          />
          <span className="player-icon" />
          <span className="player-name">Lecteur par défaut de Windows</span>
          <span className="hint player-path">
            {opensWith
              ? `Aujourd'hui ${opensWith.name} : ${opensWith.path}`
              : "Celui qui ouvre les fichiers dans l'Explorateur"}
          </span>
        </label>
        {options.map((player) => (
          <label key={player.id} className="player-choice">
            <input
              type="radio"
              name="player"
              checked={chosenId === player.id}
              onChange={() => {
                choose(player.id);
              }}
            />
            <PlayerIcon id={player.id} />
            <span className="player-name">{player.name}</span>
            <span className="hint player-path">{player.path}</span>
          </label>
        ))}
      </div>
      {chosen?.kind === "program" && !chosen.available && (
        <p className="notice">
          {chosen.player.name} est introuvable : il a peut-être été désinstallé ou déplacé. Les
          morceaux partent vers le lecteur de Windows en attendant.
        </p>
      )}
      <div className="settings-row">
        <button
          type="button"
          className="btn"
          disabled={!players}
          onClick={() =>
            void run(async () => {
              const picked = await invoke<Players | null>("player_pick");
              if (picked) chosenNow(picked);
              return null;
            })
          }
        >
          Autre programme…
        </button>
        <button
          type="button"
          className="btn"
          disabled={!players}
          onClick={() => void run(async () => `${await invoke<string>("player_try")} démarre.`)}
        >
          Essayer
        </button>
        {status && (
          <span
            className={`status ${status.error ? "status-error" : "status-ok"}`}
            role={status.error ? "alert" : "status"}
          >
            {status.text}
          </span>
        )}
      </div>
    </div>
  );
}
