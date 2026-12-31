// The Réglages page (KAN-178): a summary beside the settings, in six groups,
// one shown at a time; a search that leaves only the sections it finds. A
// link « Réglages › Lecture » anywhere in Kanade opens its section.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigation } from "../lib/navigation";
import {
  groupAt,
  searchSettings,
  SETTINGS_GROUPS,
  type SectionId,
  type SettingsPlace,
} from "../lib/settingsSections";
import { useSettings } from "../lib/useSettings";
import { BackupSettings } from "./BackupSettings";
import { CrossfadeSettings } from "./CrossfadeSettings";
import { EndlessSettings } from "./EndlessSettings";
import { EqualizerSettings } from "./EqualizerSettings";
import { FollowSettings } from "./FollowSettings";
import { InPlaceSettings } from "./InPlaceSettings";
import { KeysSettings } from "./KeysSettings";
import { LevelingSettings } from "./LevelingSettings";
import { LibrarySettings } from "./LibrarySettings";
import { ListenBrainzSettings } from "./ListenBrainzSettings";
import { MarksSettings } from "./MarksSettings";
import { OnlineSettings } from "./OnlineSettings";
import { PhoneSettings } from "./PhoneSettings";
import { PlayerSettings } from "./PlayerSettings";
import { PlaylistSettings } from "./PlaylistSettings";
import { PreviousSettings } from "./PreviousSettings";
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
  const summary = useRef<HTMLElement>(null);
  const opened = groupAt(place.section);
  const at = place.section ?? opened.id;
  const searching = query.trim() !== "";
  const found = searchSettings(searching ? query : "").filter(
    ({ group }) => searching || group === opened,
  );

  // A section asked for is brought to the top, once drawn; gone back to, the
  // page is where it was left (useKeptScroll).
  useEffect(() => {
    const section = document.getElementById(`settings-${at}`);
    if (!section || kept("page", true) !== undefined) return;
    section.scrollIntoView({ block: "start" });
    // Come from elsewhere, the keyboard starts there too.
    if (!summary.current?.contains(document.activeElement)) {
      section.focus({ preventScroll: true });
    }
    // Once per place.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [id]);

  const shared = { settings, save };
  const parts: Record<SectionId, ReactNode> = {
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
            <nav ref={summary} aria-label="Sommaire des réglages">
              <ul>
                {(searching ? found.map(({ group }) => group) : SETTINGS_GROUPS).map((group) => {
                  const shown = found.find((one) => one.group === group)?.sections ?? [];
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
