// The Appearance page (KAN-44): each change shows at once and is kept from
// one launch to the next (AppearanceProvider). Three tabs (KAN-179): what the
// window looks like, how it is laid out, how easy it is to read.
import { useState } from "react";
import { useNavigation, type AppearanceTab } from "../lib/navigation";
import { useAppearance } from "../lib/useAppearance";
import { ComfortSettings } from "./ComfortSettings";
import { LayoutSettings } from "./LayoutSettings";
import { TabPanel, Tabs } from "./Tabs";
import { ThemeSettings } from "./ThemeSettings";

const TABS: { id: AppearanceTab; label: string }[] = [
  { id: "theme", label: "Thème" },
  { id: "layout", label: "Disposition" },
  { id: "comfort", label: "Confort" },
];

export function AppearancePage() {
  const { failure } = useAppearance();
  const { place, turn } = useNavigation();
  const section = TABS.find(({ id }) => id === place.section)?.id ?? "theme";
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
      <Tabs
        name="appearance"
        label="Apparence"
        className="page-tabs"
        tabs={TABS}
        current={section}
        onChoose={(chosen) => {
          if (chosen !== section) turn({ section: chosen });
        }}
      />
      <TabPanel name="appearance" tab={section}>
        {section === "theme" && <ThemeSettings />}
        {section === "layout" && <LayoutSettings />}
        {section === "comfort" && <ComfortSettings />}
      </TabPanel>
      <Reset />
    </section>
  );
}

/** Everything as at the first launch, the three tabs, after asking. */
function Reset() {
  const { loaded, reset } = useAppearance();
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        className="btn appearance-reset"
        disabled={!loaded}
        onClick={() => {
          setConfirming(true);
        }}
      >
        Revenir à l'apparence par défaut
      </button>
    );
  }
  return (
    <div
      className="settings-section confirm"
      role="alertdialog"
      aria-label="Revenir à l'apparence par défaut"
    >
      <p>
        Tout remettre comme au premier lancement, dans les trois onglets ? L'image de fond sera
        retirée.
      </p>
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
  );
}
