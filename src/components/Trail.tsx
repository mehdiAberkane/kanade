import type { Step } from "../lib/navigation";
import { Icon } from "./Icon";

/**
 * Where what is open is (KAN-169): « Toute la musique › Albums › Ville
 * Noël ». Each step but the last goes back to it, as it was left. It stays
 * over the page, which scrolls under it.
 */
export function Trail({ steps, name }: { steps: Step[]; name: string }) {
  return (
    <nav aria-label="Fil d'Ariane">
      <ol className="trail">
        {steps.map((step, i) => (
          // Two folders one in the other may have the same name.
          <li key={i}>
            {i > 0 && <Icon name="forward" size={16} />}
            <button type="button" className="link-btn link-quiet" onClick={step.go}>
              {step.name}
            </button>
          </li>
        ))}
        <li aria-current="page">
          <Icon name="forward" size={16} />
          {name}
        </li>
      </ol>
    </nav>
  );
}
