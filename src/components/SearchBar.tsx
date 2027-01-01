import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useMarksMemo } from "../lib/useTracks";
import { createPortal, flushSync } from "react-dom";
import { goToList, SEARCH_KEY, useNavigation } from "../lib/navigation";
import {
  chips,
  facets,
  filterCount,
  genreLabels,
  NO_FILTERS,
  SEARCH_HINT,
  type Filters,
} from "../lib/search";
import { ruleDraft } from "../lib/ruleDraft";
import type { Track } from "../lib/tracks";
import { FilterPanel } from "./FilterPanel";
import { Icon } from "./Icon";
import { comboText, withCtrl, type Combo } from "../lib/combos";
import { useKeys } from "../lib/useKeys";

/** The search waits for this pause in the typing. */
const SEARCH_AFTER_MS = 150;

/** Why the filters are no playlist by rule. */
const NO_FILTER_YET = "Choisis d'abord un filtre.";
const NO_RULE = "Une règle ne sait dire aucun de ces filtres.";

interface Props {
  /** The tracks searched, before the search and the filters. */
  tracks: Track[];
  /** The search in effect. */
  query: string;
  onQuery: (query: string) => void;
  filters: Filters;
  onFilters: (filters: Filters) => void;
  /** For « ajoutés récemment ». */
  now: number;
  /**
   * The médiathèque's top bar (KAN-66): the field and its filters go there,
   * the active filters stay on the page.
   */
  slot?: HTMLElement | null;
  /**
   * The library searched, null for all: the filters can then become a playlist
   * by rule (KAN-188). Left out where no rule says what is shown (the favourites).
   */
  library?: number | null;
  /** What the field searches, said to a screen reader. */
  label?: string;
  /** What the empty field says. */
  hint?: string;
  /** How much was found, in the field: « 12 morceaux »; null when nothing is searched. */
  said: string | null;
}

/**
 * The search field and the filters, above the three tabs: what they leave
 * is what the tracks, albums and artists show. Ctrl+F comes to the field,
 * Escape empties it, Enter or ↓ goes to the list. Typing moves nothing of the
 * page: what is said of the search is in the field (KAN-173).
 */
