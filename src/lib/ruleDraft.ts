// What is searched and filtered in the music, as a playlist by rule to make
// (KAN-188). A rule says less than the filters do (docs/listes.md): what it
// cannot say is named, never dropped in silence.
import type { Rule } from "./rules";
import { chips, durationRange, isActive, NO_FILTERS, type Filters } from "./search";

/** A rule to start the editor from. */
export interface RuleDraft {
  rule: Rule;
  /** What was chosen and no rule says, in the words of the filters' tags. */
  left: string[];
}

/** The years of decades that follow each other; null for others, or for « Sans année ». */
function yearsOf(decades: number[]): { yearFrom: number; yearTo: number } | null {
  const first = Math.min(...decades);
  const last = Math.max(...decades);
  if (first === 0 || (last - first) / 10 !== decades.length - 1) return null;
  return { yearFrom: first, yearTo: last + 9 };
}

/** The search and the filters as a rule; null when it would say none of them. */
export function ruleDraft(
  shown: { library: number | null; query: string; filters: Filters },
  genreLabels: Map<string, string>,
): RuleDraft | null {
  const { filters } = shown;
  const said: Partial<Rule> = {};
  /** The filters no rule says. */
  const left: Filters = {
    ...NO_FILTERS,
    minBitrate: filters.minBitrate,
    noCover: filters.noCover,
    incomplete: filters.incomplete,
    noGain: filters.noGain,
    favorite: filters.favorite,
  };
  // One genre only, and « Sans genre » is none.
  const genre = filters.genres.length === 1 ? genreLabels.get(filters.genres[0]) : undefined;
  if (genre) said.genre = genre;
  else left.genres = filters.genres;
  if (isActive(filters, "decades")) {
    const years = yearsOf(filters.decades);
    if (years) Object.assign(said, years);
    else left.decades = filters.decades;
  }
  if (isActive(filters, "formats")) said.formats = filters.formats;
  // Both of them are all the tracks.
  if (filters.quality.length === 1) said.lossless = filters.quality[0] === "lossless";
  if (isActive(filters, "durations")) {
    const range = durationRange(filters.durations);
    if (range) Object.assign(said, range);
    else left.durations = filters.durations;
  }
  if (filters.recent !== null) said.addedDays = filters.recent;
  if (filters.neverPlayed) said.maxPlays = 0;
  if (filters.minRating !== null) said.minRating = filters.minRating;
  if (Object.keys(said).length === 0) return null;
  const query = shown.query.trim();
  return {
    rule: {
      ...said,
      ...(shown.library === null ? {} : { library: shown.library }),
      order: "library",
    },
    left: [
      ...chips(left, genreLabels).map((chip) => chip.label),
      ...(query ? [`la recherche « ${query} »`] : []),
    ],
  };
}
