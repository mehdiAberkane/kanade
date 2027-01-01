// The list shown, as a table for a spreadsheet (KAN-94): its columns, in
// its order, with the filter and the sort in force. What a computer counts
// is given as a number, its unit in the header.
//
// Titles, artists and paths come from anyone's files: a cell a spreadsheet
// would run as a formula starts with an apostrophe.
import { columnById, type Context, type Track, type TrackView } from "./tracks";

/** A header, and what each track has under it. */
type Field = [label: string, cell: (track: Track, context: Context) => string | number | null];

/** 0:03:07: « 3:07 » would be read as three hours. */
function duration(ms: number | null): string {
  if (ms === null) return "";
  const seconds = Math.round(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${String(Math.floor(seconds / 3600))}:${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
}

const decibels = (gain: number | null) => (gain === null ? null : gain / 100);

/** The columns the list shows as drawings, or as text with a unit. */
const FIELDS: Partial<Record<string, Field[]>> = {
  favorite: [["Favori", (t) => (t.favorite ? "oui" : "")]],
  rating: [["Note", (t) => t.rating || null]],
  duration: [["Durée", (t) => duration(t.durationMs)]],
  bitrate: [["Débit (kb/s)", (t) => t.bitrateKbps]],
  replayGain: [
    ["ReplayGain (dB)", (t) => decibels(t.trackGain)],
    ["ReplayGain de l'album (dB)", (t) => decibels(t.albumGain)],
  ],
  size: [["Taille (octets)", (t) => t.size]],
};

function fieldsOf(id: string): Field[] {
  const column = columnById(id);
  return column ? (FIELDS[id] ?? [[column.label, column.text]]) : [];
}

/** What starts a formula in Excel, LibreOffice or Google Sheets, full-width too. */
const FORMULA = /^[=+\-@\t\r＝＋－＠]/;

function cell(value: string | number | null): string {
  if (value === null) return "";
  // Made here, not read in a file: with the comma French spreadsheets read.
  if (typeof value === "number") return String(value).replace(".", ",");
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /[;,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * `tracks`, in their order, with the columns `view` shows: separated by
 * semicolons, as Excel reads them in French, and starting with the mark
 * that tells it the text is in UTF-8. The artist under the titles of the
 * rows with covers (KAN-202) has a column of its own there.
 */
export function csvOf(tracks: Track[], view: TrackView, context: Context): string {
  const shown = view.columns.filter((c) => c.visible).map((c) => c.id);
  const under = view.covers === true && !shown.includes("artist");
  const fields = shown
    .flatMap((id) => (under && id === "title" ? [id, "artist"] : [id]))
    .flatMap(fieldsOf);
  const lines = [
    fields.map(([label]) => cell(label)),
    ...tracks.map((t) => fields.map(([, value]) => cell(value(t, context)))),
  ];
  return `\uFEFF${lines.map((cells) => cells.join(";")).join("\r\n")}\r\n`;
}
