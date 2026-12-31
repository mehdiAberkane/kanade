// The Réglages page (KAN-178): a summary beside the settings, in seven groups,
// one shown at a time; a search that leaves only the sections it finds. A
// link « Réglages › Lecture » anywhere in Kanade opens its section. The first
// group is the appearance (KAN-171).
import { useEffect, useState, type ReactNode } from "react";
import { useNavigation } from "../lib/navigation";
import {
  groupAt,
  searchSettings,
  sectionsAt,
  SETTINGS_GROUPS,
  type SectionId,
  type SettingsPlace,
} from "../lib/settingsSections";
import { useSettings } from "../lib/useSettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { BackupSettings } from "./BackupSettings";
import { ComfortSettings } from "./ComfortSettings";
import { CrossfadeSettings } from "./CrossfadeSettings";
import { EndlessSettings } from "./EndlessSettings";
import { EqualizerSettings } from "./EqualizerSettings";
import { FollowSettings } from "./FollowSettings";
import { InPlaceSettings } from "./InPlaceSettings";
import { KeysSettings } from "./KeysSettings";
import { LayoutSettings } from "./LayoutSettings";
import { LevelingSettings } from "./LevelingSettings";
import { LibrarySettings } from "./LibrarySettings";
import { ListenBrainzSettings } from "./ListenBrainzSettings";
import { MarksSettings } from "./MarksSettings";
import { OnlineSettings } from "./OnlineSettings";
import { PhoneSettings } from "./PhoneSettings";
import { PlayerSettings } from "./PlayerSettings";
import { PlaylistSettings } from "./PlaylistSettings";
import { PreviousSettings } from "./PreviousSettings";
import { ThemeSettings } from "./ThemeSettings";
import { UpdateSettings } from "./UpdateSettings";

interface Props {
  /** Installed version, from the Rust side; empty until it answers. */
  version: string;
  /** Opens the window that shows the new version's notes and asks first. */
  onInstall: () => void;
}

export function SettingsPage({ version, onInstall }: Props) {
  const { settings, failure, save } = useSettings();
  const { place, id, turn, kept } = useNavigation();
  const [query, setQuery] = useState("");
  const opened = groupAt(place.section);
  const here = sectionsAt(place.section);
  /** Alone on the page, a section is where the page is, not a part of it to go down to. */
  const alone = here.length < opened.sections.length;
  const at = alone ? here[0].id : place.section;
  const searching = query.trim() !== "";
  const found = searching ? searchSettings(query) : [{ group: opened, sections: here }];

  // A section asked for is brought to the top, once drawn; gone back to, the
  // page is where it was left (useKeptScroll).
  useEffect(() => {
    const section = place.section && document.getElementById(`settings-${place.section}`);
    if (!section || kept("page", true) !== undefined) return;
    if (!alone) section.scrollIntoView({ block: "start" });
    // The keyboard starts there too, unless it is on the button that led there,
    // the summary's or the page's, or in the section already: a layout chosen
    // draws the page anew.
    const focused = document.activeElement;
    if (!focused?.closest("nav [aria-current]") && !section.contains(focused)) {
      section.focus({ preventScroll: true });
    }
    // Once per place.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [id]);

  const shared = { settings, save };
  const parts: Record<SectionId, ReactNode> = {
    theme: (
      <AppearanceSettings title="Thème">
        <ThemeSettings />
      </AppearanceSettings>
    ),
    layout: (
      <AppearanceSettings title="Disposition">
        <LayoutSettings />
      </AppearanceSettings>
    ),
    comfort: (
      <AppearanceSettings title="Confort">
        <ComfortSettings />
      </AppearanceSettings>
    ),
    scan: <LibrarySettings {...shared} />,
    playlists: <PlaylistSettings />,
    "in-place": <InPlaceSettings />,
    player: <PlayerSettings />,
    follow: <FollowSettings {...shared} />,
    previous: <PreviousSettings />,
    endless: <EndlessSettings />,
    crossfade: <CrossfadeSettings />,
    leveling: <LevelingSettings />,
    equalizer: <EqualizerSettings />,
    keys: <KeysSettings />,
    phone: <PhoneSettings />,
    online: <OnlineSettings {...shared} />,
    listenbrainz: <ListenBrainzSettings />,
    updates: <UpdateSettings {...shared} version={version} onInstall={onInstall} />,
    backup: <BackupSettings />,
    marks: <MarksSettings />,
  };

  const entry = (to: SettingsPlace, title: string) => (
    <button
      type="button"
      className="side-item"
      aria-current={!searching && to === at ? "true" : undefined}
      onClick={() => {
        setQuery("");
        turn({ section: to });
      }}
    >
      <span className="side-name">{title}</span>
    </button>
  );

  return (
    <section className="page settings">
      <h1>Réglages</h1>
      {failure && (
        <p className="status status-error settings-failure" role="alert">
          {failure}
        </p>
      )}
      <div className="settings-columns">
        <div className="settings-rail">
          <div className="settings-summary">
            <input
              type="search"
              className="search-field"
              aria-label="Rechercher un réglage"
              placeholder="Rechercher un réglage"
              value={query}
              maxLength={100}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !query) return;
                event.preventDefault();
                setQuery("");
              }}
            />
            <nav aria-label="Sommaire des réglages">
              <ul>
                {(searching ? found.map(({ group }) => group) : SETTINGS_GROUPS).map((group) => {
                  const shown =
                    group === opened && !searching
                      ? group.sections
                      : (found.find((one) => one.group === group)?.sections ?? []);
                  return (
                    <li key={group.id}>
                      {entry(group.id, group.title)}
                      {/* A group of one section says it already. */}
                      {shown.length > 0 && group.sections.length > 1 && (
                        <ul>
                          {shown.map((section) => (
                            <li key={section.id}>
                              {entry(section.id as SectionId, section.title)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        </div>
        <div className="settings-parts">
          {found.flatMap(({ sections }) =>
            sections.map((section) => (
              <div
                key={section.id}
                id={`settings-${section.id}`}
                className="settings-part"
                tabIndex={-1}
              >
                {parts[section.id as SectionId]}
              </div>
            )),
          )}
          {found.length === 0 && (
            <p className="hint" role="status">
              Aucun réglage pour « {query.trim()} ».
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
