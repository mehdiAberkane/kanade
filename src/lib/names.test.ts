import { describe, expect, it } from "vitest";
import { firstName, mainNames, mapNames, namesOf, tidyNames } from "./names";

describe("the names of a tag (KAN-59)", () => {
  it("cuts at « ; » only, each name once, none empty", () => {
    expect(namesOf("Sum 41;Nelly ; Ja Rule")).toEqual(["Sum 41", "Nelly", "Ja Rule"]);
    expect(namesOf(" Persona 4 Animation; ")).toEqual(["Persona 4 Animation"]);
    expect(namesOf("Électro; electro; ELECTRO; Pop")).toEqual(["Électro", "Pop"]);
    for (const one of ["AC/DC", "Simon & Garfunkel", "Earth, Wind & Fire", "R&B / Soul"]) {
      expect(namesOf(one)).toEqual([one]);
    }
    expect(namesOf(null)).toEqual([]);
    expect(namesOf("  ")).toEqual([]);
    // Nothing but « ; »: the tag as it is, not lost.
    expect(namesOf(" ; ;")).toEqual(["; ;"]);
  });

  it("gives the first one, the main ones and the text tidied", () => {
    expect(firstName("Camille; Zoé")).toBe("Camille");
    expect(firstName(null)).toBe("");
    expect(mainNames("A feat. B; C (ft. D); a feat. E")).toEqual(["A", "C"]);
    expect(tidyNames("A;B ;")).toBe("A; B");
  });

  it("changes a name among others, and says when there is none to change", () => {
    const rock = (name: string) => (name.toLowerCase() === "rock" ? "Rock" : null);
    expect(mapNames("ROCK;Pop", rock)).toBe("Rock; Pop");
    // The name it becomes is there already: once.
    expect(mapNames("Hip Hop; Pop; Hip-Hop", (n) => (n === "Hip Hop" ? "Hip-Hop" : null))).toBe(
      "Hip-Hop; Pop",
    );
    expect(mapNames("Rock;Pop", rock)).toBeNull();
    expect(mapNames("rock", rock)).toBe("Rock");
    expect(mapNames("Pop", rock)).toBeNull();
  });
});
