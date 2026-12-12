import { describe, expect, it } from "vitest";
import { whileLive } from "./live";

describe("whileLive (KAN-89)", () => {
  it("gives the answer or the error while the effect stands, nothing once cleaned up", async () => {
    const seen: string[] = [];
    const use = (answer: string) => seen.push(`answer ${answer}`);
    const fail = (error: unknown) => seen.push(`error ${String(error)}`);
    whileLive(Promise.resolve("a"), use, fail);
    whileLive(Promise.reject(new Error("b")), use, fail);
    whileLive(Promise.resolve("c"), use, fail)();
    whileLive(Promise.reject(new Error("d")), use, fail)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual(["answer a", "error Error: b"]);
  });
});
