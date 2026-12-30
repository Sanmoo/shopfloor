import { type TestContext, vi } from "vitest";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import { sandbox } from "../sandbox.ts";
import { r1, requested } from "./resources.ts";

/** `r1` was offered, and inside it runs the program that goes in every image. `change`: what the test puts in the place of a call. */
export async function operable(t: TestContext, change: Partial<SandboxTransport> = {}) {
  const inside = await sandbox();
  const place = await requested(t);
  const { provider } = place.world;
  const link = provider.link.bind(provider);
  vi.spyOn(provider, "link").mockImplementation((...input) =>
    input[1] === "i-1" ? inside.link(change) : link(...input),
  );
  const { resource } = await vi.waitFor(async () => {
    await place.clock.advance(0);
    const answer = await place.module.sandboxes.request(r1);
    if (answer.kind !== "ready") throw new Error(`the sandbox is ${answer.kind}`);
    return answer;
  }, 5000);
  return { ...place, resource, inside };
}
