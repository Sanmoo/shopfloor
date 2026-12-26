import { setTimeout } from "node:timers/promises";

/** For the tests. The limit comes before the one that a test has, and says what did not happen. */
export async function waitUntil(
  what: string,
  condition: () => boolean,
  limit = 8000,
): Promise<void> {
  const end = performance.now() + limit;
  while (!condition()) {
    if (performance.now() > end) throw new Error(`waited ${limit} ms for ${what}`);
    await setTimeout(10);
  }
}
