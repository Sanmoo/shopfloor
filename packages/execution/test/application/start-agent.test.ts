import type { DefinitionVersion } from "@factory/definition/api/types";
import { describe, expect, test } from "vitest";
import type { Profile } from "../../src/domain/process.ts";
import type { Run } from "../../src/domain/run.ts";
import { modelKey } from "../doubles/records.ts";
import { delegation, invocation, occurrence, profile, sandbox } from "../invocation.ts";
import { definition, type Place, start } from "./preparing.ts";
import { bash, type Started, starting } from "./starting.ts";

const later = "2026-12-30T12:00:00.000Z";
const other: Profile = { ...profile, name: "other", model: "claude-haiku-5-5" };
const nextVersion: DefinitionVersion = `acme/factory-definition@${"2".repeat(40)}`;

const inSandbox = [
  "prepare 2 sb1",
  "assemble r1/0",
  "put 0 r1",
  `put skills-builder ${definition.version}`,
];
const asks = ["authorization", "start"];

describe("an agent gets to work", () => {
  test("everything is asked again, the invocation is recorded, and only then its access and its process", async () => {
    const place = await starting();
    const known: Record<string, unknown> = {};
    place.during.set("folder", () => {
      known["folder"] = place.last();
    });
    place.during.set("grant model mcp:logs", () => {
      known["access"] = place.last();
    });
    expect(await place.look()).toBeUndefined();
    expect(place.calls).toEqual([...asks, ...inSandbox, ...asks, "folder", "grant model mcp:logs"]);
    const { id, grants } = place.last();
    const recorded = {
      id,
      position: "0",
      attempt: 2,
      sandbox: "sb1",
      profile,
      beganAt: start,
      process: null,
      turns: [],
      end: null,
    };
    expect(known["folder"]).toMatchObject({ ...recorded, grants: [] });
    expect(known["access"]).toMatchObject({ ...recorded, grants });
    expect(place.last()).toMatchObject({
      process: { boot: "b1", processes: [{ startedAt: "1" }] },
      turns: [{ from: start, to: start }],
      end: null,
    });
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      queue: { index: 0, tried: [] },
      delay: null,
      delivery: { number: 1, output: { alerts: [] } },
    });
    expect(place.alarms.waiting).toBe(0);
    // It waits for the judgement, alive.
    expect(place.machine.processes.get(id)!.isAlive).toBe(true);
    expect(await place.look()).toBeNull();
    expect(place.objects()).toEqual([]);
  });

  test("with what the Definition, the Installation and Resources gave", async () => {
    const place = await starting();
    await place.look();
    const { id, grants } = place.last();
    const offered = { profile, credential: "/credentials/claude", unavailable: null };
    const [{ order, message }] = place.heard as [Started["heard"][number]];
    expect(order).toEqual({
      invocation: id,
      run: "r1",
      agent: {
        name: "builder",
        systemPrompt: null,
        tools: definition.agents["builder"]!.tools,
        skills: ["/workspace/inputs/skills-builder"],
        mcp: [
          {
            name: "logs",
            url: "https://mcp.logs.example/mcp",
            token: "/credentials/logs-mcp",
            tools: ["search_logs"],
          },
        ],
      },
      profile: offered,
      delegates: [
        {
          name: "spec-reviewer",
          description: "Confere a Mudança contra o Ticket.",
          systemPrompt: null,
          tools: ["read", "bash", "readTracker"],
          skills: [],
          mcp: [],
          queue: [offered],
        },
      ],
      result: expect.objectContaining({
        alerts: { type: "alerts", presence: "required" },
      }) as object,
      hasPullRequest: false,
      retries: 5,
      views: [
        { from: `${id}:copies-0`, at: "/workspace/checkout" },
        { from: `${id}:builder`, at: "/workspace/inputs/skills-builder" },
      ],
      workingDirectory: "/workspace/checkout",
      toolOutputs: `/workspace/tool-outputs/${id}`,
      session: null,
    });
    expect(message).toEqual({
      kind: "begin",
      prompt: definition.prompts["build"],
      context: {
        kind: "first",
        code: [{ repository: "acme/shop", path: "/workspace/checkout", commit: "c1" }],
        inputs: "/workspace/inputs/0",
        recovery: [],
        unanswered: [],
        interrupted: [],
        returned: null,
      },
    });
    expect(place.granting).toEqual([
      {
        id: grants[0],
        owner: { type: "work", unit: "u1" },
        items: [
          { name: "model", purpose: "model", reference: "claude", destination: "claude-bridge" },
          { name: "mcp:logs", purpose: "mcp", reference: "logs-mcp", destination: "logs" },
        ],
        restrictions: [],
      },
    ]);
  });
});

