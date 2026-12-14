import { describe, expect, it } from "vitest";
import {
  currentLine,
  encodingText,
  firstSource,
  issueText,
  parseLrc,
  textOf,
  type TrackLyrics,
} from "./lyrics";

const times = (text: string) => parseLrc(text)?.lines.map((l) => [l.timeMs, l.text]);

describe("the LRC format (rules shared with Ongaku)", () => {
  it("reads synced lyrics, each line at its time", () => {
    const lyrics = parseLrc(
      "[ti:So What]\n[ar:Miles Davis]\n[00:12.00]So what\n[00:15.5]So what, so what\n[1:02.456]Again\n",
    );
    expect(lyrics?.synced).toBe(true);
    expect(lyrics?.lines).toEqual([
      { timeMs: 12_000, text: "So what" },
      { timeMs: 15_500, text: "So what, so what" },
      { timeMs: 62_456, text: "Again" },
    ]);
    // `[mm:ss:cc]` too; no fraction at all; minutes past an hour.
    expect(times("[00:01:50]A\n[00:02]B\n[100:00.00]C")).toEqual([
      [1_500, "A"],
      [2_000, "B"],
      [6_000_000, "C"],
    ]);
  });

  it("gives a line of several times each of them, and puts lines in order", () => {
    expect(times("[00:30.00]Second\n[00:10.00][00:50.00]Chorus\n[00:10.00]Same time")).toEqual([
      [10_000, "Chorus"],
      [10_000, "Same time"],
      [30_000, "Second"],
      [50_000, "Chorus"],
    ]);
  });

  it("moves the lines by the offset, never before the start", () => {
    // Positive: the lyrics come earlier.
    expect(times("[offset:+500]\n[00:00.20]First\n[00:10.00]Then")).toEqual([
      [0, "First"],
      [9_500, "Then"],
    ]);
    expect(times("[00:10.00]Then\n[OFFSET: -250]")).toEqual([[10_250, "Then"]]);
  });

  it("leaves out what is not a timed line once one is", () => {
    expect(
      times("Some text\n[xx:12.00]Bad time\n[00:aa]Bad too\n[by:someone]\n\n[00:05.00]Good"),
    ).toEqual([[5_000, "Good"]]);
  });

  it("keeps an empty timed line: a pause in the song", () => {
    expect(times("[00:05.00]Sung\n[00:09.00]\n[00:12.00]Again")).toEqual([
      [5_000, "Sung"],
      [9_000, ""],
      [12_000, "Again"],
    ]);
  });

  it("does not show the times of the words (enhanced LRC)", () => {
    expect(times("[00:05.00]<00:05.00>So <00:05.40>what<00:06.00>")).toEqual([[5_000, "So what"]]);
  });

  it("reads plain lyrics, a blank line kept between verses", () => {
    const lyrics = parseLrc(
      String.fromCharCode(0xfeff) +
        "\r\n\r\nFirst verse\r\nSecond line\r\n\r\n\r\n[Chorus]\rLast\n\n\n",
    );
    expect(lyrics?.synced).toBe(false);
    expect(lyrics?.lines.map((l) => l.text)).toEqual([
      "First verse",
      "Second line",
      "",
      "[Chorus]",
      "Last",
    ]);
    expect(lyrics?.lines.every((l) => l.timeMs === null)).toBe(true);
  });

  it("finds nothing in blanks or tags alone", () => {
    expect(parseLrc("")).toBeNull();
    expect(parseLrc(" \n\t\n")).toBeNull();
    expect(parseLrc("[ti:So What]\n[ar:Miles Davis]")).toBeNull();
  });

  it("tells the line sung at a position", () => {
    const lyrics = parseLrc("[00:10.00]A\n[00:20.00]B\n[00:20.00]C\n[00:30.00]D");
    if (!lyrics) throw new Error("no lyrics");
    expect(
      [0, 9_999, 10_000, 19_999, 20_000, 29_000, 90_000].map((ms) => currentLine(lyrics, ms)),
    ).toEqual([-1, -1, 0, 0, 2, 2, 3]);
    const plain = parseLrc("A\nB");
    if (!plain) throw new Error("no lyrics");
    expect(currentLine(plain, 5_000)).toBe(-1);
  });

  it("keeps up with a long file", () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => {
      const s = i * 3;
      return `[${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.00]Line ${String(i)}`;
    });
    const lyrics = parseLrc(lines.join("\n"));
    if (!lyrics) throw new Error("no lyrics");
    const started = performance.now();
    for (let ms = 0; ms < 60_000_000; ms += 250_000) currentLine(lyrics, ms);
    expect(performance.now() - started).toBeLessThan(50);
    expect(currentLine(lyrics, 3_001)).toBe(1);
  });
});

describe("what the Rust side found", () => {
  const both: TrackLyrics = {
    lrc: { state: "text", text: "[00:01.00]A", encoding: "Shift_JIS" },
    tags: { state: "text", text: "A", encoding: null },
    lrcVersion: "0f",
  };

  it("reads the .lrc first, else the tags", () => {
    expect(firstSource(both)).toBe("lrc");
    expect(textOf(both, "tags")).toBe("A");
    expect(firstSource({ ...both, lrc: { state: "none" } })).toBe("tags");
    expect(
      firstSource({ lrc: { state: "onlineOnly" }, tags: { state: "none" }, lrcVersion: null }),
    ).toBeNull();
  });

  it("says why lyrics are not read", () => {
    const issues = [
      issueText({ state: "tooLarge", bytes: 5 * 1024 * 1024 }, "lrc"),
      issueText({ state: "tooLarge", bytes: 600 * 1024 }, "tags"),
      issueText({ state: "onlineOnly" }, "lrc"),
      issueText({ state: "onlineOnly" }, "tags"),
      issueText({ state: "unreadable", message: "verrouillé" }, "lrc"),
      issueText({ state: "unreadable", message: "abîmé" }, "tags"),
    ];
    expect(issues).toEqual([
      "Le fichier .lrc est trop gros (5 Mo) : il n'est pas lu.",
      "Les paroles des tags sont trop longues (600 Ko) : elles ne sont pas lues.",
      "Le fichier .lrc n'est qu'en ligne (OneDrive…) : il n'est pas lu, pour ne pas le télécharger.",
      "Le morceau n'est qu'en ligne (OneDrive…) : ses tags ne sont pas lus, pour ne pas le télécharger.",
      "Le fichier .lrc n'a pas pu être lu : verrouillé",
      "Les tags du morceau n'ont pas pu être lus : abîmé",
    ]);
    expect(issueText({ state: "none" }, "lrc")).toBeNull();
    expect(issueText(both.lrc, "lrc")).toBeNull();
  });

  it("names the old encoding a .lrc was read in", () => {
    expect(encodingText(both.lrc)).toBe("Lu en Shift-JIS (japonais).");
    expect(encodingText({ state: "text", text: "A", encoding: "ISO-8859-7" })).toBe(
      "Lu en ISO-8859-7.",
    );
    expect(encodingText(both.tags)).toBeNull();
    expect(encodingText({ state: "none" })).toBeNull();
  });
});
