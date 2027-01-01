// The cards of the « En cours » column (KAN-220): what comes next, the album
// of the track playing, other albums of its artist. Each folds, by the user
// or by itself where the column has no room for it.
import { useState } from "react";
import { albumWith, type Album } from "./albums";
import { groupArtists, trackArtistKey } from "./artists";

const CARDS = ["next", "album", "artist"] as const;
/** In their order, which is also the one they keep their room in: « Ensuite » folds last. */
export type NowCard = (typeof CARDS)[number];

const isCard = (card: unknown): card is NowCard => (CARDS as readonly unknown[]).includes(card);

/** What the user folded, and the card last unfolded: it has its room first. */
export interface CardFolds {
  closed: NowCard[];
  first: NowCard | null;
}

// In rem, as library.css draws them: a row of « Ensuite », a row of the album,
// the covers of the artist, and what is under each of these in its card.
const NEXT_ROW = 2.75;
const ALBUM_ROW = 1.75;
const TILES = 8.25;
const FOOT = 0.5;
/** The album's rows shown at least: its card scrolls. */
const ALBUM_LEAST = 3;
/** The cover's width left to it; then the ones « Ensuite » may take it down to,
    for all it holds and for one track. */
const COVER = 13;
const COVER_LESS = 8;
const COVER_LEAST = 6;

/** What the column shows, and how wide its cover is. */
export interface Laid {
  /** In rem; null while the column's height is not known. */
  cover: number | null;
  open: NowCard[];
  /** The tracks of « Ensuite » that have room. */
  next: number;
}

/**
 * Shares the column out, in rem. `space`: its height left for the cover and
 * for what the cards hold, their titles shown; null when not known. `full`:
 * the width the cover has at most. `held`: the rows of each card, and the
 * covers of the artist's; 0 for a card that is not there.
 *
 * A card without room folds, « Ensuite » last; the one the user unfolded
 * last is served first, and opens whatever is left: the column scrolls.
 */
export function layOut(
  space: number | null,
  full: number,
  held: Record<NowCard, number>,
  { closed, first }: CardFolds,
): Laid {
  const wanted = CARDS.filter((card) => held[card] > 0 && !closed.includes(card));
  if (space === null) return { cover: null, open: wanted, next: held.next };
  const most = {
    next: held.next * NEXT_ROW + FOOT,
    album: Math.min(held.album, ALBUM_LEAST) * ALBUM_ROW + FOOT,
    artist: TILES + FOOT,
  };
  const least = { ...most, next: NEXT_ROW + FOOT };
  const open = new Set<NowCard>();
  let next = 0;
  let used = 0;
  let left = space - COVER;
  if (wanted.includes("next")) {
    const whole = Math.min(most.next, space - COVER_LESS);
    left = Math.max(left, whole, Math.min(least.next, space - COVER_LEAST));
  }
  for (const card of [...wanted].sort((a, b) => Number(b === first) - Number(a === first))) {
    if (least[card] > left && card !== first) continue;
    open.add(card);
    let taken = most[card];
    if (card === "next") {
      // Whole rows; a hair's breadth short of one is the rounding of pixels.
      const rows = Math.floor((left - FOOT) / NEXT_ROW + 0.02);
      next = Math.max(1, Math.min(held.next, rows));
      taken = next * NEXT_ROW + FOOT;
    }
    used += taken;
    left -= taken;
  }
  return {
    cover: Math.min(full, Math.max(COVER_LEAST, space - used)),
    open: wanted.filter((card) => open.has(card)),
    next,
  };
}

const FOLDS = "kanade.nowCards";

function kept(): CardFolds {
  try {
    const read = JSON.parse(localStorage.getItem(FOLDS) ?? "null") as Partial<CardFolds> | null;
    const { closed, first } = read ?? {};
    return {
      closed: Array.isArray(closed) ? closed.filter(isCard) : [],
      first: isCard(first) ? first : null,
    };
  } catch {
    return { closed: [], first: null };
  }
}

/** What is folded, and what folds or unfolds a card: kept from one launch to the next. */
export function useCardFolds(): [CardFolds, (card: NowCard, open: boolean) => void] {
  const [folds, setFolds] = useState(kept);
  const turn = (card: NowCard, open: boolean) => {
    const others = folds.closed.filter((other) => other !== card);
    const next: CardFolds = open
      ? { closed: others, first: card }
      : { closed: [...others, card], first: folds.first === card ? null : folds.first };
    setFolds(next);
    try {
      localStorage.setItem(FOLDS, JSON.stringify(next));
    } catch {
      // Not kept: as at first at the next launch.
    }
  };
  return [folds, turn];
}

/** The albums shown of the same artist. */
const OTHERS = 3;

/**
 * What the track `id` is from: its album, when it has other tracks; and the
 * albums of its artist, the ones after it first, as their page lists them.
 */
export function aboutTrack(
  albums: Album[],
  id: number,
  featuring: boolean,
): { album: Album | null; others: Album[] } {
  const on = albumWith(albums, id);
  if (!on) return { album: null, others: [] };
  const key = trackArtistKey(on.album, on.track, featuring);
  const artist = groupArtists(albums, featuring).find((a) => a.key === key);
  const all = artist && !artist.various && !artist.unknown ? artist.albums : [];
  const here = all.indexOf(on.album);
  return {
    album: on.album.noAlbum || on.album.tracks.length < 2 ? null : on.album,
    others: [...all.slice(here + 1), ...all.slice(0, Math.max(here, 0))]
      .filter((album) => !album.noAlbum)
      .slice(0, OTHERS),
  };
}
