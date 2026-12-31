// Réglages › Apparence (KAN-44): each change shows at once and is kept from
// one launch to the next (AppearanceProvider). Three sections, each shown
// alone (KAN-179, KAN-171): what the window looks like, how it is laid out,
// how easy it is to read.
import { useState, type ReactNode } from "react";
import { useAppearance } from "../lib/useAppearance";
import { Confirm } from "./Dialog";

/** One of the sections: its title, what it holds, and the way back to the first launch. */
export function AppearanceSettings({ title, children }: { title: string; children: ReactNode }) {
  const { failure } = useAppearance();
  return (
    <>
      <h2 className="appearance-title">{title}</h2>
      <p className="hint">
        Chaque changement se voit tout de suite et reste d'un lancement à l'autre.
      </p>
      {failure && (
        <p className="status status-error settings-failure" role="alert">
          {failure}
        </p>
      )}
      {children}
      <Reset />
    </>
  );
}

/** Everything as at the first launch, the three sections, after asking. */
function Reset() {
  const { loaded, reset } = useAppearance();
  const [asking, setAsking] = useState(false);
  const done = () => {
    setAsking(false);
  };
  return (
    <>
      <button
        className="btn appearance-reset"
        disabled={!loaded}
        onClick={() => {
          setAsking(true);
        }}
      >
        Revenir à l'apparence par défaut…
      </button>
      {asking && (
        <Confirm
          title="Revenir à l'apparence par défaut"
          action="Tout remettre"
          destroys
          onConfirm={() => {
            done();
            void reset();
          }}
          onCancel={done}
        >
          <p>
            Tout redevient comme au premier lancement : le thème, la disposition et le confort.
            L'image de fond est retirée.
          </p>
        </Confirm>
      )}
    </>
  );
}
