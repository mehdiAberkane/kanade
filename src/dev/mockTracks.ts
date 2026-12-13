// Fake tracks for the browser preview and the tests: realistic and always
// the same for a library, with what the sort has to handle (accents,
// articles, numbers, empty tags), a few files gone or unreadable, and now
// and then what the health page reports (KAN-28): a missing genre, an
// ID3v1 number, a name written another way, a year or a track number off.
import type { TrackRow } from "../lib/tracks";

const PREFIXES = ["", "", "Les ", "The ", "La ", "L'", "Le ", "A "];
const NOUNS = [
  "Échos",
  "Orages",
  "Phares",
  "Satellites",
  "Comètes",
  "Hirondelles",
  "Cassettes",
  "Rivières",
  "Ombres",
  "Vagues",
  "Étoiles",
  "Marées",
];
const ADJECTIVES = [
  "Électriques",
  "Lointaines",
  "Velours",
  "du Nord",
  "Sauvages",
  "Pâles",
  "Rouges",
  "d'Hiver",
  "Nocturnes",
  "Fragiles",
];
const WORDS = [
  "été",
  "amour",
  "nuit",
  "café",
  "rêve",
  "océan",
  "lumière",
  "élan",
  "ciel",
  "danse",
  "fleur",
  "hôtel",
  "train",
  "vent",
  "Noël",
  "zéro",
  "ville",
  "jour",
  "soleil",
  "mer",
];
const GENRES = [
  "Rock",
  "Pop",
  "Jazz",
  "Électro",
  "Chanson française",
  "Classique",
  "Hip-hop",
  "Folk",
];

const COMPOSERS = [
  "Johann Sebastian Bach",
  "Claude Debussy",
  "Érik Satie",
  "Maurice Ravel",
  "Frédéric Chopin",
  "Lili Boulanger",
];

/**
 * What KAN-26 reads of the sound and the composer. Drawn from the track's
 * id, not from the generator: the other fake values stay as they were.
 */
function soundOf(id: number, format: string, artist: string, genre: string, tagged: boolean) {
  const composer = !tagged
    ? null
    : genre === "Classique"
      ? COMPOSERS[id % COMPOSERS.length]
      : id % 4 === 0
        ? artist
        : null;
  // Now and then a hi-res FLAC; an MP4 is ALAC one time in three.
  const hiRes = format === "FLAC" && id % 5 === 0;
  const alac = format === "MP4" && id % 3 === 0;
  return {
    composer,
    sampleRate: hiRes ? (id % 2 ? 96_000 : 48_000) : 44_100,
    bitDepth: format === "FLAC" ? (hiRes ? 24 : 16) : alac ? 16 : null,
    codec: format === "MP4" ? (alac ? "ALAC" : "AAC") : null,
    lossless: format === "FLAC" || alac,
  };
}

/** A small generator that gives the same numbers for the same seed. */
/**
 * Where a track's lyrics are (KAN-37), from its id: about one track in
 * seven has a `.lrc`, one in eleven lyrics in its tags, some both. The
 * fake `track_lyrics` reads the row's field.
 */
function lyricsOf(id: number): number {
  return (id % 7 === 0 ? 2 : 0) + (id % 11 === 0 ? 1 : 0);
}

