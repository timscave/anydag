import { afterEach, expect, it, vi } from "vitest";

// @ts-expect-error — a plain `.mjs` with no types, as every script beside it
import { firstToLaunch } from "../scripts/lib/browser.mjs";

/** **A Chromium that will not start says why** (#1267): each candidate's own answer, not the last one's. */
afterEach(() => vi.unstubAllEnvs());

it("says what every candidate answered when none starts", async () => {
  vi.stubEnv("ANYDAG_CHROMIUM", "/mine/chromium");
  const start = async (path?: string) => {
    throw new Error(path ? `${path} does not exist` : "missing libnss3.so");
  };
  const error = await firstToLaunch(start).catch((e: Error) => e.message);
  expect(error).toContain("/mine/chromium: /mine/chromium does not exist");
  expect(error).toContain("Playwright's own Chromium: missing libnss3.so");
  expect(error).toContain("/opt/pw-browsers/chromium: ");
});

it("takes the first that starts, and asks no other", async () => {
  vi.stubEnv("ANYDAG_CHROMIUM", undefined);
  const asked: (string | undefined)[] = [];
  const start = async (path?: string) => {
    asked.push(path);
    return "a browser";
  };
  expect(await firstToLaunch(start)).toBe("a browser");
  expect(asked).toEqual([undefined]);
});
