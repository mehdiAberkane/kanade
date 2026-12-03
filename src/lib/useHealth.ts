// The library's health (KAN-28) as the page shows it: the checks run on the
// tracks as the list has them, the albums without a cover asked of the Rust
// side (only the disk knows their folder), what the index keeps beyond the
// rows (KAN-47), and the reports ignored, kept in the database.
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { groupAlbums, type Album } from "./albums";
import {
  checkHealth,
  coverCandidates,
  coverIssues,
  ignoredKey,
  type CheckId,
  type Health,
  type Issue,
} from "./health";
import { DETAIL_CHECKS, detailChecks, NO_DETAILS, type HealthDetails } from "./healthDetails";
import { errorText } from "./libraries";
import { useTracks } from "./useTracks";

/** Measured on 50,000 tracks: albums in about 95 ms, then checks in 100 ms. */
export function useHealth() {
  const { tracks, error, refresh } = useTracks();
  const [checked, setChecked] = useState<{ albums: Album[]; health: Health } | null>(null);
  useEffect(() => {
    if (!tracks) return;
    // A moment later: the page shows first, then the tracks are checked.
    const timer = window.setTimeout(() => {
      const albums = groupAlbums(tracks);
      setChecked({ albums, health: checkHealth(tracks, albums) });
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [tracks]);
  const albums = checked?.albums ?? null;

  /** The albums' tracks whose folder has no cover image; null until known. */
  const [withoutImage, setWithoutImage] = useState<Set<number> | null>(null);
  useEffect(() => {
    if (!albums) return;
    setWithoutImage(null);
    const ids = coverCandidates(albums);
    invoke<number[]>("tracks_without_folder_cover", { ids }).then(
      (answer) => {
        setWithoutImage(new Set(answer));
      },
      () => {
        // Not known: no album is said to lack a cover.
        setWithoutImage(new Set());
      },
    );
  }, [albums]);

  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [failure, setFailure] = useState<string | null>(null);

  /** What the index keeps beyond the rows (KAN-47); null until known. */
  const [details, setDetails] = useState<HealthDetails | null>(null);
  useEffect(() => {
    if (!tracks) return;
    setDetails(null);
    invoke<HealthDetails>("health_details").then(setDetails, (e: unknown) => {
      // Not known: those checks say nothing, and the page says why.
      setDetails(NO_DETAILS);
      setFailure(errorText(e));
    });
  }, [tracks]);

  const health: Health | null = useMemo(() => {
    if (!checked) return null;
    const all = new Map(checked.health);
    if (withoutImage) {
      const covers = coverIssues(checked.albums, withoutImage);
      if (covers.length > 0) all.set("no-cover", covers);
    }
    if (details && tracks) {
      for (const [check, issues] of detailChecks(tracks, checked.albums, details)) {
        all.set(check, issues);
      }
    }
    return all;
  }, [checked, withoutImage, details, tracks]);

  /** The checks still waiting for the Rust side's answer. */
  const pending = useMemo(() => {
    const waiting = new Set<CheckId>();
    if (albums !== null && withoutImage === null) waiting.add("no-cover");
    if (details === null) for (const check of DETAIL_CHECKS) waiting.add(check);
    return waiting;
  }, [albums, withoutImage, details]);
  useEffect(() => {
    invoke<string[]>("health_ignored_get").then(
      (kept) => {
        setIgnored(new Set(kept));
      },
      (e: unknown) => {
        setFailure(errorText(e));
      },
    );
  }, []);

  /** Ignores the issue, or shows it again; kept in the database. */
  const toggleIgnored = useCallback(
    async (issue: Issue) => {
      const key = ignoredKey(issue);
      const next = new Set(ignored);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setIgnored(next);
      setFailure(null);
      try {
        await invoke("health_ignored_set", { ignored: [...next] });
      } catch (e) {
        setIgnored(ignored);
        setFailure(errorText(e));
      }
    },
    [ignored],
  );

  return {
    tracks,
    health,
    pending,
    /** The template the misnamed files are checked against; null before a tidying. */
    template: details?.template ?? null,
    ignored,
    toggleIgnored,
    /** Reads the tracks again, once the tag editor wrote some (KAN-54). */
    refresh,
    error: error ?? failure,
  };
}
