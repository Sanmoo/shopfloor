import { describe, expect, test } from "vitest";
import type { StopCode } from "../../src/api/types.ts";
import type { Occurrence } from "../../src/domain/run.ts";
import type { Move } from "../doubles/agent-script.ts";
import { occurrence, sandbox } from "../invocation.ts";
import { conducting, type Conducted } from "./conducting.ts";

export type Turn = { readonly engine: Conducted; readonly place: string; readonly told: string };
/** What the agent does in each turn. `place`: its sandbox. `told`: why the last result came back. */
export type Course = (turn: Turn) => readonly Move[];

/** The sandbox is ready, and nobody worked in it yet. */
export async function beginning(
  course: Course,
  change: Partial<Occurrence> = {},
): Promise<Conducted> {
  const engine: Conducted = conducting(
    ({ message }) => {
      const told = message.kind === "correct" ? message.text : message.context.returned;
      return course({ engine, place: engine.run().sandbox!.resource!, told: told ?? "" });
    },
    {
      sandbox: sandbox({ user: { position: "0", attempt: 1, mayModify: true } }),
      occurrences: [occurrence({ attempt: 1, queue: null, ...change })],
    },
  );
  await engine.startUnit();
  return engine;
}

/** Until it is over, with nothing in use any more, and with what the team does about each stop. `accused`: or until this comes out of a lie. */
export async function follow(engine: Conducted, accused = ""): Promise<Conducted> {
  const { until, run, orders, isOver, isWaitingForPublisher, publish, resolveStops } = engine;
  const isDone = () => engine.isDone() || engine.accusations.includes(accused);
  const isStopped = () => isOver() && run().stops.length > 0 && !orders.has("ended");
  for (;;) {
    await until(() => isStopped() || isDone() || isWaitingForPublisher());
    if (isDone()) return engine;
    if (isWaitingForPublisher()) await publish();
    else await resolveStops();
  }
}

export type Act = (engine: Conducted) => Promise<void>;
/** What happens, and what takes it back. */
type Event = readonly [Act, Act];
const nothing: Act = async () => undefined;
const events = {
  "the team asks about every stop": [({ resolveStops }) => resolveStops(), nothing],
  "the team interrupts": [({ interrupt }) => interrupt(), ({ free }) => free()],
  "the team suspends it": [({ suspend }) => suspend(), ({ free }) => free()],
  "the requester ends it": [({ end }) => end(), nothing],
  "the Installation stops": [
    ({ stopInstallation }) => stopInstallation(),
    ({ startInstallation }) => startInstallation(),
  ],
  "no time is left": [({ endTime }) => endTime(), ({ giveTime }) => giveTime()],
  "the sandbox is gone": [({ loseSandbox }) => loseSandbox(), nothing],
  "Engineering cannot look": [({ silence }) => silence(), ({ answerAgain }) => answerAgain()],
  "Engineering cannot look, and the team gives it up": [
    ({ silence }) => silence(),
    async ({ discard, answerAgain }) => {
      await discard();
      await answerAgain();
    },
  ],
  "the Controller falls, and the agent takes long to die": [
    async ({ machine, fallAfter, writes }) => {
      for (const process of machine.processes.values()) process.isDeaf = true;
      fallAfter(writes());
    },
    nothing,
  ],
} as const satisfies Readonly<Record<string, Event>>;

const onlyReads =
  /^(?:authorization|start|accept|applied|definition|settings|situation|messages|check session|queue of .*)$/;
/** Whether what happens there is something else. Before a question that only reads, it is what happens when the one before it was answered. */
export const isApart = (name: string, moment: "asked" | "answered") =>
  moment === "answered" || !onlyReads.test(name);

