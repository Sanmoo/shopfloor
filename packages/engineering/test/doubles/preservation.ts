import type { SandboxPreservation } from "@factory/resources/api/sandbox-preservation";
import type { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { reach, type Writes } from "./writes.ts";

/** `released`: the sandboxes, in the order that they were released, once for each call. As the real one, it only takes a sandbox that exists. */
export const preservationInMemory = (
  { situations }: ReturnType<typeof sandboxSituationStandIn>,
  released: string[],
  writes: Writes,
): Pick<SandboxPreservation, "release"> => ({
  async release({ resource }) {
    reach(writes);
    if (!situations.has(resource)) throw new Error(`${resource} never existed`);
    released.push(resource);
    writes.done += 1;
    return { kind: "released" };
  },
});
