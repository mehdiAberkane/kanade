// Kanade's appearance (KAN-44): read from the database at launch (the last
// one shown comes at once from the browser's storage), applied to <html>,
// to the title bar and to the zoom on each change, kept a moment later.
// Also the background image, the neon light behind the page, the zoom from
// the keyboard and the wheel, and (KAN-46) the cover of the track loaded in
// place of the image, and Windows 11's Mica behind the window.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  applyAppearance,
  cacheAppearance,
  cachedAppearance,
  DEFAULT_APPEARANCE,
  glassOf,
  sceneOf,
  shownPalette,
  stepZoom,
  themeOf,
  type Appearance,
} from "../lib/appearance";
import { followPlayer, type Playable } from "../lib/audio";
import { DATA_IMPORTED } from "../lib/backup";
import { loadCover, toBlob } from "../lib/covers";
import { ImageError, imageToBackground } from "../lib/image";
import { errorText } from "../lib/libraries";
import { AppearanceContext, type AppearanceState } from "../lib/useAppearance";
import { useMediaQuery } from "../lib/useMediaQuery";
import { setPageZoom, setWindowTheme } from "../lib/window";

/** A slider or a colour being dragged is kept once it rests. */
const SAVE_DELAY_MS = 300;
/** How long the zoom level stays on screen. */
const ZOOM_SHOWN_MS = 1200;
/** Wheel distance for one zoom level: a notch of a mouse wheel. */
const WHEEL_STEP = 50;

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState(cachedAppearance);
  const current = useRef(appearance);
  const [loaded, setLoaded] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The palette may have one mode only (KAN-117): it wins over the theme.
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
  const theme = themeOf(appearance, systemDark);
  const bothModes = shownPalette(appearance).modes.length > 1;
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The appearance waiting for its save, if any. */
  const waiting = useRef<Appearance | null>(null);
  const [shownZoom, setShownZoom] = useState<number | null>(null);
  const hidingZoom = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = useCallback((next: Appearance) => {
    current.current = next;
    setAppearance(next);
  }, []);

  // Read once, and again after a backup was brought in (KAN-42); an
  // answer after the window closed changes nothing.
  useEffect(() => {
    const read = () =>
      invoke<Appearance>("appearance_get").then(
        (saved) => {
          show({ ...DEFAULT_APPEARANCE, ...saved });
        },
        (e: unknown) => {
          setFailure(errorText(e));
        },
      );
    void read().finally(() => {
      setLoaded(true);
    });
    const again = () => void read();
    window.addEventListener(DATA_IMPORTED, again);
    return () => {
      window.removeEventListener(DATA_IMPORTED, again);
    };
  }, [show]);

  const update = useCallback(
    (change: Partial<Appearance>) => {
      const next = { ...current.current, ...change };
      show(next);
      clearTimeout(saving.current);
      waiting.current = next;
      saving.current = setTimeout(() => {
        waiting.current = null;
        invoke("appearance_set", { appearance: next }).then(
          () => {
            setFailure(null);
          },
          (e: unknown) => {
            setFailure(errorText(e));
          },
        );
      }, SAVE_DELAY_MS);
    },
    [show],
  );

  // Gone (a test's end: the window's page never unmounts) with a save still
  // waiting: made now, never later into what comes next.
  useEffect(
    () => () => {
      clearTimeout(saving.current);
      const left = waiting.current;
      waiting.current = null;
      if (left) void invoke("appearance_set", { appearance: left }).catch(() => undefined);
    },
    [],
  );

  const zoomTo = useCallback(
    (zoom: number) => {
      if (zoom !== current.current.zoom) update({ zoom });
      setShownZoom(zoom);
      clearTimeout(hidingZoom.current);
      hidingZoom.current = setTimeout(() => {
        setShownZoom(null);
      }, ZOOM_SHOWN_MS);
    },
    [update],
  );

  const zoomBy = useCallback(
    (steps: number) => {
      zoomTo(stepZoom(current.current.zoom, steps));
    },
    [zoomTo],
  );

  // Ctrl + wheel, Ctrl + + / - / 0, as in a browser (a trackpad's pinch
  // comes as Ctrl + wheel too). WebView2's own zoom is off (Tauri's default).
  useEffect(() => {
    let wheel = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      wheel += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 40 : event.deltaY;
      // One level a notch, whatever distance the system gives a notch.
      if (Math.abs(wheel) < WHEEL_STEP) return;
      const up = wheel < 0;
      wheel = 0;
      zoomBy(up ? 1 : -1);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey) return;
      if (event.key === "+" || event.key === "=" || event.code === "NumpadAdd") zoomBy(1);
      else if (event.key === "-" || event.code === "NumpadSubtract") zoomBy(-1);
      // On a French keyboard 0 needs Shift (à without it): the key's place counts.
      else if (event.key === "0" || event.code === "Digit0" || event.code === "Numpad0")
        zoomTo(100);
      else return;
      event.preventDefault();
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [zoomBy, zoomTo]);

  const background = useBackground();
  const cover = useLoadedCover(appearance.coverBackground);
  // The palette's own picture (KAN-130), when there is no other.
  const own = cover ?? background.url;
  const scene = own === null ? sceneOf(appearance) : null;
  const image = own ?? scene?.url ?? null;
  const { supported: micaSupported, shown: micaShown } = useMica(appearance.mica, theme === "dark");
  // The page lets Mica through only once the Rust side has put it: else the
  // window, transparent, would show the desktop as it is.
  const mica = micaShown && image === null;
  // Something behind the page: its panels let it through (App.css), as
  // much as the transparency chosen keeps the text readable (KAN-116).
  const backdrop = image !== null || appearance.neon.enabled || mica;
  const hasImage = image !== null;
  const glass = useMemo(
    () => (backdrop ? glassOf(appearance, theme, { image: hasImage, mica, scene }) : null),
    [backdrop, appearance, theme, hasImage, mica, scene],
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    applyAppearance(root, appearance, theme, glass);
    if (backdrop) root.dataset.backdrop = "";
    else delete root.dataset.backdrop;
    if (mica) root.dataset.mica = "";
    else delete root.dataset.mica;
    cacheAppearance(appearance);
  }, [appearance, theme, backdrop, mica, glass]);

  useEffect(() => {
    setWindowTheme(appearance.theme === "system" && bothModes ? null : theme);
  }, [appearance.theme, theme, bothModes]);

  useEffect(() => {
    setPageZoom(appearance.zoom / 100);
  }, [appearance.zoom]);

  const clearBackground = background.clear;
  const reset = useCallback(async () => {
    update(DEFAULT_APPEARANCE);
    await clearBackground();
  }, [update, clearBackground]);

  const value: AppearanceState = useMemo(
    () => ({
      appearance,
      theme,
      systemDark,
      loaded,
      failure,
      update,
      zoomBy,
      zoomTo,
      reset,
      background,
      micaSupported,
    }),
    [
      appearance,
      theme,
      systemDark,
      loaded,
      failure,
      update,
      zoomBy,
      zoomTo,
      reset,
      background,
      micaSupported,
    ],
  );

  return (
    <AppearanceContext.Provider value={value}>
      {(image !== null || appearance.neon.enabled) && (
        <div className="backdrop" aria-hidden="true">
          {image && (
            <>
              <div
                className={cover ? "backdrop-image is-cover" : "backdrop-image"}
                style={{ backgroundImage: `url("${image}")` }}
              />
              <div className="backdrop-veil" />
            </>
          )}
          {appearance.neon.enabled && (
            <div className="neon">
              <span />
              <span />
            </div>
          )}
        </div>
      )}
      {children}
      {shownZoom !== null && (
        <div className="zoom-level" role="status">
          {shownZoom} %
        </div>
      )}
    </AppearanceContext.Provider>
  );
}

