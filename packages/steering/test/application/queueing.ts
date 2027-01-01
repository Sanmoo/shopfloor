import { expect } from "vitest";
import { knownRun, type Work } from "../../src/domain/work/work.ts";
import { spent } from "../runs.ts";
import { at, idOf, installation, label, minute } from "./installation.ts";

type Call = {
  readonly name: string;
  readonly request: Readonly<Record<string, unknown>>;
  readonly answer: { readonly kind: string };
};

/** The Works of these tickets, admitted in this order, and each of them waits for a slot. There is only one. */
export async function queueing(...numbers: readonly number[]) {
  const place = installation({ "acme/a": label });
  const { world, kept, resources, execution, engineering, clock, operatingCondition } = place;
  const repository = world.create("acme/a", 1);
  // The identities go in the other way: the order of the queue is not theirs.
  const issues = numbers.toReversed().map((number) => world.open(repository, number, label));
  const issueOf = (number: number) => issues.find((issue) => issue.number === number)!;
  /** Also after it ended. */
  const unitOf = (number: number) =>
    [...kept.works].find(([, { ticket }]) => ticket === idOf(issueOf(number)))![0];
  const workOf = (number: number) => kept.works.get(unitOf(number))!;

  /** What was asked of the other modules, with the answers. `before` and `after`: what happens around one of them. */
  const calls: Call[] = [];
  const during: {
    before: (name: string) => Promise<void>;
    after: (call: Call) => Promise<void>;
  } = { before: async () => {}, after: async () => {} };
  for (const [subject, names] of [
    [resources.slots, ["request", "read", "end"]],
    [engineering.workUnits, ["register"]],
    [execution.workRuns, ["implement"]],
    [execution.runControl, ["provideEnvironment", "setLevel"]],
    [operatingCondition, ["check"]],
  ] as const)
    for (const name of names) {
      const functions = subject as unknown as Record<string, (request: object) => Promise<object>>;
      const real = functions[name]!.bind(subject);
      functions[name] = async (request) => {
        await during.before(name);
        const call = { name, request, answer: await real(request) } as Call;
        if (name !== "check") calls.push(call);
        // Resources tells it before it answers.
        if (name === "end" && call.answer.kind === "ended") living.slotMayBeFree();
        await during.after(call);
        return call.answer;
      };
    }

  /** What the loop does until nothing is due. */
  async function rest(process: ReturnType<typeof place.create>) {
    for (let round = 0; round < 30; round += 1) {
      const done = [
        ...(await process.control()),
        ...(await process.evaluate()),
        ...(await process.contest()),
        ...(await process.start()),
        ...(await process.settle()),
      ];
      if (done.length === 0) return;
    }
    throw new Error("something is always due");
  }
  let living = place.create();
  const process = living;
  await process.look();
  await process.enter();
  await process.control();
  await process.evaluate();
  calls.length = 0;

  const { runs, final } = execution.workRuns;
  /** The runs that Execution has open, by the number of the ticket. */
  const open = () =>
    runs
      .entries()
      .flatMap(([run, { request }]) =>
        final.has(run) ? [] : numbers.filter((number) => unitOf(number) === request.unit),
      )
      .toArray();
  return {
    ...place,
    /** Another Controller, over the same records. */
    create: () => (living = place.create()),
    process,
    issueOf,
    unitOf,
    workOf,
    calls,
    during,
    rest,
    open,
    /** What was asked for with this name, by the number of the ticket, and the answers. */
    asked: (name: string) =>
      calls
        .filter((call) => call.name === name)
        .map(({ request, answer }) => {
          const unit = request["unit"] ?? (request["owner"] as { unit: string } | undefined)?.unit;
          return [numbers.find((number) => unitOf(number) === unit), answer.kind];
        }),
    /** The next cycle. */
    pass: async (who = process) => {
      await clock.advance(minute);
      await who.look();
    },
    /** From outside the work loop. */
    change: (number: number, step: (work: Work) => Work) =>
      void kept.works.set(unitOf(number), step(workOf(number))),
    /** The run of this ticket gets to its end, and everybody hears of it. Without the conclusion, another one is due. */
    endRun: async (number: number, who = process, isConcluded = false) => {
      const unit = unitOf(number);
      const { run } = workOf(number).runs.at(-1)!;
      final.add(run);
      const last = { unit, run, number: 9, at: at("10:00:00"), spent };
      const end = { outcome: "complete", show: [] } as const;
      if (isConcluded) await who.runEndings.concluded({ ...last, end });
      else await who.runEndings.ended({ ...last, retained: null });
    },
    /** Who holds a slot, as the Works say. */
    slotsOf: (number: number) => {
      const work = workOf(number);
      const { currentRun, slot, start } = work;
      const ofRun = currentRun && knownRun(work, currentRun.run).allocation;
      return [slot?.id, start?.allocation, ofRun].filter((id) => id !== undefined && id !== null);
    },
    /** No slot is held for nobody: each one is of one Work only, and the others are over. */
    expectOwned: async () => {
      const asks = calls.filter(({ name }) => name === "request");
      for (const id of new Set(asks.map(({ request }) => String(request["id"])))) {
        const { kind } = await resources.slots.read({ id });
        const owners = numbers.filter((number) => {
          const work = workOf(number);
          const ofRuns = work.runs.map(({ allocation }) => allocation);
          return [work.slot?.id, work.start?.allocation, ...ofRuns].includes(id);
        });
        if (kind === "granted") expect(owners).toHaveLength(1);
      }
    },
  };
}
export type Queueing = Awaited<ReturnType<typeof queueing>>;
