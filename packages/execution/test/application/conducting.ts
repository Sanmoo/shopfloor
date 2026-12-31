import type { Run } from "../../src/domain/run.ts";
import type { AgentScript } from "../doubles/agent-script.ts";
import { nothing } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { verify } from "../domain/verify.ts";
import { flush } from "./ceasing.ts";
import { definition, preparing } from "./preparing.ts";

/** `r1` with the real use cases, conducted by hand, and who accuses what may never happen, from what is outside of the record. */
export function conducting(script: AgentScript, change: Partial<Run> = {}) {
  const place = preparing(change, nothing(), script);
  const { clock, machine, kept, commands, grants, situation, operation } = place;
  const accusations: string[] = [];
  /** The orders that were answered, and nobody took back. */
  const orders = new Set<string>();
  /** The sandboxes that Resources already said to be gone. */
  const gone = new Set<string>();

  const isAnyAlive = () => [...machine.processes.values()].some(({ isAlive }) => isAlive);
  place.witness.creates = ({ invocation: id }, supervisors) => {
    const known = place.run().invocations.find((each) => each.id === id);
    const resource = place.run().sandbox!.resource!;
    const facts: readonly (readonly [boolean, string])[] = [
      [isAnyAlive(), "two agents are alive"],
      ...[...orders].map((order) => [true, `an agent is born after: ${order}`] as const),
      [gone.has(resource), "an agent is born in a sandbox that is gone"],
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

  let writes = endless();
  let controller = place.controller(writes);
  let running = new Set<string>();
  /** Until when each object waits. */
  let waits = new Map<string, number>();
  const failures: unknown[] = [];
  const hasFallen = () => writes.done >= writes.last;
  const wake = (object?: string) => (object === undefined ? waits.clear() : waits.delete(object));
  place.bell.wake = wake;

  /** Another Controller, over what the last one left. */
  async function restart() {
    writes = endless();
    controller = place.controller(writes);
    running = new Set();
    waits = new Map();
    await controller.recover();
  }

  /** Begins everything that is due, as the loop does. */
  function look(): void {
    const { cease, ...work } = controller;
    const mine = running;
    for (const object of [...cease.objects(), ...work.objects()]) {
      if (mine.has(object) || (waits.get(object) ?? 0) > clock.elapsed()) continue;
      const [operation] = [...cease.plan(object).due, ...work.plan(object).due];
      if (!operation) continue;
      mine.add(object);
      const wait = (seconds: number) => waits.set(object, clock.elapsed() + seconds * 1000);
      operation
        .run(new AbortController().signal)
        .then(
          (again) => again && mine === running && wait(again.waitSeconds),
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
    free: async () => {
      if (orders.has("ended")) return;
      orders.delete("interrupted");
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
      await order(() =>
        controller.resourceChanges.changed({ owner: { type: "work", unit: "u1" } }),
      );
      gone.add(resource);
    },
    /** As who leaves it is going to do. */
    leaveSandbox: async () => {
      if (!place.run().sandbox?.isLost) return;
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
