import { describe, expect, test } from "vitest";
import { sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { Conducted } from "./conducting.ts";
import { type Act, casesOf, follow, prove, watch } from "./courses.ts";
import { publishable, publishing } from "./publishing.ts";

/** What becomes of each request, in order. */
type Fates = readonly (readonly (keyof typeof sampleOutcomes)[])[];
const fates: Fates = [
  ["held"],
  ["uncertain", "no-effect"],
  ["refused"],
  ["uncertain", "unresolved", "done"],
];

/** Engineering tells each change until somebody answers. */
async function told(): Promise<Conducted> {
  const limits = { attempts: 2, minutes: null, costMicroUsd: null };
  const engine = publishing(publishable({}, { limits }));
  const { publishing: engineering, clock, orders } = engine;
  const request = engineering.request.bind(engineering);
  let begun = 0;
  async function goOn(fate: Fates[number]) {
    const { unit, run: id, position, attempt } = engineering.requests.at(-1)!;
    for (const kind of fate) {
      await clock.sleep(1000);
      const activity = { unit, run: id, position, attempt };
      const answer = engineering.change(activity, sampleOutcomes[kind]);
      const tell = () => engine.controller().nativeAnswers.published({ ...activity, answer });
      const isTold = () =>
        tell().then(
          () => true,
          () => false,
        );
      while (!(await isTold())) await clock.sleep(1000);
    }
  }
  engineering.request = async (asked) => {
    const answer = await request(asked);
    if (engineering.requests.length > begun) {
      begun += 1;
      goOn(fates[begun - 1]!).catch((error: unknown) => engine.failures.push(error));
    }
    return answer;
  };
  return {
    ...engine,
    problems: () => [
      ...engine.problems(),
      ...(orders.has("ended") || begun === fates.length ? [] : [`${begun} requests`]),
    ],
  };
}

test("held, without effect, refused, and nobody knows: four requests, and one is published", async () => {
  const engine = await told();
  const seen = watch(engine);
  await follow(engine);
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(seen).toEqual([["native-held"], [], ["native-refused"], [], ["native-unresolved"], []]);
  expect(engine.publishing.requests).toMatchObject([
    { attempt: 1, request: 1, version: "c2" },
    { attempt: 1, request: 2 },
    { attempt: 2, request: 3 },
    { attempt: 3, request: 4 },
  ]);
  expect(engine.run()).toMatchObject({ end: { position: "3" }, stops: [] });
});

prove(
  "a publication",
  told,
  {},
  casesOf([
    "the team asks about every stop",
    "the team interrupts",
    "the team suspends it",
    "the requester ends it",
    "the Installation stops",
    "no time is left",
    "the Controller falls, and the agent takes long to die",
  ]),
);

describe("a lie that the module cannot see, and who proves accuses it", () => {
  /** `before`: told once nothing else is asked until that request. */
  test.each<{ lie: string; before: string; tell: Act; accused: string }>([
    {
      lie: "nobody gave an order",
      before: "request 1/1",
      async tell({ interrupt, set, run }) {
        const before = run();
        await interrupt();
        set(before);
      },
      accused: "it is published after: interrupted",
    },
    {
      lie: "another version was accepted",
      before: "request 1/1",
      tell: async ({ run, set }) =>
        set({
          occurrences: run().occurrences.map(({ publication, ...each }) => ({
            ...each,
            publication: publication && { ...publication, version: "c1" },
          })),
        }),
      accused: "a version that nobody accepted",
    },
    {
      lie: "it was authorized",
      before: "request 1/1",
      tell: async ({ authorization }) =>
        void authorization.units.set("u1", { run: "r1", answer: { kind: "inconclusive" } }),
      accused: "it is published, and nobody authorizes it",
    },
    {
      lie: "the attempt is over",
      before: "request 1/2",
      tell: async ({ run, set }) =>
        set({ occurrences: run().occurrences.map((each) => ({ ...each, isAttemptOpen: false })) }),
      accused: "another attempt, and the last one is held: it may be published twice",
    },
  ])("$lie", async ({ before, tell, accused }) => {
    const engine = await told();
    const { points } = await follow(await told());
    engine.meanwhile(points.indexOf(before), "answered", () => tell(engine));
    await engine.until(() => engine.run().stops.length > 0);
    await engine.resolveStops();
    await engine.pass(60);
    expect([...engine.problems(), ...engine.failures].join("\n")).toContain(accused);
  });
});