test.each([
  ["without a change, there is no pull request", null, false],
  [
    "the change already has one",
    { startCommit: "c1", base: "main", currentCommit: "c2", hasPullRequest: true },
    true,
  ],
])("%s", async (_name, change, hasPullRequest) => {
  const place = await starting();
  const prepare = place.engineering.prepare.bind(place.engineering);
  place.engineering.prepare = async (request) => {
    const answer = await prepare(request);
    return answer.kind === "ready" ? { ...answer, change } : answer;
  };
  await place.look();
  expect(place.heard[0]!.order.hasPullRequest).toBe(hasPullRequest);
});

/** Of an activity without any environment yet. */
const beforeEnvironment: Partial<Run> = {
  sandbox: null,
  allocation: null,
  occurrences: [occurrence({ attempt: 0, isAttemptOpen: false, queue: null })],
};

describe("the models", () => {
  const exhaust = ({ kept }: Place, model: Profile, until = later) =>
    void kept.quotas.set(modelKey(model), { failedAt: start, until });

  test("without quota: nothing is asked for, nothing stops, and it goes on when the model comes back", async () => {
    const place = await starting(beforeEnvironment);
    exhaust(place, profile);
    expect(await place.look()).toBe(60);
    expect(place.run()).toMatchObject({ need: null, stops: [] });
    expect(place.occurrence()).toMatchObject({
      attempt: 0,
      delay: {
        reason: {
          code: "model-quota",
          text: "A cota de claude-opus-5-5 acabou. A Factory continua sozinha às 2026-12-30 12:00 UTC.",
        },
      },
    });
    await place.clock.advance(2 * 60 * 60_000 + 1000);
    await place.look();
    expect(place.run().need).not.toBeNull();
  });

  test("the first without quota is skipped, and the next one works", async () => {
    const place = await starting();
    place.modelQueue.queues = { builder: [profile, other], "spec-reviewer": [profile] };
    exhaust(place, profile);
    await place.look();
    expect(place.last().profile).toEqual(other);
    expect(place.heard[0]!.order.profile.profile).toEqual(other);
    expect(place.occurrence().queue).toMatchObject({ index: 1, tried: [] });
  });

  test("one that failed before does not come back, and the ones that failed are still known", async () => {
    const place = await starting();
    place.modelQueue.queues = { builder: [other, profile], "spec-reviewer": [profile] };
    const queue = await place.modelQueue.current({ agent: "builder" });
    if (queue.kind !== "offered") throw new Error("the test offers it");
    const tried = [{ model: other.model, reason: { code: "credits", text: "sem crédito" } }];
    place.set({ occurrences: [occurrence({ queue: { id: queue.id, index: 1, tried } })] });
    await place.look();
    expect(place.last().profile).toEqual(profile);
    expect(place.occurrence().queue).toEqual({ id: queue.id, index: 1, tried });
  });

  test("none has quota: the first one to have it back says until when", async () => {
    const place = await starting(beforeEnvironment);
    place.modelQueue.queues = { builder: [profile, other], "spec-reviewer": [profile] };
    exhaust(place, profile);
    exhaust(place, other, "2026-12-30T11:00:00.000Z");
    await place.look();
    expect(place.occurrence().delay!.reason.text).toContain("claude-haiku-5-5 acabou");
    place.kept.quotas.clear();
    exhaust(place, profile, "2026-12-30T10:30:00.000Z");
    exhaust(place, other, "2026-12-30T11:00:00.000Z");
    await place.look();
    expect(place.occurrence().delay!.reason.text).toContain("claude-opus-5-5 acabou");
  });

  const unknown = {
    code: "unknown",
    text: "falhou por um motivo que a Factory não reconhece: confira o login e o nome do modelo",
  };
  test("one that this Release does not know counts as a failure, and the next one works", async () => {
    const place = await starting();
    place.modelQueue.queues = { builder: [other, profile], "spec-reviewer": [profile] };
    place.unknownModels.add(other.model);
    await place.look();
    expect(place.last().profile).toEqual(profile);
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      queue: { index: 1, tried: [{ model: other.model, reason: unknown }] },
    });
  });

  test("no other one is left: the activity stops, without an attempt", async () => {
    const place = await starting(beforeEnvironment);
    place.unknownModels.add(profile.model);
    expect(await place.look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      need: null,
      occurrences: [{ attempt: 0 }],
      stops: [
        {
          position: "0",
          causes: [
            { code: "queue-exhausted", profiles: [{ model: profile.model, reason: unknown }] },
          ],
        },
      ],
    });
  });

  test.each([
    ["the time passes", [other], 2 * 60 * 60_000 + 1000],
    ["it gets another model", [other, profile], 0],
  ])(
    "the quota ended for an agent that it called: it waits until %s",
    async (_name, queue, pass) => {
      const end = { at: start, cause: "delegate-quota", agent: "spec-reviewer" } as const;
      const over = { end, goneAt: start, endedAt: start, commands: "stopped" } as const;
      const place = await starting({
        invocations: [
          invocation({
            ...over,
            delegations: [delegation({ outcome: "interrupted", agent: "spec-reviewer" })],
          }),
        ],
      });
      place.modelQueue.queues = { builder: [profile], "spec-reviewer": [other] };
      exhaust(place, other);
      expect(await place.look()).toBe(60);
      expect(place.occurrence().delay!.reason.text).toContain(other.model);
      expect(place.run().invocations).toHaveLength(1);
      // It has another model now, or this one again.
      place.modelQueue.queues = { builder: [profile], "spec-reviewer": queue };
      await place.clock.advance(pass);
      await place.look();
      expect(place.context()).toMatchObject({ interrupted: [{ agent: "spec-reviewer" }] });
    },
  );
});

