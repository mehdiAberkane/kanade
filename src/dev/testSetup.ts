// Before each test file (vitest.config.ts): Kanade opens on the music, where
// most of the tests begin. The page it really opens on has its own
// (HomePage.test.tsx, opening.test.ts).
import { vi } from "vitest";

vi.mock("../lib/opening", async (actual) => {
  const { MUSIC } = await import("../lib/navigation");
  return { ...(await actual<typeof import("../lib/opening")>()), openingPlace: () => MUSIC };
});
