import { describe, expect, test } from "vitest";
import type { AgentScript } from "../doubles/agent-script.ts";
import { conducting, type Conducted, right } from "./conducting.ts";
import { bash, says } from "./starting.ts";

/** The first agent waits for a command, and the ones after it deliver. */
const script: AgentScript = ({ number }) =>
  number === 1 ? [says, bash] : [says, { deliver: right }];

/** Nothing more happens alone. */
const isDone = ({ occurrence, orders, isOver }: Conducted) =>
  occurrence().result !== null || (orders.has("ended") && isOver());

/** An agent works, the team interrupts it and lets it go on, and another one takes its place, until the result of the activity. */
async function follow(engine: Conducted): Promise<Conducted> {
  const { until, commands, interrupt, free, isOver } = engine;
  await until(() => commands.size > 0 || isDone(engine));
  if (!isDone(engine)) {
    await interrupt();
    await until(() => isOver() || isDone(engine));
    await free();
  }
  await until(() => isDone(engine));
  return engine;
}

test("from the start to the end, with an interruption: two agents, one after the other", async () => {
  const engine = await follow(conducting(script));
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(engine.run().invocations).toMatchObject([
    { end: { cause: "level" }, commands: "stopped" },
    { end: { cause: "delivered" }, turns: [{ to: expect.any(String) as string }] },
  ]);
  expect(engine.occurrence()).toMatchObject({ attempt: 1, result: { output: right } });
  expect(engine.run()).toMatchObject({ end: { position: "1/c0/0" }, stops: [] });
});

type Act = (engine: Conducted) => Promise<void>;
const nothing: Act = async () => undefined;
/** Each event, what takes it back, and in which attempt the activity may be then. */
const events: Readonly<Record<string, readonly [Act, Act, readonly number[]]>> = {
  "the team interrupts": [({ interrupt }) => interrupt(), ({ free }) => free(), [1]],
  "the team lets it go on": [({ free }) => free(), nothing, [1]],
  "the requester ends it": [({ end }) => end(), nothing, [0, 1]],
  "the Installation stops": [
    ({ stopInstallation }) => stopInstallation(),
    ({ startInstallation }) => startInstallation(),
    [1],
  ],
  "no time is left": [({ endTime }) => endTime(), ({ giveTime }) => giveTime(), [1]],
  // The loss is a real failure, and spends one.
  "the sandbox is gone": [
    ({ loseSandbox }) => loseSandbox(),
    ({ leaveSandbox }) => leaveSandbox(),
    [1, 2],
  ],
  "the Controller falls, and the agent takes long to die": [
    async ({ machine, fallAfter, writes }) => {
      for (const process of machine.processes.values()) process.isDeaf = true;
      fallAfter(writes());
    },
    nothing,
    [1],
  ],
};

const moments = ["asked", "answered"] as const;
test.each(
  Object.entries(events).flatMap(([name, event]) =>
    moments.map((moment) => ({ name, moment, event })),
  ),
)(
  "$name, while anything is $moment: never two agents, and none after an order",
  async ({ moment, event: [happen, takeBack, attempts] }) => {
    const { points } = await follow(conducting(script));
    const each = await Promise.all(
      points.map(async (name, index) => {
        const engine = conducting(script);
        engine.meanwhile(index + 1, moment, async (answer) => {
          await happen(engine);
          await engine.pass(15);
          answer();
          await engine.pass(60);
          await takeBack(engine);
        });
        await follow(engine);
        const { attempt } = engine.occurrence();
        const problems = [...engine.problems(), ...engine.failures.map(String)];
        if (!attempts.includes(attempt)) problems.push(`it is in the attempt ${attempt}`);
        return problems.map((problem) => `${index + 1}, ${name}: ${problem}`);
      }),
    );
    const found = each.flat();
    expect(points.length).toBeGreaterThan(50);
    expect(found).toEqual([]);
  },
);

test("a fall after each write, with the agent alive: another Controller goes on from there", async () => {
  const total = (await follow(conducting(script))).writes();
  expect(total).toBeGreaterThan(50);
  await Promise.all(
    Array.from({ length: total + 1 }, async (_, last) => {
      const engine = conducting(script);
      engine.fallAfter(last);
      await follow(engine);
      expect([...engine.problems(), ...engine.failures], `after ${last} writes`).toEqual([]);
      expect(engine.occurrence()).toMatchObject({ attempt: 1, result: { output: right } });
    }),
  );
});

test("the disk is full for some writes in a row, from each one on: it goes on as soon as there is space", async () => {
  const total = (await follow(conducting(script))).writes();
  const found: string[] = [];
  await Promise.all(
    Array.from({ length: total - 1 }, async (_, index) => {
      const after = index + 1;
      const engine = conducting(script);
      engine.fillDisk({ after, times: 2 });
      await follow(engine).catch((error: unknown) => found.push(`${after}: ${String(error)}`));
      found.push(...engine.problems().map((problem) => `${after}: ${problem}`));
      if (engine.occurrence().attempt !== 1) found.push(`${after}: it spent an attempt`);
    }),
  );
  expect(found).toEqual([]);
});

describe("a lie that the module cannot see, and who proves accuses it", () => {
  /** When the access of the first agent was just given. */
  const beforeAgent = "grant model mcp:logs";
  /** Nothing ends it, and the machine says that it is gone. */
  const hide: Act = async ({ machine }) => {
    for (const process of machine.processes.values())
      Object.assign(process, { isHidden: true, isDeaf: true, isStuck: true });
  };
  test.each<{ lie: string; at: string; tell: Act; accused: string }>([
    {
      lie: "an agent is gone, and it lives",
      at: "ready",
      tell: hide,
      accused: "two agents are alive",
    },
    {
      lie: "an agent is gone, and it still has its access",
      at: "ready",
      tell: hide,
      accused: "the access ends with the agent alive",
    },
    {
      lie: "nobody gave an order",
      at: beforeAgent,
      async tell({ interrupt, set, run }) {
        const before = run();
        await interrupt();
        set(before);
      },
      accused: "an agent is born after: interrupted",
    },
    {
      lie: "the sandbox is not gone",
      at: beforeAgent,
      async tell({ loseSandbox, set, run, situation }) {
        const before = run();
        await loseSandbox();
        set(before);
        situation.situations.set(before.sandbox!.resource!, { kind: "alive" });
      },
      accused: "an agent is born in a sandbox that is gone",
    },
    {
      lie: "a command stopped, and it goes on",
      at: "ready",
      async tell({ operation }) {
        operation.interrupt = async () => ({ kind: "stopped" });
      },
      accused: "an agent is born beside a command of another one",
    },
    {
      lie: "an access was given, and it was not",
      at: beforeAgent,
      tell: async ({ grants }) => grants.granted.clear(),
      accused: "an agent without its access",
    },
    {
      lie: "somebody attends the agent",
      at: beforeAgent,
      async tell({ controller }) {
        const { supervisors } = controller();
        const [attended] = supervisors.values();
        supervisors.clear();
        supervisors.get = () => attended;
      },
      accused: "an agent that the records do not know",
    },
    {
      lie: "nobody counted a message",
      at: "sessions",
      tell: async ({ kept }) => kept.counted.clear(),
      accused: "the messages that count",
    },
  ])("$lie", async ({ at, tell, accused }) => {
    const { points } = await follow(conducting(script));
    const engine = conducting(script);
    engine.meanwhile(points.indexOf(at) + 1, "answered", () => tell(engine));
    // Some keep it from ever getting to the end.
    await follow(engine).catch(() => undefined);
    expect(engine.problems().join("\n")).toContain(accused);
  });
});