describe("without balance, nothing begins", () => {
  const spent = { seconds: 90 * 60, costMicroUsd: 12_500_000, unknownMessages: 0 };
  test.each([
    ["the time of the activity", { spent: { ...spent, costMicroUsd: 0 } }, {}, ["time-exhausted"]],
    ["its cost", { spent: { ...spent, seconds: 0 } }, {}, ["cost-exhausted"]],
    ["both", { spent }, {}, ["time-exhausted", "cost-exhausted"]],
    ["the reserve of time", {}, { minutes: 0 }, ["reserve-exhausted"]],
    ["the reserve of cost", {}, { costMicroUsd: 0 }, ["reserve-exhausted"]],
  ])("%s", async (_name, change, reserve, codes) => {
    const [first] = beforeEnvironment.occurrences!;
    const place = await starting({
      ...beforeEnvironment,
      occurrences: [{ ...first!, ...change }],
      reserve: { version: 1, minutes: 180, costMicroUsd: 20_000_000, ...reserve },
    });
    expect(await place.look()).toBeUndefined();
    const { stops, need } = place.run();
    expect(stops).toMatchObject([
      { position: "minutes" in reserve || "costMicroUsd" in reserve ? null : "0" },
    ]);
    expect(stops[0]!.causes.map(({ code }) => code)).toEqual(codes);
    expect(need).toBeNull();
    expect(await place.look()).toBeNull();
  });
});

test("the reserve ended, with the sandbox half prepared: nothing more goes to it", async () => {
  const reserve = { version: 2, minutes: 0, costMicroUsd: 20_000_000 };
  const place = await starting({ reserve });
  expect(await place.look()).toBeUndefined();
  expect(place.calls).toEqual(asks);
  expect(place.run().stops).toMatchObject([{ causes: [{ code: "reserve-exhausted" }] }]);
});

