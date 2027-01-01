import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppearanceProvider } from "./components/AppearanceProvider";
import { ColumnEdge } from "./components/ColumnEdge";
import { DatabaseBanner } from "./components/DatabaseBanner";
import { NowPlaying } from "./components/NowPlaying";
import { DropZone } from "./components/DropZone";
import { DuplicatesPage } from "./components/DuplicatesPage";
import { FavoritesPage } from "./components/FavoritesPage";
import { UpdateNotice } from "./components/UpdateNotice";
import { FocusTips } from "./components/FocusTips";
import { HealthPage } from "./components/HealthPage";
import { HomePage } from "./components/HomePage";
import { Icon, type IconName } from "./components/Icon";
import { LibrariesPage } from "./components/LibrariesPage";
import { LoudnessDialog, LoudnessNotice } from "./components/LoudnessDialog";
import { PhoneNotice } from "./components/PhoneNotice";
import { Mediatheque, MediathequeButton } from "./components/Mediatheque";
import { ModulesFrame } from "./components/ModulesFrame";
import { ModulesMenu } from "./components/ModulesMenu";
import { NavButton } from "./components/NavButton";
import { Notices } from "./components/Notices";
import { NowSide } from "./components/NowSide";
import { QueueMenus } from "./components/QueueMenu";
import { PlayerKeys } from "./components/PlayerKeys";
import { PlayerSays } from "./components/PlayerSays";
import { PlaylistsPage } from "./components/PlaylistsPage";
import { SettingsPage } from "./components/SettingsPage";
import { SideFoot } from "./components/SideFoot";
import { Stage } from "./components/Stage";
import { StatsPage, type TracksStart } from "./components/StatsPage";
import { TracksProvider } from "./components/TracksProvider";
import { TracksPage } from "./components/TracksPage";
import { UpdateDialog } from "./components/UpdateDialog";
import { Wall } from "./components/Wall";
import { WallMenu } from "./components/WallMenu";
import { WallPanel } from "./components/WallPanel";
import {
  columnsOf,
  lowWindow,
  narrowWindow,
  NO_ROOM_FOR_PLAYER,
  noRoomForDeck,
  placesOf,
} from "./lib/arrangement";
import {
  alike,
  amend,
  closeIn,
  goTo,
  isWall,
  NavigationContext,
  placeFrom,
  returnTo,
  searchIn,
  startAt,
  step,
  wallPlace,
  type Destination,
  type History,
  type Navigation,
  type Page,
} from "./lib/navigation";
import { SEARCH_HINT } from "./lib/search";
import { useCoversFollowLibraries } from "./lib/covers";
import { FollowContext, useFollowSetting } from "./lib/follow";
import { isRecent, keepRecent } from "./lib/home";
import { useKeptScroll } from "./lib/keptScroll";
import { openingPlace, useOpeningKept } from "./lib/opening";
import { StageContext, useStageState } from "./lib/stage";
import { statusLine } from "./lib/updater";
import { useAppearance } from "./lib/useAppearance";
import { LoudnessContext, useLoudness } from "./lib/useLoudness";
import { useMediaQuery } from "./lib/useMediaQuery";
import { useOpenLibrary } from "./lib/useModules";
import { PhoneContext, usePhone } from "./lib/usePhone";
import { playingFrom, PlayingContext, useFollowPlaying } from "./lib/playing";
import { usePageTitle } from "./lib/pageTitle";
import { PlaylistsContext, usePlaylistsState } from "./lib/usePlaylists";
import { useFavoriteCount } from "./lib/useTracks";
import { useBackgroundUpdateCheck, useUpdater } from "./lib/useUpdater";
import "./App.css";
import "./stage.css";
// After App.css: a palette's block wins over the base one (KAN-117).
import "./themes.css";

/** The pages, in the order of the classic bar and of the tabs of Platine and Modules. */
const PAGES: { page: Page; label: string; icon: IconName }[] = [
  { page: "home", label: "Accueil", icon: "home" },
  { page: "tracks", label: "Musique", icon: "music" },
  { page: "favorites", label: "Favoris", icon: "heart" },
  { page: "playlists", label: "Listes", icon: "playlists" },
  { page: "libraries", label: "Bibliothèques", icon: "libraries" },
  { page: "health", label: "Santé", icon: "health" },
  { page: "duplicates", label: "Doublons", icon: "duplicates" },
  { page: "stats", label: "Statistiques", icon: "stats" },
  { page: "settings", label: "Réglages", icon: "settings" },
];

