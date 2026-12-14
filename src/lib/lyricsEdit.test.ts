import { describe, expect, it, vi } from "vitest";
import type { TrackLyrics } from "./lyrics";
import {
  createDraftStore,
  editable,
  leftLines,
  lyricsRefusalText,
  newDraft,
  previewText,
  reportText,
  savable,
  savedText,
  savingText,
  theirText,
  typedSomething,
  withoutText,
  type LyricsDraft,
  type LyricsRefusal,
  type LyricsReport,
} from "./lyricsEdit";

const track = { id: 7, title: "So What", artist: "Miles Davis" };
const none: TrackLyrics = { lrc: { state: "none" }, tags: { state: "none" }, lrcVersion: null };
const both: TrackLyrics = {
  lrc: { state: "text", text: "[00:01.00]夜の街\r\n", encoding: "Shift_JIS" },
  tags: { state: "text", text: "A verse", encoding: null },
  lrcVersion: "0f",
};
const plain = (text: string) => text.replace(/\s/g, " ");

describe("the lyrics written in the panel (KAN-64)", () => {
  it("start from those shown, saved where they are, else in a .lrc", () => {
    expect(newDraft(track, none, null)).toMatchObject({ text: "", to: "lrc", refused: null });
    // The text area ends its lines one way: opening it is not typing.
    const draft = newDraft(track, both, "lrc");
    expect(draft).toMatchObject({ text: "[00:01.00]夜の街\n", to: "lrc" });
    expect(typedSomething(draft)).toBe(false);
    expect(typedSomething({ ...draft, text: "B" })).toBe(true);
    expect(newDraft(track, both, "tags")).toMatchObject({ text: "A verse", to: "tags" });
    // A `.lrc` not read is never written over.
    const online: TrackLyrics = { ...none, lrc: { state: "onlineOnly" } };
    expect(newDraft(track, online, null).to).toBe("tags");
  });

  it("are offered where they can be written, never on a track passing through", () => {
    expect(editable(track, none)).toBe(true);
    expect(editable({ ...track, id: -1 }, none)).toBe(false);
    const tooLarge = { state: "tooLarge" as const, bytes: 600_000 };
    expect(editable(track, { ...none, lrc: tooLarge })).toBe(true);
    expect(editable(track, { ...none, lrc: tooLarge, tags: { state: "onlineOnly" } })).toBe(false);
  });

  it("are saved only when that does something, and say what", () => {
    const at = (lyrics: TrackLyrics, changes: Partial<LyricsDraft>) => {
      const draft = { ...newDraft(track, lyrics, null), ...changes };
      return [savable(draft), savingText(draft)] as const;
    };
    expect(at(none, { text: " \n" })).toEqual([
      false,
      "Un fichier .lrc vide ne servirait à rien : écris des paroles.",
    ]);
    expect(at(none, { text: "A" })).toEqual([
      true,
      "Crée un fichier .lrc à côté du morceau, du même nom.",
    ]);
    expect(at(none, { text: "", to: "tags" })).toEqual([false, "Écris des paroles à enregistrer."]);
    expect(at(none, { text: "A", to: "tags" })).toEqual([
      true,
      "Ajoute les paroles dans les tags du fichier. Annulable.",
    ]);
    // Unchanged, yet the file gets its UTF-8.
    expect(at(both, { text: "[00:01.00]夜の街\n" })).toEqual([
      true,
      "Remplace le fichier .lrc. L'ancien n'est pas gardé. Il était en Shift-JIS (japonais) : il passe en UTF-8.",
    ]);
    const utf8: TrackLyrics = { ...both, lrc: { state: "text", text: "A", encoding: null } };
    expect(at(utf8, { text: "A" })).toEqual([
      false,
      "Remplace le fichier .lrc. L'ancien n'est pas gardé.",
    ]);
    expect(at(both, { text: "A verse", to: "tags" })).toEqual([
      false,
      "Remplace les paroles qui sont dans les tags. Annulable.",
    ]);
    expect(at(both, { text: "", to: "tags" })).toEqual([
      true,
      "Retire les paroles des tags. Annulable.",
    ]);
    expect(at({ ...none, lrc: { state: "onlineOnly" } }, { text: "A", to: "lrc" })[0]).toBe(false);
  });

  it("show the .lrc that changed under the editor", () => {
    const draft = newDraft(track, both, "lrc");
    expect(theirText(draft)).toBeNull();
    expect(theirText({ ...draft, refused: { kind: "empty" } })).toBeNull();
    expect(theirText({ ...draft, refused: { kind: "lrc_changed" } })).toContain("夜の街");
    expect(theirText({ ...draft, refused: { kind: "has_lrc" } })).toContain("夜の街");
  });

  it("say where they went", () => {
    const saved = { state: "saved" as const, change: null };
    expect(savedText("lrc", "A", saved)).toBe("Paroles enregistrées dans le fichier .lrc.");
    expect(savedText("tags", "A", saved)).toBe("Paroles enregistrées dans les tags.");
    expect(savedText("tags", " ", saved)).toBe("Paroles retirées des tags.");
    expect(savedText("tags", "A", { state: "unchanged" })).toBe(
      "Les tags avaient déjà ces paroles.",
    );
  });

  it("are kept aside, and told to who shows them", () => {
    const store = createDraftStore();
    const heard = vi.fn();
    const leave = store.subscribe(heard);
    const draft = newDraft(track, none, null);
    store.set(draft);
    expect(store.get()).toBe(draft);
    leave();
    store.set(null);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get()).toBeNull();
  });
});

