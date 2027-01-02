import { expect, type TestContext, vi } from "vitest";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import type { providerWorld } from "../doubles/provider-world.ts";
import { sandbox } from "../sandbox.ts";
import { r1, requested, s1 } from "./resources.ts";

type Machine = Awaited<ReturnType<typeof sandbox>>;

/**
 * Inside each of those instances runs the program that goes in every image, in a machine that lasts as long as the instance.
 * `change`: what the test puts in the place of a call.
 */
export function runTheProgram(
  { instances, provider }: ReturnType<typeof providerWorld>,
  machines: Readonly<Record<string, Machine>>,
  change: Partial<SandboxTransport> = {},
) {
  const link = provider.link.bind(provider);
  vi.spyOn(provider, "link").mockImplementation(
    (...input) => machines[input[1]]?.link(change) ?? link(...input),
  );
  const end = provider.end.bind(provider);
  vi.spyOn(provider, "end").mockImplementation(async (...input) => {
    const answer = await end(...input);
    const [, name] = input;
    if (instances.get(name)!.state !== "running") machines[name]?.turnOff();
    return answer;
  });
}

/** `r1` was offered, and inside it runs the program that goes in every image. `change`: what the test puts in the place of a call. */
export async function operable(t: TestContext, change: Partial<SandboxTransport> = {}) {
  // The loop does not wait for it.
  const inside = await sandbox();
  const place = await requested(t);
  runTheProgram(place.world, { "i-1": inside }, change);
  return { ...place, resource: await offered(place), inside };
}

type Place = Pick<Awaited<ReturnType<typeof requested>>, "clock" | "module">;

/** The real program answers in its own time, and the clock does not wait for it. */
export const offered = ({ clock, module }: Place, request = r1) =>
  vi.waitFor(async () => {
    await clock.advance(0);
    const answer = await module.sandboxes.request(request);
    if (answer.kind !== "ready") throw new Error(`the sandbox is ${answer.kind}`);
    return answer.resource;
  }, 5000);

/** W1 is over, 10 seconds ago, and the provider has nothing of it any more. */
export async function letGo(
  { clock, module, world }: Awaited<ReturnType<typeof requested>>,
  resource: string,
) {
  await module.sandboxes.releaseUse({ resource });
  await module.sandboxPreservation.release({ resource });
  await module.slots.end(s1);
  await clock.advance(10_000);
  // After a fall, the loop starts the real program again, and the clock does not wait for it.
  await vi.waitFor(async () => {
    await clock.advance(0);
    expectDeleted(world);
  }, 5000);
}

function expectDeleted({ instances }: ReturnType<typeof providerWorld>) {
  const states = [...instances.values()].map(({ state }) => state);
  expect(new Set(states)).toEqual(new Set(["deleted"]));
}

export async function expectNothingLeft(
  world: ReturnType<typeof providerWorld>,
  machines: readonly Machine[],
) {
  expectDeleted(world);
  for (const machine of machines) expect(await machine.running()).toEqual([]);
}
