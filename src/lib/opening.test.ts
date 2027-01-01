// @vitest-environment jsdom
// Where Kanade opens (KAN-213): on « Accueil » unless the setting, or the
// wall of covers, says the music.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MUSIC, placeOf } from "./navigation";

vi.unmock("./opening");
const { openingPlace } = await import("./opening");

const home = placeOf({ page: "home" });

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("openingPlace", () => {
  it("is « Accueil », or the music once the setting says so", () => {
    expect(openingPlace("library")).toEqual(home);
    localStorage.setItem("kanade.opensHome", "false");
    expect(openingPlace("library")).toBe(MUSIC);
    localStorage.setItem("kanade.opensHome", "true");
    expect(openingPlace("classic")).toEqual(home);
  });

  it("is the wall itself in its layout", () => {
    expect(openingPlace("wall")).toBe(MUSIC);
  });

  it("is « Accueil » when the browser keeps nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("no storage");
    });
    expect(openingPlace("library")).toEqual(home);
  });
});
