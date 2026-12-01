import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppearancePage } from "./components/AppearancePage";
import { AppearanceProvider } from "./components/AppearanceProvider";
import { DatabaseBanner } from "./components/DatabaseBanner";
import { NowPlaying } from "./components/NowPlaying";
import { DropZone } from "./components/DropZone";
import { DuplicatesPage } from "./components/DuplicatesPage";
import { UpdateNotice } from "./components/UpdateNotice";
import { HealthPage } from "./components/HealthPage";
import { LibrariesPage } from "./components/LibrariesPage";
import { LoudnessDialog, LoudnessNotice } from "./components/LoudnessDialog";
import { LyricsPanel } from "./components/LyricsPanel";
import { PlaylistsPage } from "./components/PlaylistsPage";
import { SettingsPage } from "./components/SettingsPage";
import { StatsPage, type TracksStart } from "./components/StatsPage";
import { TracksPage } from "./components/TracksPage";
import { UpdateDialog } from "./components/UpdateDialog";
import { statusLine } from "./lib/updater";
import { LoudnessContext, useLoudness } from "./lib/useLoudness";
import { LyricsContext, useLyricsState } from "./lib/useLyrics";
import { PlaylistsContext, usePlaylistsState } from "./lib/usePlaylists";
import { useBackgroundUpdateCheck, useUpdater } from "./lib/useUpdater";
import "./App.css";

type Page =
  | "tracks"
  | "playlists"
  | "libraries"
  | "health"
  | "duplicates"
  | "stats"
  | "appearance"
  | "settings";

function App() {
  const [version, setVersion] = useState("");
  const [page, setPage] = useState<Page>("tracks");
  /** The list opened from a figure of the statistics, with its filters. */
  const [start, setStart] = useState<TracksStart | undefined>(undefined);
  const select = (next: Page) => {
    setStart(undefined);
    setPage(next);
  };
  /** The update window: notes, then the go to install. */
  const [confirming, setConfirming] = useState(false);
  const confirm = () => {
    setConfirming(true);
  };
  useBackgroundUpdateCheck();
  /** The playlists, the same on every page (KAN-31). */
  const playlists = usePlaylistsState();
  /** The analysis of the loudness, which goes on from page to page (KAN-35). */
  const loudness = useLoudness();
  /** The lyrics panel, opened from the player or a track's menu (KAN-37). */
  const lyrics = useLyricsState();

  useEffect(() => {
    invoke<string>("app_version")
      .then(setVersion)
      .catch(() => {
        setVersion("");
      });
  }, []);

  return (
    <AppearanceProvider>
      <PlaylistsContext.Provider value={playlists}>
        <LoudnessContext.Provider value={loudness.analysing}>
          <LyricsContext.Provider value={lyrics}>
            <div className="app">
              <header className="topbar">
                <span className="brand">Kanade</span>
                <nav className="nav">
                  <NavButton current={page} page="tracks" onSelect={select}>
                    Musique
                  </NavButton>
                  <NavButton current={page} page="playlists" onSelect={select}>
                    Listes
                  </NavButton>
                  <NavButton current={page} page="libraries" onSelect={select}>
                    Bibliothèques
                  </NavButton>
                  <NavButton current={page} page="health" onSelect={select}>
                    Santé
                  </NavButton>
                  <NavButton current={page} page="duplicates" onSelect={select}>
                    Doublons
                  </NavButton>
                  <NavButton current={page} page="stats" onSelect={select}>
                    Statistiques
                  </NavButton>
                  <NavButton current={page} page="appearance" onSelect={select}>
                    Apparence
                  </NavButton>
                  <NavButton current={page} page="settings" onSelect={select}>
                    Réglages
                  </NavButton>
                </nav>
                <UpdateButton onOpen={confirm} />
              </header>
              <DatabaseBanner />

              <main>
                {page === "tracks" && (
                  <TracksPage
                    start={start}
                    onManage={() => {
                      select("libraries");
                    }}
                  />
                )}
                {page === "playlists" && <PlaylistsPage />}
                {page === "libraries" && <LibrariesPage />}
                {page === "health" && (
                  <HealthPage
                    onDuplicates={() => {
                      select("duplicates");
                    }}
                  />
                )}
                {page === "duplicates" && <DuplicatesPage />}
                {page === "stats" && (
                  <StatsPage
                    onShow={(next) => {
                      setStart(next);
                      setPage("tracks");
                    }}
                  />
                )}
                {page === "appearance" && <AppearancePage />}
                {page === "settings" && <SettingsPage version={version} onInstall={confirm} />}
              </main>
              {/* Just above the player's bar, or the window's bottom without it. */}
              <div className="lyrics-dock">
                {lyrics.target && (
                  <LyricsPanel
                    target={lyrics.target}
                    onFollow={() => {
                      lyrics.open({ follow: true });
                    }}
                    onClose={lyrics.close}
                  />
                )}
              </div>
              <NowPlaying />
              {/* What was added to a playlist, said for a moment. */}
              {playlists.notice && (
                <p className="playlist-notice" role="status">
                  {playlists.notice}
                </p>
              )}
              {loudness.run && !loudness.shown && (
                <LoudnessNotice run={loudness.run} onShow={loudness.show} />
              )}
              {loudness.shown && loudness.target && (
                <LoudnessDialog
                  target={loudness.target}
                  run={loudness.run}
                  titles={loudness.titles}
                  onStart={(request, titles) => void loudness.start(request, titles)}
                  onCancel={loudness.cancel}
                  onClose={loudness.close}
                />
              )}
              <DropZone />
              <UpdateNotice onOpen={confirm} />
              {confirming && (
                <UpdateDialog
                  version={version}
                  onClose={() => {
                    setConfirming(false);
                  }}
                />
              )}
            </div>
          </LyricsContext.Provider>
        </LoudnessContext.Provider>
      </PlaylistsContext.Provider>
    </AppearanceProvider>
  );
}

function NavButton(props: {
  current: Page;
  page: Page;
  onSelect: (page: Page) => void;
  children: string;
}) {
  const active = props.current === props.page;
  return (
    <button
      className={`nav-btn${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={() => {
        props.onSelect(props.page);
      }}
    >
      {props.children}
    </button>
  );
}

/**
 * Shown in the top bar once a newer version is found, like in Todoom. It
 * opens the update window, then shows the progress of the install.
 */
function UpdateButton({ onOpen }: { onOpen: () => void }) {
  const { available, status } = useUpdater();
  if (!available) return null;
  if (status.kind === "backingUp" || status.kind === "installing") {
    return <span className="update-btn busy">{statusLine(status)?.text}</span>;
  }
  // Small, on every page, until it is installed (KAN-51).
  return (
    <button className="update-btn" title="Voir les nouveautés et installer" onClick={onOpen}>
      ⬆ {available} disponible
    </button>
  );
}

export default App;