/**
 * Mica behind the window (KAN-46), asked of the Rust side on each change of
 * the setting or the theme. `supported`: whether Windows has it, null until
 * it answers; `shown`: on, and put by the Rust side. Mica stays put while
 * an image hides it, so that the image going away shows no gap.
 */
function useMica(on: boolean, dark: boolean): { supported: boolean | null; shown: boolean } {
  const [answer, setAnswer] = useState<{ supported: boolean; on: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void invoke<boolean>("window_mica", { on, dark })
      // Not answered: as without Mica, the page keeps its own background.
      .catch(() => false)
      .then((supported) => {
        if (live) setAnswer({ supported, on });
      });
    return () => {
      live = false;
    };
  }, [on, dark]);
  return {
    supported: answer?.supported ?? null,
    shown: on && answer !== null && answer.on && answer.supported,
  };
}

/**
 * The cover of the track loaded in the player, playing or paused, while
 * `wanted` (KAN-46): null without a track or a cover. The previous cover
 * stays until the next one is ready, so the background does not blink.
 */
function useLoadedCover(wanted: boolean): string | null {
  const [track, setTrack] = useState<Playable | null>(null);
  const [shown, setShown] = useState<string | null>(null);

  useEffect(() => {
    // The track is shown only while wanted: an answer that comes after the
    // box was unticked does nothing. No player (no database): no cover.
    if (!wanted) return;
    return followPlayer((state) => {
      setTrack(state.current);
    });
  }, [wanted]);

  const id = wanted && track?.hasCover ? track.id : null;
  useEffect(() => {
    if (id === null) {
      setShown(null);
      return;
    }
    let live = true;
    void loadCover(id, 0, "large").then((url) => {
      if (live) setShown(url);
    });
    return () => {
      live = false;
    };
  }, [id]);

  return id === null ? null : shown;
}

/** The background image: read at launch, replaced or removed from the page. */
function useBackground(): AppearanceState["background"] {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<string | null>(null);

  const showBytes = useCallback((bytes: ArrayBuffer | Uint8Array<ArrayBuffer> | number[]) => {
    if (shown.current) URL.revokeObjectURL(shown.current);
    const blob = toBlob(bytes);
    shown.current = blob ? URL.createObjectURL(blob) : null;
    setUrl(shown.current);
  }, []);

  useEffect(() => {
    invoke<ArrayBuffer | number[]>("background_get").then(showBytes, () => {
      // No data folder: no background, as the page already says.
    });
  }, [showBytes]);

  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof ImageError ? e.message : errorText(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const choose = useCallback(
    (file: File) =>
      run(async () => {
        const jpeg = await imageToBackground(file);
        await invoke("background_set", jpeg);
        showBytes(jpeg);
      }),
    [run, showBytes],
  );

  const clear = useCallback(
    () =>
      run(async () => {
        await invoke("background_clear");
        showBytes([]);
      }),
    [run, showBytes],
  );

  return useMemo(() => ({ url, busy, error, choose, clear }), [url, busy, error, choose, clear]);
}
