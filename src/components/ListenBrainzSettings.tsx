import { useId, useState } from "react";
import { count } from "../lib/libraries";
import { problemLine, sendingLine, useListenBrainz } from "../lib/listenbrainz";

/** The user's token, given once: never kept nor shown here. */
function TokenForm({
  label,
  busy,
  connect,
}: {
  label: string;
  busy: boolean;
  connect: (token: string) => Promise<boolean>;
}) {
  const [token, setToken] = useState("");
  const hint = useId();
  return (
    <form
      className="settings-row"
      onSubmit={(event) => {
        event.preventDefault();
        void connect(token).then((done) => {
          if (done) setToken("");
        });
      }}
    >
      <label className="settings-row listenbrainz-token">
        Jeton d'utilisateur
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          aria-describedby={hint}
          onChange={(event) => {
            setToken(event.target.value);
          }}
        />
      </label>
      <button type="submit" className="btn" disabled={busy || token.trim() === ""}>
        {busy ? "Vérification…" : label}
      </button>
      <p className="hint" id={hint}>
        Il est sur <strong>listenbrainz.org/settings</strong>, une fois connecté à ton compte.
        Kanade le confie au gestionnaire d'identifiants de Windows : il n'est ni dans sa base, ni
        dans la sauvegarde des données.
      </p>
    </form>
  );
}

/**
 * Réglages › Envoi des écoutes à ListenBrainz (KAN-95): the listens of the built-in player
 * sent to the user's ListenBrainz account. Off until they connect one.
 */
export function ListenBrainzSettings() {
  const { state, failure, busy, connect, control } = useListenBrainz();
  const problem = state?.problem ?? null;
  return (
    <div className="card settings-section">
      <h2>Envoi des écoutes à ListenBrainz</h2>
      <p className="hint">
        ListenBrainz (listenbrainz.org) est un carnet d'écoutes en ligne, gratuit, fait par les
        auteurs de MusicBrainz. Une fois ton compte connecté, Kanade y envoie ce que son lecteur
        intégré joue : <strong>l'artiste, le titre, l'album et l'heure de l'écoute</strong>, avec le
        nom et la version de Kanade. Ni tes fichiers, ni leurs noms. ListenBrainz voit aussi
        l'adresse IP de ce PC, et{" "}
        <strong>tes écoutes y sont publiques : tout le monde peut les lire</strong>.
      </p>
      {failure && (
        <p className="status status-error" role="alert">
          {failure}
        </p>
      )}
      {state &&
        (state.user === null ? (
          <TokenForm label="Connecter" busy={busy} connect={connect} />
        ) : (
          <>
            <p>
              Compte connecté : <strong>{state.user}</strong>
            </p>
            <label className="settings-row">
              <input
                type="checkbox"
                checked={state.on}
                disabled={busy}
                onChange={(event) => void control(event.target.checked ? "on" : "off")}
              />
              Envoyer mes écoutes à ListenBrainz
            </label>
            <p className="status status-info" role="status">
              {sendingLine(state)}
            </p>
            {state.on && problem && (
              <p className="status status-error" role="alert">
                {problemLine(problem)}
              </p>
            )}
            {state.on && problem && problem.kind !== "later" && (
              <TokenForm label="Reconnecter" busy={busy} connect={connect} />
            )}
            <div className="settings-row">
              {state.on && problem?.kind === "later" && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void control("again")}
                >
                  Réessayer maintenant
                </button>
              )}
              {state.on && state.history > 0 && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void control("history")}
                >
                  Envoyer l'historique existant ({count(state.history, "écoute", "écoutes")})
                </button>
              )}
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void control("disconnect")}
              >
                Déconnecter
              </button>
            </div>
          </>
        ))}
      <p className="hint">
        Une écoute part quand la moitié du morceau, ou quatre minutes, ont été entendues : c'est la
        règle de ListenBrainz, plus longue que celle des compteurs de Kanade (30 s). Sans connexion
        à Internet, elle attend ici et part plus tard. Les écoutes d'avant ne partent que si tu
        envoies l'historique. Déconnecter le compte efface le jeton de Windows ; ce qui est déjà sur
        ListenBrainz se retire sur son site.
      </p>
    </div>
  );
}
