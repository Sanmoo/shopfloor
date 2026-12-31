import { expect, test } from "vitest";
import type { Move } from "../doubles/agent-script.ts";
import { modelKey } from "../doubles/records.ts";
import { profile } from "../invocation.ts";
import { type Conducted, right } from "./conducting.ts";
import { type Act, beginning, casesOf, follow, prove } from "./courses.ts";
import { says } from "./starting.ts";

const deliver: Move = { deliver: right };

/** The first agent, and the one that it calls, have the same model, whose quota ends in the middle of the work. */
async function withoutQuota(): Promise<Conducted> {
  const engine: Conducted = await beginning(() => {
    if (engine.run().invocations.length > 1) return [says, deliver];
    // It comes back one minute after what the provider says.
    const resetsAt = engine.clock.now().add({ milliseconds: 1 }).toString();
    const turn: Move[] = [says, { fail: "quota", text: "over", resetsAt }];
    return [says, { delegate: "spec-reviewer", prompt: "Review it.", turn }];
  });
  return engine;
}

test("the quota ends for an agent that it called: another one goes on when it is back, in the same attempt, without a stop", async () => {
  const engine = await withoutQuota();
  await follow(engine);
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(engine.run()).toMatchObject({
    invocations: [{ end: { cause: "delegate-quota" } }, { end: { cause: "delivered" } }],
    stops: [],
    resolvedStops: [],
  });
  expect(engine.occurrence()).toMatchObject({ attempt: 1, waiting: null });
});

const again: Act = ({ retryQuota }) => retryQuota();
const nothing: Act = async () => undefined;
prove("the quota ends, and comes back", withoutQuota, { from: "turn", until: "situation" }, [
  // Nothing stops here, and Engineering is not asked.
  ...casesOf().filter(({ name }) => !/suspends|Engineering|every stop/.test(name)),
  ...(["asked", "answered"] as const).map((moment) => ({
    name: "the team does not wait for it",
    moment,
    event: [again, nothing] as const,
  })),
]);

test("a lie, and who proves accuses it: the model still had quota when it was chosen", async () => {
  const engine = await withoutQuota();
  const until = engine.clock.now().add({ hours: 1 }).toString();
  engine.during.set("folder", () => {
    engine.kept.quotas.set(modelKey(profile), { failedAt: until, until });
  });
  await engine.until(() => engine.run().invocations.length > 0 && engine.accusations.length > 0);
  expect(engine.accusations).toEqual(["an agent is born with a model that has no quota"]);
});