export function SearchBar({
  tracks,
  query,
  onQuery,
  filters,
  onFilters,
  now,
  slot,
  library,
  label = "Rechercher dans la musique",
  hint = SEARCH_HINT,
  said,
}: Props) {
  const [typed, setTyped] = useState(query);
  /** The last search sent: any other comes from outside (« Tout effacer »). */
  const sent = useRef(query);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const panel = useId();
  const count = filterCount(filters);
  // The one that answers in a field too, if there is one (Ctrl+F).
  const { search } = useKeys().map;
  const key = search.find(withCtrl) ?? (search as (Combo | undefined)[])[0];
  const labels = useMemo(() => genreLabels(tracks), [tracks]);
  const tags = chips(filters, labels);
  // The favourites, listens and ratings are counted too (KAN-86).
  const offered = useMarksMemo(
    () => (open ? facets(tracks, query, filters, now) : null),
    [open, tracks, query, filters, now],
    open,
  );

  function send(value: string) {
    sent.current = value;
    onQuery(value);
  }

  // A search emptied from outside empties the field.
  useEffect(() => {
    if (query !== sent.current) {
      sent.current = query;
      setTyped(query);
    }
  }, [query]);

  // The search follows the typing after a short pause.
  useEffect(() => {
    if (typed === sent.current) return;
    const timer = window.setTimeout(() => {
      send(typed);
    }, SEARCH_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
    };
    // send() only reads the ref and onQuery.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [typed, onQuery]);

  // « Rechercher » of the top bar (KAN-66), from this page or another.
  const { searchAsked, takeSearch, go } = useNavigation();
  useEffect(() => {
    if (takeSearch()) field.current?.focus();
    // takeSearch() answers each ask once: only a new one matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [searchAsked]);

  // Ctrl+F and J, anywhere on the page, come to the field (PlayerKeys).
  useEffect(() => {
    const onSearch = (event: Event) => {
      event.preventDefault();
      field.current?.focus();
      field.current?.select();
    };
    window.addEventListener(SEARCH_KEY, onSearch);
    return () => {
      window.removeEventListener(SEARCH_KEY, onSearch);
    };
  }, []);

  // The panel closes on Escape and on a click elsewhere.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Not a step back of the page too.
      event.preventDefault();
      setOpen(false);
    };
    const outside = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    // Captured: before the page's own Escape (an artist's « back »), which
    // then sees it handled.
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

  function clearAll() {
    setTyped("");
    send("");
    onFilters(NO_FILTERS);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" || (event.key === "ArrowDown" && !event.altKey)) {
      event.preventDefault();
      // The list of what is typed, without waiting for the pause.
      if (typed !== sent.current) {
        flushSync(() => {
          send(typed);
        });
      }
      goToList();
      return;
    }
    // An Escape the panel took is not for the field.
    if (event.key !== "Escape" || !typed || event.defaultPrevented) return;
    // Emptied at once, and not a step back of the page.
    event.preventDefault();
    setTyped("");
    send("");
  }

  const row = (
    <div className="search-row">
      <div className="search-box">
        <input
          ref={field}
          type="search"
          className="search-field"
          aria-label={label}
          placeholder={hint}
          value={typed}
          maxLength={500}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        {/* After the field, which is glass over an image: drawn first, they
            would be under it (KAN-122). */}
        {slot && <Icon name="search" />}
        <span className="search-end">
          <span role="status">{said}</span>
          {key && <kbd title={`${comboText(key)} : revenir à la recherche`}>{comboText(key)}</kbd>}
        </span>
      </div>
      <button
        type="button"
        className={count > 0 ? "btn btn-on" : "btn"}
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => {
          setOpen(!open);
        }}
      >
        Filtres{count > 0 ? ` (${count})` : ""}
      </button>
    </div>
  );
  const draft = offered && ruleDraft({ library: library ?? null, query, filters }, labels);
  const panelShown = offered && (
    <div id={panel} className="filter-panel" role="group" aria-label="Filtres">
      <FilterPanel facets={offered} filters={filters} onFilters={onFilters} />
      <div className="filter-panel-foot">
        <button
          type="button"
          className="btn btn-quiet"
          disabled={count === 0}
          onClick={() => {
            onFilters(NO_FILTERS);
          }}
        >
          Réinitialiser
        </button>
        {library !== undefined && (
          <button
            type="button"
            className="btn"
            disabled={!draft}
            title={draft ? undefined : count === 0 ? NO_FILTER_YET : NO_RULE}
            onClick={() => {
              if (draft) go({ page: "playlists", doing: draft });
            }}
          >
            Enregistrer comme liste par règle…
          </button>
        )}
      </div>
    </div>
  );
  // Words alone are emptied in the field, by its cross or Escape.
  const active = tags.length > 0 && (
    <div className="filter-chips">
      <ul aria-label="Filtres actifs">
        {tags.map((tag) => (
          <li key={tag.key}>
            <button
              type="button"
              className="chip"
              aria-label={`Retirer le filtre ${tag.label}`}
              onClick={() => {
                onFilters(tag.without);
              }}
            >
              {tag.label}
              <Icon name="close" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-small btn-quiet" onClick={clearAll}>
        Tout effacer
      </button>
    </div>
  );

  if (slot) {
    return (
      <>
        {createPortal(
          <div className="search-bar search-bar-top" ref={box}>
            {row}
            {panelShown}
          </div>,
          slot,
        )}
        {active}
      </>
    );
  }
  return (
    <div className="search-bar" ref={box}>
      {row}
      {panelShown}
      {active}
    </div>
  );
}
