import type { Value } from "../../src/api/types.ts";
import type { Inspection } from "../../src/domain/judgement.ts";
import type { Run } from "../../src/domain/run.ts";
import type { AgentScript } from "../doubles/agent-script.ts";
import { nothing } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { verify } from "../domain/verify.ts";
import { flush } from "./ceasing.ts";
import { definition, preparing } from "./preparing.ts";

/** With this one, nothing is ever wrong with the form of the result. */
export const right: Value = { alerts: [], title: "A title", body: "A body", justification: "Why." };
const isRight = (output: Value | undefined) => JSON.stringify(output) === JSON.stringify(right);
/** What has to become of a delivery, after its inspection. `waits`: nobody could look at it yet. */
type Fate = "is right" | "comes back" | "is refused" | "waits";
/** The orders after which what an agent delivered does not count. */
const forbidding = ["interrupted", "ended", "the Installation stops"];

/** `r1` with the real use cases, conducted by hand, and who accuses what may never happen, from what is outside of the record. */
export function conducting(script: AgentScript, change: Partial<Run> = {}) {
  const place = preparing(change, nothing(), (turn) => {
    const { message, order: asked } = turn;
    const told = message.kind === "correct" ? message.text : message.context.returned;
    // What a Controller that fell had sent to a process that is over is heard by nobody.
    const isHeard = machine.processes.get(asked.invocation)?.isAlive === true;
    if (isHeard && last?.fate === "comes back" && !gone.has(last.sandbox) && !told)
      accusations.push("an agent does not hear why its result came back");
    return script(turn);
  });
  const { clock, machine, kept, commands, grants, situation, operation, engineering } = place;
  const accusations: string[] = [];
  /** The orders that were answered, and nobody took back. */
  const orders = new Set<string>();
  /** The sandboxes that Resources already said to be gone. */
  const gone = new Set<string>();

  /** What the last agent that finished delivered. */
  let delivered: Value | undefined;
  /** The sandbox of the agent that delivered last. */
  let deliveredIn = "";
  /** The last delivery that was inspected. */
  let last: { sandbox: string; number: number; answer: Inspection; fate: Fate } | undefined;
  /** The sandboxes whose code was refused. */
  const refused = new Set<string>();
  /** The activities with a result. */
  const accepted = new Set<string>();
  place.witness.turns = (end) => {
    delivered = end.kind === "delivered" ? end.output : undefined;
  };
  place.witness.inspects = ({ sandbox, delivery: number }, answer) => {
    const fates: Record<Inspection["kind"], Fate> = {
      acceptable: isRight(delivered) ? "is right" : "comes back",
      correctable: "comes back",
      "not-preserved": "waits",
      "integrity-lost": "is refused",
      "not-inspectable": "is refused",
    };
    const fate = fates[answer.kind];
    last = { sandbox, number, answer, fate };
    if (answer.kind === "integrity-lost") refused.add(sandbox);
  };
  function noteDelivery(before: Run | undefined, next: Run): void {
    const numberIn = (run?: Run) => run?.occurrences[0]?.delivery?.number;
    const number = numberIn(next);
    if (number !== undefined && number !== numberIn(before))
      deliveredIn = next.invocations.at(-1)!.sandbox;
  }
  const keep = kept.runs.set.bind(kept.runs);
  kept.runs.set = (id, next) => {
    const before = kept.runs.get(id);
    noteDelivery(before, next);
    for (const { position, result } of next.occurrences) {
      const known = before?.occurrences.find((each) => each.position === position);
      if (result === null || known?.result) continue;
      const facts: readonly (readonly [boolean, string])[] = [
        [isAnyAlive(), "a result is accepted with an agent alive"],
        [accepted.has(position), "a result is accepted twice"],
        ...[...orders].map(
          (order) => [forbidding.includes(order), `a result is accepted after: ${order}`] as const,
        ),
        [
          last?.answer.kind !== "acceptable" || last.number !== known?.delivery?.number,
          "a result is accepted, and what it left was not",
        ],
        [!isRight(result.output), "a result with a wrong form is accepted"],
      ];
      accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
      accepted.add(position);
    }
    return keep(id, next);
  };

  const isAnyAlive = () => [...machine.processes.values()].some(({ isAlive }) => isAlive);
  place.witness.creates = ({ invocation: id }, supervisors) => {
    const known = place.run().invocations.find((each) => each.id === id);
    const resource = place.run().sandbox!.resource!;
    const facts: readonly (readonly [boolean, string])[] = [
      [isAnyAlive(), "two agents are alive"],
      ...[...orders].map((order) => [true, `an agent is born after: ${order}`] as const),
      [gone.has(resource), "an agent is born in a sandbox that is gone"],
      [refused.has(resource), "an agent is born in a sandbox whose code was refused"],
      [isUnjudged(), "an agent is born over a delivery that waits"],
      [
        [...commands].some((command) => command.resource === resource),
        "an agent is born beside a command of another one",
      ],
      [known?.end !== null || !supervisors.has(id), "an agent that the records do not know"],
      [
        !known?.grants.length || known.grants.some((grant) => !grants.granted.has(grant)),
        "an agent without its access",
      ],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
  };
  place.witness.ends = (grant) => {
    const { id } = place.run().invocations.find(({ grants: own }) => own.includes(grant))!;
    if (machine.processes.get(id)?.isAlive)
      accusations.push("the access ends with the agent alive");
  };

  /** The sandbox of the last delivery is still there, and nobody said what is wrong with it. */
  function isUnjudged(): boolean {
    const { delivery } = place.occurrence();
    if (delivery?.output === undefined || gone.has(deliveredIn)) return false;
    return last?.number !== delivery.number || ["is right", "waits"].includes(last.fate);
  }

  let writes = endless();
  let controller = place.controller(writes);
  /** The objects with an operation in progress. */
  let running = new Map<string, { wasWoken: boolean }>();
  /** Until when each operation waits, by object. */
  let waits = new Map<string, number>();
  const failures: unknown[] = [];
  const hasFallen = () => writes.done >= writes.last;
  function wake(object?: string): void {
    const isMeant = (key: string) => object === undefined || key.startsWith(`${object} `);
    for (const key of waits.keys()) if (isMeant(key)) waits.delete(key);
    for (const [other, turn] of running) if (isMeant(`${other} `)) turn.wasWoken = true;
  }
  place.bell.wake = wake;

  /** Another Controller, over what the last one left. */
  async function restart() {
    writes = endless();
    controller = place.controller(writes);
    running = new Map();
    waits = new Map();
    accusations.push(...verify(definition.processes["standard"]!, place.run()));
    await controller.recover();
  }

  /** Begins everything that is due, as the loop does. */
  function look(): void {
    const { cease, accept, ...work } = controller;
    const parts = [cease, accept, work];
    const mine = running;
    const dueIn = (object: string) => parts.flatMap(({ plan }) => plan(object).due);
    for (const object of new Set(parts.flatMap(({ objects }) => objects()))) {
      if (mine.has(object)) continue;
      const operation = dueIn(object).find(
        ({ name }) => (waits.get(`${object} ${name}`) ?? 0) <= clock.elapsed(),
      );
      if (!operation) continue;
      const { name, mark } = operation;
      const turn = { wasWoken: false };
      mine.set(object, turn);
      const wait = (seconds: number) =>
        waits.set(`${object} ${name}`, clock.elapsed() + seconds * 1000);
      operation
        .run(new AbortController().signal)
        .then(
          (again) => {
            if (mine !== running || hasFallen()) return;
            if (again) wait(turn.wasWoken ? 1 : again.waitSeconds);
            // The loop looks at once.
            else if (dueIn(object).some((each) => each.name === name && each.mark === mark))
              failures.push(new Error(`${object}: ${name} ended, and ${mark} is still due`));
          },
          (error: unknown) => {
            // The next Controller does it again.
            if (mine !== running || hasFallen()) return;
            failures.push(error);
            wait(1);
          },
        )
        .finally(() => mine.delete(object));
    }
  }

  /** What stays without an answer, from the point with that number on. */
  let isHeld: () => boolean = () => false;
  let happens: (() => Promise<void>) | undefined;

  /** Whether something happened. */
  async function step(): Promise<boolean> {
    if (hasFallen()) await restart();
    const before = place.points.length;
    look();
    await flush();
    if (isHeld() && happens) {
      const act = happens;
      happens = undefined;
      await act();
    }
    return place.points.length > before;
  }
  /** The time passes, some seconds after others, until it is so. */
  async function until(isSo: () => boolean, { most = 1800, every = 1 } = {}): Promise<void> {
    for (let left = most; left > 0; left -= every) {
      // Without anything new twice, all of them wait for the time.
      for (let quiet = 0; quiet < 2; quiet++) {
        if (await step()) quiet = 0;
        if (isSo()) return;
      }
      await clock.advance(every * 1000);
    }
    throw new Error(`it is not so after ${most} s: ${JSON.stringify(place.run())}`);
  }
  const pass = (seconds: number) => {
    const end = clock.elapsed() + seconds * 1000;
    return until(() => clock.elapsed() >= end, { every: 15 });
  };

  /** Repeated by who gives it, if the Controller falls before it answers, or cannot record it. */
  async function order(give: () => Promise<unknown>): Promise<void> {
    try {
      await give();
    } catch (error) {
      if (hasFallen()) await restart();
      else if (!writes.full) throw error;
      await order(give);
    }
  }
  let version = 0;
  const setLevel = (level: Run["level"]["level"]) =>
    order(() => controller.runControl.setLevel({ run: "r1", version: ++version, level }));
  const tellInstallation = () => order(() => controller.installationChanges.changed());
  const setMinutes = (minutes: number) =>
    order(() =>
      controller.runReserve.set({
        run: "r1",
        version: ++version + 1,
        minutes,
        costMicroUsd: 20_000_000,
      }),
    );
  const isOver = () => place.run().invocations.every(({ endedAt }) => endedAt !== null);

  return {
    ...place,
    accusations,
    orders,
    failures,
    controller: () => controller,
    until,
    pass,
    restart,
    /** After that number of writes, the Controller falls. */
    fallAfter: (last: number) => void (writes.last = last),
    writes: () => writes.done,
    fillDisk: (full: { after: number; times: number }) => void (writes.full = full),
    /** That point does not go on until `act` ends: the question did not get there yet, or the answer did not come back. */
    meanwhile(
      point: number,
      moment: "asked" | "answered",
      act: (release: () => void) => Promise<void>,
    ) {
      const held = Promise.withResolvers<void>();
      let isReached = false;
      isHeld = () => isReached;
      happens = async () => {
        await act(() => held.resolve());
        held.resolve();
      };
      place.course.reached = async (...reached) => {
        if (reached[0] !== point || reached[1] !== moment) return;
        isReached = true;
        await held.promise;
      };
    },
    interrupt: async () => {
      await setLevel("interrupted");
      orders.add("interrupted");
    },
    end: async () => {
      await setLevel("ended");
      orders.add("ended");
    },
    suspend: async () => {
      orders.delete("interrupted");
      await setLevel("suspended");
      orders.add("suspended");
    },
    free: async () => {
      if (orders.has("ended")) return;
      orders.delete("interrupted");
      orders.delete("suspended");
      await setLevel("free");
    },
    stopInstallation: async () => {
      place.condition.isStopping = true;
      await tellInstallation();
      orders.add("the Installation stops");
    },
    startInstallation: async () => {
      orders.delete("the Installation stops");
      place.condition.isStopping = false;
      await tellInstallation();
    },
    endTime: async () => {
      await setMinutes(0);
      orders.add("no time is left");
    },
    /** With what resolves a stop, which no act does yet. */
    giveTime: async () => {
      orders.delete("no time is left");
      await setMinutes(180);
      place.set({ stops: [] });
      wake();
    },
    loseSandbox: async () => {
      const resource = place.run().sandbox?.resource;
      if (!resource) return;
      situation.situations.set(resource, { kind: "ceased" });
      operation.end(resource);
      engineering.gone.add(resource);
      await order(() =>
        controller.resourceChanges.changed({ owner: { type: "work", unit: "u1" } }),
      );
      gone.add(resource);
    },
    /** Engineering cannot look at what is in the sandbox. */
    silence: async () => {
      const resource = place.run().sandbox?.resource;
      if (resource) engineering.silent.add(resource);
    },
    /** With what asks again about a delivery, which no act does yet. */
    answerAgain: async () => {
      engineering.silent.clear();
      const { delivery, ...occurrence } = place.occurrence();
      if (delivery?.judgement?.kind !== "not-preserved") return;
      const asked = { ...delivery, number: delivery.number + 1, judgement: null };
      place.set({ stops: [], occurrences: [{ ...occurrence, delivery: asked }] });
      wake();
    },
    /** As who leaves it is going to do. */
    leaveSandbox: async () => {
      const { sandbox } = place.run();
      if (!sandbox?.isLost && !sandbox?.hasRefused) return;
      await until(isOver);
      place.set({ sandbox: null });
      wake();
    },
    isOver,
    /** What is wrong with what is left, also in the record. */
    problems(): readonly string[] {
      const run = place.run();
      const working = run.invocations.filter(({ endedAt }) => endedAt === null);
      const alive = [...machine.processes].filter(([, { isAlive }]) => isAlive).map(([id]) => id);
      const { costMicroUsd, unknownMessages } = run.occurrences[0]!.spent;
      const facts: readonly (readonly [unknown, unknown, string])[] = [
        [alive, working.map(({ id }) => id), "the agents that are alive"],
        [
          [...grants.granted].toSorted(),
          working.flatMap((each) => each.grants).toSorted(),
          "the accesses that are open",
        ],
        // Each message of the scripts costs the same.
        [costMicroUsd / 10_000 + unknownMessages, kept.counted.size, "the messages that count"],
        [[...controller.supervisors.keys()], working.map(({ id }) => id), "who attends them"],
        [verify(definition.processes["standard"]!, run), [], "the record"],
      ];
      return [
        ...accusations,
        ...(happens ? ["the test did not get to the point that it chose"] : []),
        ...facts
          .filter(([found, expected]) => JSON.stringify(found) !== JSON.stringify(expected))
          .map(([found, expected, what]) => `${what}: ${JSON.stringify([found, expected])}`),
      ];
    },
  };
}
export type Conducted = ReturnType<typeof conducting>;
