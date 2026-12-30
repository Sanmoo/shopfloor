import { expect, test } from "vitest";
import {
  issueOf,
  type KeyProblem,
  resourceAttentionContractTests,
  resourceAttentionStandIn,
} from "../../api-test/resource-attention.ts";
import type { IssueCode } from "../../src/api/resource-attention.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { readyImage } from "../image.ts";
import { begun, damage, owner, r1, resourcesFor, s1, withSlot } from "./resources.ts";

const isBlocked = (code: IssueCode) => code.endsWith("-blocked");

resourceAttentionContractTests("stand-in", async () => {
  const attention = resourceAttentionStandIn();
  let code: IssueCode | undefined;
  let problem: Parameters<typeof issueOf>[3] = null;
  let since = "10:00:00";
  let passed = 0;
  function show() {
    const isAtOnce = code !== undefined && isBlocked(code) && problem !== "provider-silent";
    const isListed = code !== undefined && (isAtOnce || passed >= 600);
    const resource = code && isBlocked(code) ? null : "S1";
    attention.kept = isListed ? [issueOf(code!, resource, since, problem)] : [];
  }
  return {
    open: async () => attention,
    async begin(begun) {
      code = begun;
      return isBlocked(begun) ? null : "S1";
    },
    spoilKey(spoiled) {
      problem = spoiled;
      if (isBlocked(code!)) since = "10:01:00";
    },
    silence: () => void (problem = "provider-silent"),
    mend: () => void (code = undefined),
    async pass(seconds) {
      passed += seconds;
      show();
    },
  };
});

const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];

resourceAttentionContractTests("real", async (t) => {
  const place = resourcesFor(t);
  const { clock, world, keys, images, records, open } = place;
  images.create("m1", { aggregate: readyImage(), answer: { kind: "ready" } });
  let module = await open();
  const resource = () => String(records.read.one("SELECT id FROM resources")!["id"]);
  const ask = () => module.sandboxes.request(r1);
  const obtain = () => module.images.obtain({ owner, slot: "s1", files, supersedes: null });
  let hasImage = false;
  const begins: Record<IssueCode, () => Promise<unknown>> = {
    async "sandbox-cessation-unconfirmed"() {
      await ask();
      await clock.advance(0);
      world.end = "has no effect";
      await module.slots.end(s1);
    },
    async "sandbox-creation-uncertain"() {
      world.creation = "its answer is lost";
      await ask();
      await clock.advance(0);
      world.isDown = true;
    },
    async "sandbox-state-unknown"() {
      await ask();
      await clock.advance(0);
      world.isDown = true;
      await module.sandboxSituation.verify({ resource: resource() });
    },
    async "sandbox-creation-blocked"() {
      world.creation = "limit";
      await ask();
    },
    async "image-construction-blocked"() {
      world.creation = "limit";
      await obtain();
      hasImage = true;
    },
  };
  const spoils: Record<KeyProblem, () => unknown> = {
    "key-missing": () => keys.clear(),
    "other-account": () => world.projects.set(markedKey, "prj_999"),
    "key-refused": () => world.projects.clear(),
  };
  return {
    async open() {
      module = await open();
      // Execution asks again, and brings the files that the records do not have.
      if (hasImage) await obtain();
      return module.resourceAttention;
    },
    async begin(code) {
      await module.slots.request(s1);
      await begins[code]();
      return isBlocked(code) ? null : resource();
    },
    spoilKey(problem) {
      world.isDown = false;
      spoils[problem]();
    },
    silence: () => void (world.isDown = true),
    mend() {
      keys.set("lizard-key", markedKey);
      world.projects.set(markedKey, "prj_123");
      Object.assign(world, { isDown: false, creation: "works", end: "works" });
    },
    async pass(seconds) {
      await clock.advance(seconds * 1000);
      await begun(place);
    },
  };
});

test("the auxiliary sandbox has a damaged record: nobody tries again, and the others are listed", async (t) => {
  const place = await withSlot(t);
  const { module, clock, world } = place;
  world.saving = "limit";
  await module.images.obtain({ owner, slot: "s1", files, supersedes: null });
  await begun(place);
  await clock.advance(0);
  const codes = async () => (await module.resourceAttention.list()).issues.map(({ code }) => code);
  expect(await codes()).toEqual(["image-construction-blocked"]);
  damage(t, place, "resources");
  expect(await codes()).toEqual([]);
  const { unreadable } = await module.resourceFailures.list();
  expect(unreadable).toMatchObject([{ what: "a Sandbox" }]);
});
