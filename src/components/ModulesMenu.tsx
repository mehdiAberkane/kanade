// « Modules », in the top bar of the layout of that name (KAN-157): the
// blocks shown, one hidden put back here, and the arrangement of the first
// day given back.
import { FIRST_MODULES, hiding, isFirstModules, MODULES } from "../lib/modules";
import { useAppearance } from "../lib/useAppearance";
import { Icon } from "./Icon";
import { PopoverButton } from "./PopoverButton";

export function ModulesMenu() {
  const { appearance, update } = useAppearance();
  const { modules } = appearance;
  return (
    <PopoverButton
      className="mediatheque-btn modules-btn"
      content={
        <>
          <Icon name="modules" />
          <span className="mediatheque-btn-text">Modules</span>
          <Icon name="down" size={16} />
        </>
      }
      label="Blocs affichés"
    >
      {(close) => (
        <div className="modules-menu">
          {MODULES.map(({ id, label }) => (
            <label key={id} className="choice">
              <input
                type="checkbox"
                checked={!modules.hidden.includes(id)}
                onChange={(event) => {
                  update({ modules: hiding(modules, id, !event.target.checked) });
                }}
              />
              {label}
            </label>
          ))}
          <p className="hint">
            Glisse un bloc par son titre, ou choisis sa poignée avec Tab et utilise les flèches.
          </p>
          <button
            type="button"
            className="btn"
            disabled={isFirstModules(modules)}
            onClick={() => {
              update({ modules: FIRST_MODULES });
              close();
            }}
          >
            Remettre la disposition d'origine
          </button>
        </div>
      )}
    </PopoverButton>
  );
}