/** One run for each of these points, in which it happens there and is taken back later. Answers what was wrong in each one. */
async function throughout(
  begin: () => Promise<Conducted>,
  points: readonly { readonly name: string; readonly point: number }[],
  moment: "asked" | "answered",
  [happen, takeBack]: Event,
): Promise<readonly string[]> {
  const found = await Promise.all(
    points.map(async ({ name, point }) => {
      if (!isApart(name, moment)) return [];
      const engine = await begin();
      engine.meanwhile(point, moment, async (answer) => {
        await happen(engine);
        await engine.pass(15);
        answer();
        await engine.pass(60);
        await takeBack(engine);
      });
      await follow(engine);
      const problems = [...engine.problems(), ...unexpected(engine)];
      return problems.map((problem) => `${point}, ${name}: ${problem}`);
    }),
  );
  return found.flat();
}
/** Each event, at both moments of a point. */
export const casesOf = (names = Object.keys(events) as (keyof typeof events)[]) =>
  names.flatMap((name) =>
    (["asked", "answered"] as const).map((moment) => ({ name, moment, event: events[name] })),
  );

/** What a test breaks on purpose throws this. */
export const broken = "It broke on purpose.";
const unexpected = ({ failures }: Conducted) =>
  failures.map(String).filter((failure) => !failure.includes(broken));

/** From the start, or from the first point with the name `from` on; until the end, or until the first one that begins with `until`. `writes`: how many there were then. */
async function partOf(
  begin: () => Promise<Conducted>,
  { from, until }: { readonly from?: string; readonly until?: string },
) {
  const engine = await begin();
  const writes: number[] = [];
  engine.course.reached = async (_point, moment) => {
    if (moment === "asked") writes.push(engine.writes());
  };
  const { points } = await follow(engine);
  const first = from === undefined ? 0 : points.indexOf(from);
  const isLast = (name: string) => until !== undefined && name.startsWith(until);
  const next =
    points.findIndex((name, index) => index > first && isLast(name)) + 1 || points.length;
  // Of what is asked again and again, the first times and the last ones.
  const isInARow = (name: string, index: number) =>
    [2, 4].every((away) => points[index - away] === name && points[index + away] === name);
  return {
    points: points
      .map((name, index) => ({ name, point: index + 1, isInARow: isInARow(name, index) }))
      .slice(first, next)
      .filter((each) => !each.isInARow),
    writes: { first: writes[first]!, last: writes[next] ?? engine.writes() },
  };
}

/** One run for each of these writes, after which the Controller falls. */
async function fallThroughout(
  begin: () => Promise<Conducted>,
  { first, last: total }: { readonly first: number; readonly last: number },
): Promise<readonly string[]> {
  const found = await Promise.all(
    Array.from({ length: total - first + 1 }, async (_, index) => {
      const last = first + index;
      const engine = await begin();
      engine.fallAfter(last);
      await follow(engine);
      const problems = [...engine.problems(), ...unexpected(engine)];
      return problems.map((problem) => `after ${last} writes: ${problem}`);
    }),
  );
  return found.flat();
}

/** The causes of each stop, when it opens and when a cause goes out of it. */
export function watch(engine: Conducted): readonly (readonly StopCode[])[] {
  const seen: StopCode[][] = [];
  const { runs } = engine.kept;
  const keep = runs.set.bind(runs);
  runs.set = (id, run) => {
    const now = run.stops.map(({ causes }) => causes.map(({ code }) => code)).flat();
    if (JSON.stringify(now) !== JSON.stringify(seen.at(-1) ?? [])) seen.push(now);
    return keep(id, run);
  };
  return seen;
}

type Begin = () => Promise<Conducted>;
type Part = Parameters<typeof partOf>[1];
type Case = Omit<ReturnType<typeof casesOf>[number], "name"> & { readonly name: string };
/** At each point of that part, each event; and a fall after each write of it. */
export function prove(name: string, begin: Begin, part: Part, cases: readonly Case[]) {
  // Without anything in the middle, it is the same one for all of them.
  let known: ReturnType<typeof partOf> | undefined;
  const whole = () => (known ??= partOf(begin, part));
  describe.each([name])("%s", () => {
    test.each(cases)("$name, while anything is $moment", async ({ moment, event }) => {
      const { points } = await whole();
      expect(points.length).toBeGreaterThan(4);
      expect(await throughout(begin, points, moment, event)).toEqual([]);
    });

    test("a fall after each write: another Controller goes on from there", async () => {
      const { writes } = await whole();
      expect(writes.last - writes.first).toBeGreaterThan(4);
      expect(await fallThroughout(begin, writes)).toEqual([]);
    });
  });
}