function random(seed: number) {
  let state = (seed % 2147483646) + 1;
  return (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const pad = (n: number) => String(n).padStart(2, "0");

/** `count` tracks of the library `libraryId`, whose folder is `root`. */
export function mockTracks(
  libraryId: number,
  root: string,
  count: number,
  now: number,
): TrackRow[] {
  const pick = random(libraryId * 7919);
  const rows: TrackRow[] = [];
  const someone = () =>
    `${PREFIXES[pick(PREFIXES.length)]}${NOUNS[pick(NOUNS.length)]} ${ADJECTIVES[pick(ADJECTIVES.length)]}`;
  while (rows.length < count) {
    const artist = someone();
    const volume = pick(5) === 0 ? ` Vol. ${1 + pick(12)}` : "";
    const album = `${capital(WORDS[pick(WORDS.length)])} ${WORDS[pick(WORDS.length)]}${volume}`;
    const year = 1965 + pick(62);
    const genre = GENRES[pick(GENRES.length)];
    const numbered = pick(6) === 0;
    const length = Math.min(8 + pick(9), count - rows.length);
    const drawn = libraryId === 2 ? (pick(2) ? "MP4" : "MP3") : pick(3) ? "FLAC" : "MP3";
    // Now and then an album the built-in player passes over (KAN-102), or
    // one it reads by libopus (KAN-101). By its rank, not from the generator.
    const rank = rows.length;
    const rare =
      rank % 17 === 7 ? "Musepack" : rank % 23 === 11 ? "WMA" : rank % 11 === 5 ? "Opus" : null;
    const format = drawn === "MP3" && rare ? rare : drawn;
    const extension =
      format === "MP4" ? "m4a" : format === "Musepack" ? "mpc" : format.toLowerCase();
    const bitrate = format === "FLAC" ? 800 + pick(300) : 192 + pick(129);
    // Most albums have a cover in their tags; some only a cover.jpg, some none.
    const covered = pick(6) !== 0;
    // Now and then a compilation, whose tracks are each someone else's.
    const compilation = pick(15) === 0;
    const albumArtist = compilation ? "Various Artists" : artist;
    const folder = compilation ? "Compilations" : artist;
    // KAN-35: three albums in five already have their ReplayGain. Drawn from
    // the album's first id, not from the generator.
    const first = libraryId * 1_000_000 + rows.length + 1;
    const albumGain = first % 5 < 3 ? -(400 + ((first * 53) % 700)) : null;
    for (let number = 1; number <= length; number++) {
      const id = libraryId * 1_000_000 + rows.length + 1;
      const title = numbered
        ? `Piste ${number}`
        : `${capital(WORDS[pick(WORDS.length)])} ${WORDS[pick(WORDS.length)]}`;
      const durationMs = (120 + pick(330)) * 1000 + pick(1000);
      const path = `${root}\\${folder}\\${year} - ${album}\\${pad(number)} - ${title}.${extension}`;
      // A guest on a track now and then: « A feat. B ».
      const guest = pick(14) === 0 ? ` feat. ${someone()}` : "";
      const performer = (compilation ? someone() : artist) + guest;
      // Now and then: no tags, a file gone, a damaged one.
      const untagged = id % 211 === 0;
      const status = id % 997 === 0 ? 2 : id % 1499 === 0 ? 1 : 0;
      // And what a real collection has (health, KAN-28).
      const sloppy = {
        artist:
          id % 97 === 0 ? performer.toUpperCase() : id % 619 === 0 ? `${performer} ` : performer,
        album: id % 331 === 0 ? album.toLowerCase() : album,
        number: id % 509 === 0 && number > 1 ? number - 1 : number,
        year: id % 263 === 0 ? year + 1 : year,
        genre:
          id % 53 === 0
            ? null
            : id % 401 === 0
              ? "(17)"
              : genre === "Hip-hop" && id % 7 === 0
                ? "Hip Hop"
                : genre,
        bitrate: format === "MP3" && id % 173 === 0 ? 96 : bitrate,
      };
      const sound = soundOf(id, format, performer, genre, !untagged);
      const analysed = albumGain !== null && !untagged && status === 0;
      const listened = id % 3 === 0 && status !== 1;
      rows.push([
        id,
        libraryId,
        status,
        status === 0 ? null : now - (1 + pick(20)) * 86_400_000,
        path,
        untagged || status === 1 ? `${pad(number)} - ${title}` : title,
        untagged ? null : sloppy.artist,
        untagged ? null : albumArtist,
        untagged ? null : sloppy.album,
        untagged ? null : sloppy.number,
        untagged ? null : 1,
        untagged ? null : sloppy.year,
        untagged ? null : sloppy.genre,
        format,
        status === 1 ? null : durationMs,
        status === 1 ? null : sloppy.bitrate,
        Math.round((durationMs / 1000) * bitrate * 125),
        pick(10) === 0 ? null : now - pick(365) * 86_400_000,
        now - (30 + pick(3000)) * 86_400_000,
        covered && !untagged && status === 0,
        untagged || status === 1,
        // Now and then a favourite, a rating (KAN-32).
        id % 37 === 0,
        id % 9 === 0 ? 1 + (id % 5) : 0,
        sound.composer,
        sound.sampleRate,
        sound.bitDepth,
        sound.codec,
        sound.lossless,
        analysed ? -(300 + ((id * 37) % 900)) : null,
        analysed ? albumGain : null,
        // KAN-37: lyrics now and then, in a `.lrc`, in the tags, or both.
        untagged || status === 1 ? 0 : lyricsOf(id),
        // KAN-48: one track in three played, from the id (not drawn).
        listened ? 1 + ((id * 7) % 40) : 0,
        listened ? now - (id % 400) * 86_400_000 - ((id * 37) % 86_400) * 1000 : null,
        id % 11 === 0 ? 1 + (id % 4) : 0,
      ]);
    }
  }
  // A few duplicates (KAN-9), each made from the track before it without
  // drawing, so the other values stay: a file copied, an MP3 made from a
  // FLAC, a copy retagged.
  for (let i = 1; i < rows.length; i++) {
    if (i % 2003 === 2002) rows[i] = copyOf(rows[i - 1], rows[i][0], " (1)", "");
    else if (i % 4001 === 4000) rows[i] = copyOf(rows[i - 1], rows[i][0], " (copie)", " (copie)");
    else if (i % 3001 === 3000) rows[i] = mp3Of(rows[i - 1], rows[i][0]);
  }
  return rows;
}

/** A copy of `row` as track `id`, its file name marked with `suffix`, its title with `retag`. */
function copyOf(row: TrackRow, id: number, suffix: string, retag: string): TrackRow {
  const copy: TrackRow = [...row];
  copy[0] = id;
  copy[4] = row[4].replace(/(\.\w+)$/, `${suffix}$1`);
  copy[5] = `${row[5]}${retag}`;
  // A retagged copy is a few bytes longer.
  if (retag) copy[16] = row[16] + 2048;
  copy[21] = false;
  copy[22] = 0;
  return copy;
}

/** `row` made into an MP3 of 320 kb/s, in a « MP3 » folder beside it. */
function mp3Of(row: TrackRow, id: number): TrackRow {
  const copy = copyOf(row, id, "", "");
  // A track without duration (unreadable) gets one: 0 s, then 0.7 s.
  const duration = Number(row[14]) + 700;
  copy[4] = row[4].replace(/\\([^\\]+)\.\w+$/, "\\MP3\\$1.mp3");
  copy[13] = "MP3";
  copy[14] = duration;
  copy[15] = 320;
  copy[16] = Math.round((duration / 1000) * 320 * 125);
  copy[24] = 44_100;
  copy[25] = null;
  copy[26] = null;
  copy[27] = false;
  return copy;
}
