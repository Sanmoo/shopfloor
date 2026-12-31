import { expect, test } from "vitest";
import type { Move } from "../doubles/agent-script.ts";
import { occurrence } from "../invocation.ts";
import { type Conducted, right } from "./conducting.ts";
import { beginning, broken, casesOf, follow, prove, watch } from "./courses.ts";
import { says } from "./starting.ts";

const deliver: Move = { deliver: right };
const isFirst = ({ run }: Conducted) => run().invocations.length === 1;

/** Throws until the team asks again about what it stopped. */
function breaking(engine: Conducted): () => void {
  let isFixed = false;
  engine.team.fixes = () => {
    isFixed ||= engine.run().stops.some(({ causes }) => causes[0]!.code === "internal-failure");
  };
  return () => {
    if (!isFixed) throw new Error(broken);
  };
}

/** Nobody can say whether the work may begin. */
async function unbegun(): Promise<Conducted> {
  const engine: Conducted = await beginning(() => [says, deliver]);
  const check = engine.authorization.check.bind(engine.authorization);
  const mayBreak = breaking(engine);
  engine.authorization.check = async (request) => {
    mayBreak();
    return await check(request);
  };
  return engine;
}

/** The model fails in the only attempt that there is, and it was the only one of the queue; and what the next agent delivers cannot be judged. */
async function unjudged(): Promise<Conducted> {
  const engine: Conducted = await beginning(
    () => (isFirst(engine) ? [says, { fail: "transient", text: "overloaded" }] : [says, deliver]),
    { limits: { ...occurrence().limits, attempts: 1 } },
  );
  const inspect = engine.engineering.inspect.bind(engine.engineering);
  const mayBreak = breaking(engine);
  engine.engineering.inspect = async (request) => {
    mayBreak();
    return await inspect(request);
  };
  return engine;
}

test("the work breaks before it begins: it goes on from there when the team asks again", async () => {
  const engine = await unbegun();
  const seen = watch(engine);
  await follow(engine);
  expect(engine.problems()).toEqual([]);
  expect(seen).toEqual([["internal-failure"], []]);
  expect(engine.occurrence()).toMatchObject({ attempt: 1, declarations: 2 });
  expect(engine.run().invocations).toHaveLength(1);
});

test("two causes, and then what was delivered cannot be judged: each act takes out its own, and nothing is done twice", async () => {
  const engine = await unjudged();
  const seen = watch(engine);
  await follow(engine);
  expect(engine.problems()).toEqual([]);
  expect(seen).toEqual([
    ["attempts-exhausted", "queue-exhausted"],
    ["queue-exhausted"],
    [],
    ["internal-failure"],
    [],
  ]);
  expect(engine.occurrence()).toMatchObject({ attempt: 2, limits: { attempts: 2 } });
  expect(engine.run().invocations).toHaveLength(2);
});

const cases = casesOf([
  "the team asks about every stop",
  "the requester ends it",
  "the Installation stops",
  "the sandbox is gone",
  "the Controller falls, and the agent takes long to die",
]);
prove("the work breaks before it begins", unbegun, { until: "definition" }, cases);
// Between the two, another agent begins, as in the other files.
prove("two causes", unjudged, { from: "turn", until: "authorization" }, cases);
prove("what cannot be judged", unjudged, { from: "inspect 1" }, cases);

test("a lie, and who proves accuses it: the team gave one more attempt", async () => {
  const engine = await unjudged();
  const { run, until, isOver, set } = engine;
  await until(() => run().stops.length > 0 && isOver());
  const now = engine.occurrence();
  set({ stops: [], occurrences: [{ ...now, limits: { ...now.limits, attempts: 2 } }] });
  engine.bell.wake();
  await follow(engine);
  expect(engine.problems()).toContain("an agent is born in an attempt that nobody gave");
});
