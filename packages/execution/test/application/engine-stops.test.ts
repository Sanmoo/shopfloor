import { describe, expect, test } from "vitest";
import type { Move } from "../doubles/agent-script.ts";
import { type Conducted, right } from "./conducting.ts";
import { beginning, casesOf, type Course, follow, prove, watch } from "./courses.ts";
import { says } from "./starting.ts";

const deliver: Move = { deliver: right };
const isFirst = ({ run }: Conducted) => run().invocations.length === 1;

/** Two seconds are left, and the first agent takes longer. The next one goes on in the same attempt. */
const slow: Course = ({ engine }) =>
  isFirst(engine) ? [says, { act: () => engine.clock.sleep(5000) }, deliver] : [says, deliver];
const almostAll = { seconds: 90 * 60 - 2, costMicroUsd: 0, unknownMessages: 0 };
const timeOver = () => beginning(slow, { spent: almostAll });

test("the time is over, the team raises it and lets it proceed: another agent goes on, in the same attempt", async () => {
  const engine = await timeOver();
  const seen = watch(engine);
  await follow(engine);
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(seen).toEqual([["time-exhausted"], []]);
  expect(engine.run()).toMatchObject({
    invocations: [{ end: { cause: "occurrence-time" } }, { end: { cause: "delivered" } }],
    end: { position: "1/c0/0" },
  });
  expect(engine.occurrence()).toMatchObject({ attempt: 1, limits: { attempts: 3, minutes: 180 } });
});

prove(
  "the time is over, raised, and it proceeds",
  timeOver,
  { from: "turn", until: "turn" },
  // To suspend it is to interrupt it and wait, and Engineering is not asked here.
  casesOf().filter(({ name }) => !/suspends|Engineering/.test(name)),
);

describe("a lie that the module cannot see, and who proves accuses it", () => {
  test.each<{ lie: string; tell: (engine: Conducted) => void; accused: string }>([
    {
      lie: "the team resolved the stop",
      tell({ set, bell }) {
        set({ stops: [] });
        bell.wake();
      },
      accused: "a stop is over, and nobody resolved it",
    },
    {
      lie: "nobody else resolved the stop",
      tell({ kept, run }) {
        const { stops } = run();
        const keep = kept.acts.set.bind(kept.acts);
        // The stop is there again when the second one proceeds.
        kept.acts.set = (id, act) => {
          if (id === "act-3") kept.runs.set("r1", { ...run(), stops });
          return keep(id, act);
        };
      },
      accused: "two acts resolved the same stop",
    },
    {
      lie: "nobody asked for this act before",
      tell({ kept }) {
        const keep = kept.acts.set.bind(kept.acts);
        kept.acts.set = (id, act) => (id === "act-1" ? kept.acts : keep(id, act));
      },
      accused: "an act got",
    },
  ])("$lie", async ({ tell, accused }) => {
    const engine = await timeOver();
    const { run, until, isOver } = engine;
    await until(() => run().stops.length > 0 && isOver());
    tell(engine);
    await follow(engine, accused);
    expect(engine.problems().join("\n")).toContain(accused);
  });
});
