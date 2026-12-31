// The Appearance page (KAN-44): each change shows at once and is kept from
// one launch to the next (AppearanceProvider). Three tabs (KAN-179): what the
// window looks like, how it is laid out, how easy it is to read.
import { useState } from "react";
import { useNavigation, type AppearanceTab } from "../lib/navigation";
import { useAppearance } from "../lib/useAppearance";
import { ComfortSettings } from "./ComfortSettings";
import { Confirm } from "./Dialog";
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
            Tout redevient comme au premier lancement, dans les trois onglets. L'image de fond est
            retirée.
          </p>
        </Confirm>
      )}
    </>
  );
}
