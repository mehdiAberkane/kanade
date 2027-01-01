import type { Settings } from "../lib/libraries";
import { useSettings } from "../lib/useSettings";

/**
 * A setting beside what it changes (KAN-178) rather than on the Réglages
 * page: how the lists sort, in « Colonnes »; how the artists are grouped, on
 * their tab; the page Kanade opens on, at the foot of « Accueil ». The lists
 * follow at once (useListSettings).
 */
export function SettingBox(props: {
  name: "ignoreArticles" | "groupFeaturing" | "opensHome";
  title?: string;
  children: string;
}) {
  const { settings, failure, save } = useSettings();
  return (
    <>
      <label title={props.title}>
        <input
          type="checkbox"
          checked={settings?.[props.name] ?? false}
          disabled={!settings}
          onChange={(event) => {
            const change: Partial<Settings> = { [props.name]: event.target.checked };
            void save(change);
          }}
        />{" "}
        {props.children}
      </label>
      {failure && (
        <span className="status status-error" role="alert">
          {failure}
        </span>
      )}
    </>
  );
}