describe("what changed while the sandbox was prepared is seen before the agent", () => {
  test.each<{ name: string; change: (place: Started) => void; code: string }>([
    {
      name: "the requester says no",
      change: ({ authorization }) => {
        const reason = { code: "held", text: "o Trabalho está suspenso" };
        authorization.units.set("u1", { run: "r1", answer: { kind: "no", reason } });
      },
      code: "authorization-denied",
    },
    {
      name: "the Installation stops",
      change: ({ condition }) => void (condition.isStopping = true),
      code: "operating-condition",
    },
    {
      name: "the model has no quota",
      change: ({ kept }) =>
        void kept.quotas.set(modelKey(profile), { failedAt: start, until: later }),
      code: "model-quota",
    },
    {
      name: "the copy of the applied Definition is damaged, and its restrictions with it",
      change: ({ definitionContent }) => {
        definitionContent.keep({ ...definition, version: nextVersion });
        definitionContent.apply(nextVersion);
        definitionContent.applied = async () => ({ kind: "applied", version: nextVersion });
        definitionContent.damage(nextVersion);
      },
      code: "definition-unavailable",
    },
    {
      name: "no Definition is applied",
      change: ({ definitionContent }) =>
        void (definitionContent.applied = async () => ({ kind: "nothing-applied" })),
      code: "definition-unavailable",
    },
  ])("$name", async ({ change, code }) => {
    const place = await starting();
    place.during.set(inSandbox.at(-1)!, () => change(place));
    expect(await place.look()).toBe(60);
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      delay: { reason: { code } },
      inputs: { sandbox: "sb1" },
    });
    expect(place.run()).toMatchObject({ invocations: [], stops: [] });
  });

  test("the sandbox stops answering while the copies are put together: no agent goes to it", async () => {
    const place = await starting();
    const silent = () => place.set({ sandbox: sandbox({ isSilent: true }) });
    place.during.set("settings", silent);
    expect(await place.look()).toBe(60);
    expect(place.run().invocations).toEqual([]);
    expect(place.occurrence().delay?.reason.code).toBe("sandbox-silent");
  });

  test.each([
    ["after the models", "settings"],
    ["between the model of the agent and the ones that it calls", "queue of spec-reviewer"],
  ])("another Definition is applied %s: only its models work", async (_name, point) => {
    const place = await starting();
    const apply = () => {
      place.during.clear();
      place.definitionContent.keep({ ...definition, version: nextVersion });
      place.definitionContent.apply(nextVersion);
      place.modelQueue.queues = { builder: [other], "spec-reviewer": [other] };
    };
    // Everything before this is asked again.
    place.during.set(inSandbox.at(-1)!, () => void place.during.set(point, apply));
    await place.look();
    expect(place.machine.processes.size).toBe(0);
    await place.cease();
    await place.look();
    expect(place.heard.map(({ order }) => order.profile.profile)).toEqual([other]);
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true });
  });

  test("the same reason stays, with its instant, until an agent begins", async () => {
    const place = await starting();
    const applied = place.definitionContent.applied.bind(place.definitionContent);
    place.definitionContent.applied = async () => ({ kind: "nothing-applied" });
    await place.look();
    await place.clock.advance(60_000);
    await place.look();
    expect(place.occurrence().delay).toMatchObject({ since: start });
    place.definitionContent.applied = applied;
    await place.look();
    expect(place.occurrence()).toMatchObject({ delay: null, delivery: { number: 1 } });
  });

  test("without a Configuration there is no activity: it is a defect", async () => {
    const place = await starting();
    place.harnessSettings.values = null;
    await expect(place.look()).rejects.toThrow("there is no Configuration");
    expect(place.run().invocations).toEqual([]);
  });
});

describe("the last look, right before the process exists", () => {
  const access = "grant model mcp:logs";
  test.each<{ name: string; order: (place: Started) => Promise<unknown>; code?: string }>([
    {
      name: "suspended",
      order: ({ runControl }) => runControl.setLevel({ run: "r1", version: 1, level: "suspended" }),
      code: "level",
    },
    {
      name: "interrupted",
      order: ({ runControl }) =>
        runControl.setLevel({ run: "r1", version: 1, level: "interrupted" }),
      code: "level",
    },
    {
      name: "the Installation stops",
      order: ({ condition, installationChanges }) => {
        condition.isStopping = true;
        return installationChanges.changed();
      },
      code: "operating-condition",
    },
    {
      name: "the sandbox does not answer",
      order: ({ situation, resourceChanges }) => {
        situation.situations.set("sb1", { kind: "verifying" });
        return resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
      },
      code: "sandbox-silent",
    },
    {
      name: "another Definition is applied",
      order: async ({ definitionContent }) => {
        definitionContent.keep({ ...definition, version: nextVersion });
        definitionContent.apply(nextVersion);
      },
    },
  ])("$name: no agent begins, and the attempt goes on", async ({ order, code }) => {
    const place = await starting();
    place.during.set(access, async () => {
      place.during.clear();
      await order(place);
    });
    expect(await place.look()).toBeUndefined();
    expect(place.machine.processes.size).toBe(0);
    expect(place.last().end).not.toBeNull();
    await place.cease();
    expect(place.last()).toMatchObject({ endedAt: start, commands: "stopped", turns: [] });
    expect([...place.grants.granted]).toEqual([]);
    expect(place.run().stops).toEqual([]);
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true });
    // With the new Definition, the next one goes at once.
    expect(await place.look()).toBe(code && 60);
    expect(place.occurrence().delay?.reason.code).toBe(code);
    expect(place.machine.processes.size).toBe(code ? 0 : 1);
  });

  test.each([
    ["interrupted", ["interrupted"]],
    ["interrupted, and let go on at once", ["interrupted", "free"]],
  ] as const)("%s, before anything is asked for: it asks for no access", async (_name, levels) => {
    const place = await starting();
    place.during.set("folder", async () => {
      for (const [index, level] of levels.entries())
        await place.runControl.setLevel({ run: "r1", version: index + 1, level });
    });
    expect(await place.look()).toBeUndefined();
    expect(place.last()).toMatchObject({ grants: [], end: { cause: "level" } });
    expect(place.granting).toEqual([]);
  });

  test("the reserve ends: it stops, and no agent begins", async () => {
    const place = await starting();
    const reserve = { run: "r1", version: 2, minutes: 0, costMicroUsd: 1 };
    place.during.set(access, async () => {
      await place.runReserve.set(reserve);
    });
    await place.look();
    expect(place.machine.processes.size).toBe(0);
    expect(place.last().end).toMatchObject({ cause: "not-started", failsAttempt: false });
    expect(place.run().stops).toMatchObject([{ causes: [{ code: "reserve-exhausted" }] }]);
  });

  test("the sandbox is gone: the attempt fails once", async () => {
    const place = await starting();
    place.during.set(access, async () => {
      place.situation.situations.set("sb1", { kind: "ceased" });
      await place.resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
    });
    await place.look();
    expect(place.machine.processes.size).toBe(0);
    await place.cease();
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: false });
    expect(await place.look()).toBeNull();
  });
});

