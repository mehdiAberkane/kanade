// The tags that hold several values (KAN-59): a track's artists, its
// album's, its genres. The Rust side gives them joined by « ; », whether the
// file holds them one by one or in one text (library/names.rs): cut there,
// every name comes back. The rules, shared with Ongaku, are in
// docs/artistes-genres.md: « ; » only, never « , », « & » nor « / », then
// « feat. » in each name (featuring.ts).
import { splitFeaturing } from "./featuring";
import { searchable } from "./tracks";

/** These names, each once, case and accents aside: the first spelling met. */
function once(names: string[]): string[] {
  if (names.length < 2) return names;
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = searchable(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The names a tag holds, in its order, each once; none for an empty one.
 * A text made of « ; » alone names itself, so that it is still seen.
 */
export function namesOf(text: string | null): string[] {
  const whole = text?.trim() ?? "";
  if (whole === "") return [];
  if (!whole.includes(";")) return [whole];
  const names = whole
    .split(";")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  return names.length === 0 ? [whole] : once(names);
}

/** The first of them, which a track or an album is filed under; "" without any. */
export function firstName(text: string | null): string {
  const names = namesOf(text);
  return names.length === 0 ? "" : names[0];
}

/** The main artist of each name, its guest aside: « A feat. B; C » is A, C. */
export function mainNames(text: string): string[] {
  return once(namesOf(text).map((name) => splitFeaturing(name).main));
}

/** The names as one text, as the list shows them: « A;B; » is « A; B ». */
export function tidyNames(text: string): string {
  return namesOf(text).join("; ");
}

/**
 * The text with the names that `change` gives another value for replaced,
 * the others as they are; null when it changes none. A tag of one name is
 * given as it is, the spaces around it included.
 */
export function mapNames(text: string, change: (name: string) => string | null): string | null {
  if (!text.includes(";")) return change(text);
  const names = namesOf(text);
  const next = names.map((name) => change(name) ?? name);
  return next.some((name, i) => name !== names[i]) ? once(next).join("; ") : null;
}
