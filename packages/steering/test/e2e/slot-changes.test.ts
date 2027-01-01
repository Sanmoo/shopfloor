import { slotChangesContractTests } from "@factory/resources/api-test/slot-changes";
import { assert, vi } from "vitest";
import type { Work } from "../../src/domain/work/work.ts";
import { label } from "../application/installation.ts";
import { steeringFor } from "./steering.ts";

const until = { interval: 1, timeout: 5_000 };

slotChangesContractTests("real", async (t) => {
  const { world, resources, entry, module, cycle, works, clock } = await steeringFor(t);
  const repository = world.create("acme/a", 1);
  resources.slots.limit = 0;
  entry.isOpen = true;
  const asking = vi.spyOn(resources.slots, "request");
  module().start();
  await cycle();
  return {
    get slotChanges() {
      return module().slotChanges;
    },
    async wait() {
      world.open(repository, 41, label);
      await clock.advance(60_000);
      await vi.waitFor(() => {
        const [unit] = works.going();
        const { slot } = works.find(unit!) as Work;
        assert.equal(slot?.refusal, "no-slot");
      }, until);
    },
    async requests() {
      // The loop does all of it without I/O, and without the clock.
      for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate);
      return asking.mock.calls.length;
    },
  };
});
