import { sampleStop } from "@factory/execution/api-test/run-events";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import type { Stop } from "@factory/execution/api/types";
import { textOf } from "@factory/shared/clock";
import { expect, type TestContext, vi } from "vitest";
import { cycleIn, ticketsIn } from "../../src/adapters/records.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import { knownRun, type Work } from "../../src/domain/work/work.ts";
import { idOf, label } from "../application/installation.ts";
import { steeringFor } from "./steering.ts";

const minute = 60_000;
/** An activity spent the 30 minutes that it had. */
const timeIsOver = { minutes: 30, costMicroUsd: 3_200_000 };
export const spent = { seconds: 1800, costMicroUsd: 3_200_000, unknownMessages: 0 };

/** The real module, with the loop on, and a slot for each ticket. What happens in the other modules is told by the test. */
export async function drivingFor(t: TestContext) {
  const place = await steeringFor(t);
  const { world, module, restart, cycle, clock, works, database, resources, execution } = place;
  const repository = world.create("acme/a", 1);
  resources.slots.limit = 9;
  place.entry.isOpen = true;
  const issueOf = (reference: string) =>
    world.issues.find(({ number }) => `#${number}` === reference)!;
  const workOf = (reference: string) => {
    const [{ unit, work }] = works.ofTicket(idOf(issueOf(reference))) as [
      ReturnType<typeof works.ofTicket>[number],
    ];
    return { unit, work: work as Work };
  };
  const cycles = cycleIn(database);
  /** A minute goes on, and with it another cycle. */
  const pass = async () => {
    const before = cycles.cycle().startedAt!;
    await clock.advance(minute);
    await place.recorded(() => {
      const { startedAt, endedAt } = cycles.cycle();
      expect(startedAt! > before && endedAt! >= startedAt!).toBe(true);
    });
  };
  /** Until `check` passes, a minute after another. In a slow machine, one that came too soon only lets more of them pass. */
  async function until(check: () => unknown) {
    for (let minutes = 0; minutes < 20; minutes += 1) {
      const isOver = await vi.waitFor(check, { interval: 1, timeout: 40 }).then(
        () => true,
        () => false,
      );
      if (isOver) return;
      await pass();
    }
    await check();
  }
  let events = 0;
  /** What Execution tells of the current run. */
  const head = (reference: string) => {
    const { unit, work } = workOf(reference);
    const { run } = work.currentRun!;
    return { unit, run, number: (events += 1), at: textOf(clock.now()) };
  };
  const startAgain = async () => {
    (await restart()).start();
    await pass();
  };
  (await restart()).start();
  await cycle();

  return {
    ...place,
    issueOf,
    workOf,
    until,
    head,
    startAgain,
    ticketFor: (reference: string) =>
      ticketsIn(database, clock).find(idOf(issueOf(reference))) as Ticket,
    /** Without the marker. */
    saidIn: (reference: string) =>
      issueOf(reference).comments.map(({ body }) => body.split("\n").slice(1).join("\n")),
    putLabel: async (...references: readonly string[]) => {
      for (const each of references) world.open(repository, Number(each.slice(1)), label);
      await pass();
    },
    isAtWork: (reference: string) =>
      expect(workOf(reference).work).toMatchObject({ start: null, shown: { code: "running" } }),
    /** The activity stops, its agent gives the slot back, and it goes on when somebody gives it more time. */
    spendTime: async (reference: string) => {
      const { stopActs, runSituation } = execution;
      const { run, unit } = head(reference);
      const stop = stopActs.stopRun(run, ["time-exhausted"]);
      const known = stopActs.runs.get(run)!;
      known.limits = { ...known.limits, minutes: timeIsOver.minutes };
      known.spent = timeIsOver;
      const sample = sampleStop("time-exhausted");
      const limits = { ...timeIsOver, costMicroUsd: 15_000_000 };
      const causes = sample.causes.map((cause) => ({ ...cause, spent, limits }));
      const opened = { ...sample, stop, causes };
      const keep = (stops: readonly Stop[]) =>
        void runSituation.kept.set(run, { ...sampleSituation, occurrences: [], stops, native: [] });
      keep([opened]);
      const allocation = knownRun(workOf(reference).work, run).allocation!;
      await module().runEvents.environmentReleased({ ...head(reference), allocation });
      await module().runEvents.stopOpened({ ...head(reference), stop: opened });
      const proceed = stopActs.proceed.bind(stopActs);
      stopActs.proceed = async (request) => {
        const answer = await proceed(request);
        const at = textOf(clock.now());
        if (answer.kind === "done" && request.stop === stop) {
          keep([]);
          await module().runEvents.stopResolved({ unit, run, number: (events += 1), at, stop });
        }
        return answer;
      };
    },
    /** The time goes on while somebody waits for the answer. */
    give: async (reference: string, text: string) => {
      const command = { id: `1-${text}`, author: "ana" };
      const ticket = `acme/a${reference}`;
      let isWaiting = true;
      const answer = module()
        .ticketCommands.give({ command, ticket, text })
        .finally(() => (isWaiting = false));
      while (isWaiting) await clock.advance(1000);
      return await answer;
    },
    /** What is true at the end: nothing is broken, and the folder has what the records mention, and nothing else. */
    expectWhole: async () => {
      const nothing = { failures: [], steps: [], effects: [], unreadable: [] };
      const list = async () =>
        expect(await module().steeringFailures.list()).toEqual({ kind: "read", ...nothing });
      // What did not answer in time goes through the next time.
      await until(list);
      place.expectSound();
      await place.expectFiles();
    },
  };
}