describe("an agent that does not open", () => {
  test("it says why: only the log hears it, and the attempt fails", async () => {
    const place = await starting();
    place.machine.opening.of = () => "a word with the login";
    await place.look();
    expect(place.log).toEqual([
      { code: "agent-not-started", invocation: place.last().id, text: "a word with the login" },
    ]);
    expect(JSON.stringify([...place.kept.runs])).not.toContain("a word");
    await place.cease();
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: false });
    place.machine.opening.of = () => "at once";
    await place.look();
    expect(place.occurrence()).toMatchObject({ attempt: 3, delivery: { number: 1 } });
  });

  test("it says nothing for 2 minutes: it is killed, the attempt fails once, and the last one stops", async () => {
    const place = await starting({ occurrences: [occurrence({ attempt: 3, queue: null })] });
    place.machine.opening.of = () => "never";
    let isOver = false;
    const looking = place.look().then(() => (isOver = true));
    await place.reach(() => place.machine.processes.size === 1);
    await place.clock.advance(119_000);
    expect(isOver).toBe(false);
    expect(place.last().end).toBeNull();
    await place.clock.advance(1000);
    await looking;
    expect(place.last().end).toMatchObject({ cause: "not-started", failsAttempt: true });
    await place.cease();
    expect([...place.machine.processes.values()].map(({ isAlive }) => isAlive)).toEqual([false]);
    expect(place.last()).toMatchObject({ commands: "stopped", turns: [] });
    expect(place.occurrence().spent.seconds).toBe(0);
    expect(place.run().stops).toMatchObject([
      {
        causes: [
          {
            code: "attempts-exhausted",
            fact: { code: "agent-not-started", text: "O agente não chegou a começar." },
            attempts: { used: 3, limit: 3 },
          },
        ],
      },
    ]);
  });

  test("the team interrupts while it opens: it hears nothing, and the attempt goes on", async () => {
    const place = await starting();
    place.machine.opening.of = () => "never";
    const looking = place.look();
    await place.reach(() => place.machine.processes.size === 1);
    await place.runControl.setLevel({ run: "r1", version: 1, level: "interrupted" });
    await place.cease();
    await looking;
    expect(place.heard).toEqual([]);
    expect(place.last()).toMatchObject({ end: { cause: "level" }, commands: "stopped" });
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true });
  });

  test("the disk fails as it is created: a defect, which spends no attempt", async () => {
    const place = await starting();
    place.machine.opening.of = () => {
      throw new Error("ENOSPC");
    };
    await expect(place.look()).rejects.toThrow("ENOSPC");
    expect(place.last().end).toMatchObject({ cause: "internal-failure" });
    place.machine.opening.of = () => "at once";
    await place.cease();
    await place.look();
    expect(place.run().invocations).toHaveLength(2);
    expect(place.occurrence()).toMatchObject({ attempt: 2, delivery: { number: 1 } });
  });

  test("the disk is full as it begins: nobody attends what does not exist, and the next one works", async () => {
    const place = await starting();
    const { runs } = place.kept;
    const set = runs.set.bind(runs);
    runs.set = (id, run) => {
      if (run.invocations.length === 0) return set(id, run);
      runs.set = set;
      throw new Error("ENOSPC");
    };
    await expect(place.look()).rejects.toThrow("ENOSPC");
    expect(place.supervisors.size).toBe(0);
    await place.look();
    expect(place.occurrence()).toMatchObject({ attempt: 2, delivery: { number: 1 } });
  });

  test("the defect cannot be recorded either: both are told, and the next one works when the disk is back", async () => {
    const place = await starting();
    place.during.set("grant model mcp:logs", () => {
      place.during.clear();
      place.kept.damaged.add("r1");
    });
    await expect(place.look()).rejects.toBeInstanceOf(SuppressedError);
    place.kept.damaged.clear();
    expect(place.last().end).toBeNull();
    await place.cease();
    expect(place.last()).toMatchObject({
      end: { cause: "internal-failure" },
      endedAt: start,
      commands: "stopped",
    });
    await place.look();
    expect(place.occurrence()).toMatchObject({ attempt: 2, delivery: { number: 1 } });
  });
});