/**
 * In the left column (KAN-171), the pages listened from, over the
 * médiathèque, which opens the libraries' and the playlists'; those of
 * « Entretien », under it.
 */
const LISTENING: Page[] = ["home", "tracks", "favorites"];
const UPKEEP: Page[] = ["health", "duplicates", "stats"];

/** Whether the « En cours » column is shown, kept from one launch to the next. */
const NOW_COLUMN = "kanade.nowColumn";

function storedNowColumn(): boolean {
  try {
    return localStorage.getItem(NOW_COLUMN) !== "hidden";
  } catch {
    return true;
  }
}

function App() {
  /** Whether the lists go to each new track of the player (KAN-163). */
  const follows = useFollowSetting();
  useOpeningKept();
  return (
    <AppearanceProvider>
      <FollowContext.Provider value={follows}>
        <TracksProvider>
          <Frame />
        </TracksProvider>
      </FollowContext.Provider>
    </AppearanceProvider>
  );
}

/**
 * The window: the médiathèque's columns (KAN-66), Platine's (KAN-156), the
 * blocks of Modules (KAN-157), the wall of covers (KAN-159), or the classic bar.
 */
function Frame() {
  const [version, setVersion] = useState("");
  const [searchAsked, setSearchAsked] = useState(0);
  const [searchSlot, setSearchSlot] = useState<HTMLDivElement | null>(null);
  const searchTaken = useRef(0);
  const { appearance } = useAppearance();
  const [history, setHistory] = useState<History>(() => startAt(openingPlace(appearance.layout)));
  const place = history.places[history.at];
  const libraryLayout = appearance.layout !== "classic";
  /** Platine (KAN-156): the player in a large column, the rest at its right. */
  const deck = appearance.layout === "deck";
  /** Modules (KAN-157): the player, its equalizer, its queue and the library in blocks. */
  const modules = appearance.layout === "modules";
  /** Those two have the lists behind a button, and the pages as tabs. */
  const tabbed = deck || modules;
  /** The wall of covers (KAN-159): the pages open over it. */
  const wall = appearance.layout === "wall";
  const covered = wall && !isWall(place);
  const openLibrary = useOpenLibrary();
  const narrowDeck = useMediaQuery(noRoomForDeck(appearance.textSize));
  /** Where the médiathèque's blocks are (KAN-155). */
  const places = placesOf(appearance.arrangement, useMediaQuery(NO_ROOM_FOR_PLAYER));
  /** A window with little room, in height or in width (KAN-192). */
  const low = useMediaQuery(lowWindow(appearance.textSize));
  const rail = useMediaQuery(narrowWindow(appearance.textSize));
  const player = modules
    ? "block"
    : wall || (deck && narrowDeck)
      ? "bottom"
      : deck
        ? "column"
        : places.player;
  const [nowColumn, setNowColumn] = useState(storedNowColumn);
  /** The Scène (KAN-158), over the whole of this. */
  const frame = useRef<HTMLDivElement>(null);
  const { stage, behind } = useStageState(frame);
  const { open: onStage, leave: leaveStage } = stage;
  const backToPage = useCallback(() => {
    leaveStage();
  }, [leaveStage]);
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
  /** The sending to the phone, which goes on from page to page (KAN-61). */
  const phone = usePhone();
  /** The number beside « Favoris » (KAN-52). */
  const favorites = useFavoriteCount();
  /** The track the player has and where its queue comes from, marked in the lists (KAN-96). */
  const playing = useFollowPlaying();
  const { origin } = playing;
  useEffect(() => {
    // Offered again by « Accueil » (KAN-213).
    if (isRecent(origin)) keepRecent(origin);
  }, [origin]);
  // The player's cover, the « En cours » column's and the background follow
  // the libraries (KAN-89).
  useCoversFollowLibraries();

  const go = useCallback(
    (to: Destination) => {
      setHistory((h) => goTo(h, placeFrom(h, to, wall)));
      openLibrary();
    },
    [openLibrary, wall],
  );
  const wallLibrary = wallPlace(history).library;
  const { page } = place;
  const open = useCallback(
    (to: Page) => {
      if (to !== page || (wall && !covered)) {
        // From another page: as it was left (KAN-167).
        setHistory((h) => returnTo(h, to, wall));
        openLibrary();
      } else if (wall && to === "tracks") {
        // Over the wall, the music's page has its lists: tracks, artists…
        go({ page: to, library: wallLibrary, listed: true });
      } else go({ page: to });
    },
    [page, wall, covered, wallLibrary, go, openLibrary],
  );
  /** What each place of the history keeps, by its number: its scroll… (KAN-167). */
  const [memory] = useState(() => new Map<number, Map<string, unknown>>());
  useEffect(() => {
    for (const id of memory.keys()) if (!history.ids.includes(id)) memory.delete(id);
  }, [memory, history.ids]);
  const navigation = useMemo<Navigation>(
    () => ({
      place,
      id: history.ids[history.at],
      go,
      open,
      turn: (change) => {
        setHistory((h) => goTo(h, { ...h.places[h.at], ...change }));
      },
      close: (change) => {
        setHistory((h) => closeIn(h, change));
      },
      search: (change) => {
        setHistory((h) => searchIn(h, change));
      },
      amend: (change) => {
        setHistory((h) => amend(h, change));
      },
      kept: (name, returned) =>
        alike(history, returned)
          .map((id) => memory.get(id)?.get(name))
          .find((value) => value !== undefined),
      keep: (name, value) => {
        const id = history.ids[history.at];
        const here = memory.get(id) ?? new Map<string, unknown>();
        memory.set(id, here.set(name, value));
      },
      back: () => {
        setHistory((h) => step(h, -1));
        openLibrary();
      },
      forward: () => {
        setHistory((h) => step(h, 1));
        openLibrary();
      },
      canBack: history.at > 0,
      canForward: history.at < history.places.length - 1,
      // Offered on the other pages: the music's search is on its own.
      askSearch: () => {
        go({ page: "tracks" });
        setSearchAsked((n) => n + 1);
      },
      searchAsked,
      takeSearch: () => {
        if (searchTaken.current >= searchAsked) return false;
        searchTaken.current = searchAsked;
        return true;
      },
      searchSlot,
    }),
    [history, place, go, open, memory, searchAsked, searchSlot, openLibrary],
  );
  /** Behind a page, the wall stays as it was, its search field put away. */
  const behindPage = useMemo<Navigation>(
    () => ({
      ...navigation,
      place: wallPlace(history),
      searchSlot: covered ? null : searchSlot,
    }),
    [navigation, history, covered, searchSlot],
  );
  /** What was open over the wall goes: an album, or a page. */
  const backToWall = useCallback(() => {
    go({ page: "tracks", library: wallLibrary });
  }, [go, wallLibrary]);

  // On the Scène, the page stays as it is, out of sight.
  usePageTitle(page, history.ids[history.at]);

  useEffect(() => {
    invoke<string>("app_version")
      .then(setVersion)
      .catch(() => {
        setVersion("");
      });
  }, []);

  // The search field, in the top bar, looks through a list to be seen.
  useEffect(() => {
    searchSlot?.addEventListener("focusin", openLibrary);
    return () => {
      searchSlot?.removeEventListener("focusin", openLibrary);
    };
  }, [searchSlot, openLibrary]);

  // Alt+← and Alt+→, and the mouse's side buttons, as in a browser. Not on
  // the Scène: the page they would change is out of sight.
  useEffect(() => {
    if (onStage) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key] as -1 | 1 | undefined;
      if (by === undefined) return;
      event.preventDefault();
      setHistory((h) => step(h, by));
    };
    const onMouse = (event: MouseEvent) => {
      const by = { 3: -1, 4: 1 }[event.button] as -1 | 1 | undefined;
      if (by === undefined) return;
      event.preventDefault();
      setHistory((h) => step(h, by));
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mouseup", onMouse);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mouseup", onMouse);
    };
  }, [onStage]);

  function showNowColumn(shown: boolean) {
    setNowColumn(shown);
    try {
      localStorage.setItem(NOW_COLUMN, shown ? "shown" : "hidden");
    } catch {
      // Not kept: shown again at the next launch.
    }
  }

  /** All the pages' buttons, or these ones; `onChosen`: once one is, the wall's menu closes. */
  const pageButtons = (only?: Page[], onChosen?: () => void, bare = false) =>
    PAGES.filter((p) => !only || only.includes(p.page)).map((p) => (
      <NavButton
        key={p.page}
        active={p.page === page && (!wall || covered)}
        icon={libraryLayout ? p.icon : undefined}
        count={p.page === "favorites" ? favorites : null}
        playing={p.page === "favorites" ? playingFrom(playing, { kind: "favorites" }) : null}
        bare={bare}
        onSelect={() => {
          open(p.page);
          onChosen?.();
        }}
      >
        {p.label}
      </NavButton>
    ));

  const pageLabel = PAGES.filter((p) => p.page === page).map((p) => p.label)[0];

  /** The list, on the tracks a figure or a report counts. */
  const showTracks = (start: TracksStart) => {
    go({ page: "tracks", library: start.libraryId, filters: start.filters });
  };
  const main = (
    <PageFrame>
      {page === "home" && <HomePage />}
      {page === "tracks" && <TracksPage />}
      {page === "favorites" && <FavoritesPage />}
      {page === "playlists" && <PlaylistsPage />}
      {page === "libraries" && <LibrariesPage />}
      {page === "health" && (
        <HealthPage
          onDuplicates={() => {
            go({ page: "duplicates" });
          }}
          onShow={showTracks}
        />
      )}
      {page === "duplicates" && <DuplicatesPage />}
      {page === "stats" && <StatsPage onShow={showTracks} />}
      {page === "settings" && <SettingsPage version={version} onInstall={confirm} />}
    </PageFrame>
  );

  const bar = (
    <NowPlaying
      column={
        // Neither Platine nor the wall has an « En cours » column.
        deck || wall
          ? undefined
          : {
              shown: nowColumn,
              toggle: () => {
                showNowColumn(!nowColumn);
              },
            }
      }
    />
  );
  const menuEdge = !rail && <ColumnEdge column="menu" side={places.menu} label="Largeur du menu" />;
  const picturesOf = (only: Page[]) => pageButtons(only, undefined, true);
  /** What the left column holds: in a narrow or a low window, pages without their names (KAN-192). */
  const menu = rail ? (
    <>
      <nav className="pages-nav" aria-label="Pages">
        {picturesOf(LISTENING)}
      </nav>
      <MediathequeButton bare />
      <nav className="pages-nav side-foot" aria-label="Entretien et réglages">
        {picturesOf([...UPKEEP, "settings"])}
      </nav>
    </>
  ) : low ? (
    <>
      <nav className="pages-nav pages-row" aria-label="Pages">
        {picturesOf([...LISTENING, ...UPKEEP, "settings"])}
      </nav>
      <Mediatheque />
    </>
  ) : (
    <>
      <nav className="pages-nav" aria-label="Pages">
        {pageButtons(LISTENING)}
      </nav>
      <Mediatheque />
      <SideFoot
        here={UPKEEP.includes(page)}
        upkeep={pageButtons(UPKEEP)}
        settings={pageButtons(["settings"])}
      />
    </>
  );
  /** A column beside the page: the pages and lists, or what plays. */
  const columnOf = (column: "menu" | "now") =>
    column === "menu" ? (
      <Fragment key={column}>
        {places.menu === "right" && menuEdge}
        <aside className="library-side">{menu}</aside>
        {places.menu === "left" && menuEdge}
      </Fragment>
    ) : places.player === "column" ? (
      <NowPlaying key="player" tall={places.now} />
    ) : (
      <NowSide
        key={column}
        open={nowColumn}
        side={places.now}
        onClose={() => {
          showNowColumn(false);
        }}
      />
    );
  const columns = deck ? (["page"] as const) : columnsOf(places);
  const beside = (from: number, to?: number) =>
    columns.slice(from, to).map((column) => column !== "page" && columnOf(column));
  const pageAt = columns.indexOf("page");
  /** The pages over the page, in Platine and in Modules. */
  const tabs = (
    <nav className="pages-tabs" aria-label="Pages">
      {pageButtons()}
    </nav>
  );

  return (
    <NavigationContext.Provider value={navigation}>
      <PlayingContext.Provider value={playing}>
        <PlaylistsContext.Provider value={playlists}>
          <LoudnessContext.Provider value={loudness.analysing}>
            <PhoneContext.Provider value={phone.phoning}>
              <StageContext.Provider value={stage}>
                <QueueMenus>
                  <div
                    ref={frame}
                    style={behind}
                    className={`app${libraryLayout ? " app-library" : ""}`}
                    data-player={libraryLayout ? player : undefined}
                    data-menu={libraryLayout && !tabbed && !wall ? places.menu : undefined}
                    data-now={libraryLayout && !tabbed && !wall ? places.now : undefined}
                    data-low={low || undefined}
                    data-rail={rail || undefined}
                  >
                    {libraryLayout ? (
                      <>
                        {deck && player === "column" && <NowPlaying deck />}
                        <header className="topbar">
                          {!tabbed && !wall && <span className="brand">Kanade</span>}
                          {wall && (
                            <WallMenu
                              page={covered ? pageLabel : null}
                              pages={(close) => (
                                <>
                                  <NavButton
                                    active={!covered}
                                    icon="wall"
                                    onSelect={() => {
                                      backToWall();
                                      close();
                                    }}
                                  >
                                    Mur de pochettes
                                  </NavButton>
                                  {/* The libraries' and the playlists' beside them, in the médiathèque. */}
                                  {pageButtons([...LISTENING, ...UPKEEP, "settings"], close)}
                                </>
                              )}
                            />
                          )}
                          {/* Nothing over the covers: nor over the wall's. */}
                          {(!wall || covered || place.reveal) && (
                            <div className="history-btns">
                              <button
                                type="button"
                                className="round-btn"
                                aria-label="Page précédente"
                                title="Page précédente (Alt+←)"
                                disabled={!navigation.canBack}
                                onClick={navigation.back}
                              >
                                <Icon name="back" />
                              </button>
                              <button
                                type="button"
                                className="round-btn"
                                aria-label="Page suivante"
                                title="Page suivante (Alt+→)"
                                disabled={!navigation.canForward}
                                onClick={navigation.forward}
                              >
                                <Icon name="forward" />
                              </button>
                            </div>
                          )}
                          {tabbed && <MediathequeButton />}
                          <div className="top-center">
                            {/* On the music's page or the favourites', its search field comes here. */}
                            {page === "tracks" || page === "favorites" ? (
                              <div ref={setSearchSlot} className="top-search" />
                            ) : (
                              <button
                                type="button"
                                className="search-pill"
                                onClick={navigation.askSearch}
                              >
                                <Icon name="search" />
                                <span className="sr-only">Rechercher dans la musique : </span>
                                <span className="search-pill-text">{SEARCH_HINT}</span>
                                <kbd>Ctrl+F</kbd>
                              </button>
                            )}
                          </div>
                          <UpdateButton onOpen={confirm} />
                          {modules && <ModulesMenu />}
                          {deck && tabs}
                        </header>
                        {modules ? (
                          <>
                            <DatabaseBanner />
                            <ModulesFrame
                              library={
                                <>
                                  {tabs}
                                  {main}
                                </>
                              }
                            />
                          </>
                        ) : wall ? (
                          <>
                            <NavigationContext.Provider value={behindPage}>
                              <Wall covered={covered} />
                            </NavigationContext.Provider>
                            {covered && (
                              <WallPanel label={pageLabel} onClose={backToWall}>
                                {main}
                              </WallPanel>
                            )}
                            {bar}
                          </>
                        ) : (
                          <>
                            {player === "top" && bar}
                            {/* The page stays the same element wherever the blocks go:
                            it keeps its scroll, and the focus on its choices. */}
                            {beside(0, pageAt)}
                            <div className="center-column">
                              <DatabaseBanner />
                              {main}
                            </div>
                            {beside(pageAt + 1)}
                            {player === "bottom" && bar}
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <header className="topbar">
                          <span className="brand">Kanade</span>
                          <nav className="nav">{pageButtons()}</nav>
                          <UpdateButton onOpen={confirm} />
                        </header>
                        <DatabaseBanner />
                        {main}
                        <NowPlaying />
                      </>
                    )}
                    {/* What was just done, and what runs in the background (KAN-176). */}
                    <Notices />
                    <FocusTips />
                    {loudness.run && !loudness.shown && (
                      <LoudnessNotice
                        run={loudness.run}
                        onShow={loudness.show}
                        onClose={loudness.close}
                      />
                    )}
                    {phone.run && (
                      <PhoneNotice
                        run={phone.run}
                        shown={phone.shown}
                        titles={phone.titles}
                        onShow={phone.show}
                        onCancel={phone.cancel}
                        onDismiss={phone.dismiss}
                      />
                    )}
                    <PlayerSays />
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
                  {onStage && <Stage onLeave={backToPage} />}
                  {/* Winamp's keys, F1 and Ctrl+J (KAN-75), over the Scène too. */}
                  <PlayerKeys />
                </QueueMenus>
              </StageContext.Provider>
            </PhoneContext.Provider>
          </LoudnessContext.Provider>
        </PlaylistsContext.Provider>
      </PlayingContext.Provider>
    </NavigationContext.Provider>
  );
}

/** The page, whose scroll is kept with its place (KAN-167). */
function PageFrame({ children }: { children: ReactNode }) {
  const main = useRef<HTMLElement>(null);
  useKeptScroll(main, "page");
  return <main ref={main}>{children}</main>;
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
      <Icon name="import" size={16} /> {available} disponible
    </button>
  );
}

export default App;
