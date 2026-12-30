import type { Image, Preparation } from "../src/domain/image.ts";

/** An image whose preparation of that number is ready. `change`: what it has of its own. */
export function readyImage(number = 1, change: Partial<Preparation> = {}): Image {
  const object = `factory-0123456789ab-${number}`;
  const preparation: Preparation = {
    number,
    account: { project: "prj_123", region: "us-east-1" },
    state: "ready",
    step: "verify",
    sponsor: { owner: { type: "work", unit: "W9" }, slot: "s9" },
    auxiliary: null,
    before: null,
    constructingSince: "2026-12-27T10:00:00.000Z",
    verifyingSince: "2026-12-27T10:05:00.000Z",
    object,
    objectSince: "2026-12-27T10:04:00.000Z",
    objects: [object],
    snapshot: `snap-${number}`,
    waiting: null,
    blocked: null,
    refusal: null,
    failure: null,
    ...change,
  };
  const fact = `${number}/ready`;
  const told = { execution: fact, engineering: fact };
  return { provider: "main", recipe: "recipe-1", preparation, former: [], unread: null, told };
}