test.each(["folder", "grant model mcp:logs", "ready"])(
  "the Controller stops while the %s is waited for: the work ends, and the next start does the rest",
  async (point) => {
    const place = await starting();
    const stop = new AbortController();
    const held = Promise.withResolvers<void>();
    let isReached = false;
    place.machine.opening.of = () => "never";
    place.during.set(point, async () => {
      isReached = true;
      await held.promise;
    });
    const looking = place.look(stop.signal);
    await place.reach(() => isReached || place.machine.processes.size === 1);
    const before = place.last();
    stop.abort();
    held.resolve();
    expect(await looking).toBeUndefined();
    expect(place.last()).toEqual(before);
    expect(before.end).toBeNull();
  },
);

test("another Definition in the middle: only the models, the retries and the restrictions change", async () => {
  const place = await starting({}, [bash]);
  const [step, ...steps] = definition.processes["standard"]!.entries.implement;
  if (step?.kind !== "agent") throw new Error("the first step has an agent");
  const { builder, "spec-reviewer": reviewer } = definition.agents;
  place.definitionContent.keep({
    ...definition,
    version: nextVersion,
    prompts: { build: "Another prompt.", system: "Another system." },
    agents: {
      builder: { ...builder!, systemPrompt: "system", tools: ["read"] },
      "spec-reviewer": reviewer!,
    },
    targets: {
      ...definition.targets,
      shop: {
        ...definition.targets["shop"]!,
        allowedDestinations: ["claude-bridge", "mcp:logs", "public-web"],
      },
    },
    processes: {
      standard: {
        ...definition.processes["standard"]!,
        entries: {
          implement: [
            { ...step, limits: { attempts: 1, minutes: 1, costMicroUsd: 1 }, result: {} },
            ...steps,
          ],
        },
      },
    },
  });
  const { working } = await place.work();
  await place.runControl.setLevel({ run: "r1", version: 1, level: "interrupted" });
  await place.cease();
  await working;
  place.definitionContent.apply(nextVersion);
  place.modelQueue.queues = { builder: [other], "spec-reviewer": [other] };
  place.harnessSettings.values = { piRetries: 2, simultaneousDelegations: 1 };
  await place.runControl.setLevel({ run: "r1", version: 2, level: "free" });
  const { working: again } = await place.work();
  const [first, second] = place.heard.map(({ order }) => order);
  const { views, invocation: id, toolOutputs, session, ...kept } = second!;
  const [offered] = second!.delegates[0]!.queue;
  expect(kept).toEqual({
    run: "r1",
    agent: first!.agent,
    profile: { ...first!.profile, profile: other },
    delegates: [{ ...first!.delegates[0], queue: [offered] }],
    result: first!.result,
    hasPullRequest: first!.hasPullRequest,
    retries: 2,
    workingDirectory: first!.workingDirectory,
  });
  expect(offered!.profile).toEqual(other);
  expect(views).toHaveLength(2);
  expect(toolOutputs).toContain(id);
  expect(session).not.toBeNull();
  expect(place.occurrence().limits).toEqual({
    attempts: 3,
    minutes: 90,
    costMicroUsd: 12_500_000,
  });
  expect(place.granting.map(({ restrictions }) => restrictions)).toEqual([
    [],
    [["claude-bridge", "mcp:logs", "public-web"]],
  ]);
  place.machine.processes.get(id)!.isAlive = false;
  place.machine.processes.get(id)!.died.resolve();
  await again;
});