describe("the lyrics of many, converted", () => {
  const aside = { without: 0, left: [], moreLeft: 0 };

  it("say first what would be written", () => {
    const preview = (files: number) => ({ files, names: [], ...aside });
    expect(previewText("lrc", preview(0))).toBe("Aucun fichier .lrc à créer.");
    expect(previewText("lrc", preview(1))).toBe("1 fichier .lrc à créer.");
    expect(plain(previewText("lrc", preview(1200)))).toBe("1 200 fichiers .lrc à créer.");
    expect(previewText("tags", preview(0))).toBe("Aucun morceau à compléter.");
    expect(previewText("tags", preview(1))).toBe(
      "1 morceau reçoit dans ses tags les paroles de son fichier .lrc.",
    );
    expect(previewText("tags", preview(2))).toBe(
      "2 morceaux reçoivent dans leurs tags les paroles de leur fichier .lrc.",
    );
  });

  it("say what stays, and why", () => {
    expect(withoutText("lrc", aside)).toBeNull();
    expect(withoutText("lrc", { ...aside, without: 1 })).toBe(
      "1 morceau sans paroles dans ses tags.",
    );
    expect(withoutText("tags", { ...aside, without: 2 })).toBe(
      "2 morceaux sans fichier .lrc à côté.",
    );
    expect(leftLines(aside)).toEqual([]);
    expect(
      leftLines({
        without: 0,
        left: [{ id: 1, name: "a.mp3", kind: "has_lrc" }],
        moreLeft: 3,
      }),
    ).toEqual(["a.mp3 : un fichier .lrc est déjà là, laissé tel quel", "… et 3 de plus"]);
  });

  it("say every reason in words", () => {
    const why: LyricsRefusal[] = [
      { kind: "has_lrc" },
      { kind: "has_tags" },
      { kind: "empty" },
      { kind: "too_large" },
      { kind: "lrc_changed" },
      { kind: "lrc_read_only" },
      { kind: "lrc_online" },
      { kind: "lrc_unreadable", message: "verrouillé" },
      { kind: "lrc_not_written", message: "disque plein" },
      { kind: "link" },
      { kind: "refused", refusal: { kind: "read_only" } },
    ];
    const texts = why.map(lyricsRefusalText);
    expect(new Set(texts).size).toBe(why.length);
    expect(texts[7]).toBe("son fichier .lrc n'a pas pu être lu (verrouillé)");
    expect(texts[8]).toBe("le fichier .lrc n'a pas pu être écrit (disque plein)");
    expect(texts[10]).toMatch(/lecture seule/);
  });

  it("say what was done", () => {
    const report = (written: number, cancelled = false): LyricsReport => ({
      written,
      change: null,
      ...aside,
      cancelled,
    });
    expect(reportText("lrc", report(0))).toBe("Aucun fichier .lrc créé.");
    expect(reportText("lrc", report(2))).toBe("2 fichiers .lrc créés.");
    expect(reportText("tags", report(0))).toBe("Aucun morceau modifié.");
    expect(reportText("tags", report(1))).toBe("1 morceau a maintenant des paroles dans les tags.");
    expect(reportText("tags", report(3, true))).toBe(
      "Arrêté avant la fin. 3 morceaux ont maintenant des paroles dans les tags.",
    );
  });
});
