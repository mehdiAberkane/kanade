import { useNavigation } from "../lib/navigation";
import { cutAtSettings } from "../lib/settingsSections";
import { useStage } from "../lib/stage";

/**
 * A text whose « Réglages › Lecture » opens that section (KAN-178). `onGo`
 * closes the window it is in, before the page changes under it.
 */
export function SettingsLinks({ children, onGo }: { children: string; onGo?: () => void }) {
  const { go } = useNavigation();
  const { leave } = useStage();
  return cutAtSettings(children).map(({ text, section }, i) =>
    section ? (
      <button
        key={i}
        type="button"
        className="link-btn"
        onClick={() => {
          onGo?.();
          // From the Scène too: the page comes back first.
          leave(() => {
            go({ page: "settings", section });
          });
        }}
      >
        {text}
      </button>
    ) : (
      text
    ),
  );
}
