import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { Slots } from "@factory/resources/api/slots";
import { askingSlot, isContesting, type SlotAnswer, slotAnswered } from "../domain/work/contest.ts";
import type { Work } from "../domain/work/work.ts";
import { isDue } from "../domain/trouble.ts";
import type { Ask } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { standingOf } from "./standing.ts";
import { changeWork } from "./work-record.ts";

/** Who gets the next free slot: the first of the queue that may use it now. */
export function createContest(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly control: Pick<ReturnType<typeof createControl>, "decide" | "settle">;
  readonly operatingCondition: OperatingCondition;
  readonly resources: { readonly slots: Slots };
  readonly ask: Ask;
  readonly newId: () => string;
  readonly now: () => string;
}) {
  const { works, control, ask, newId } = deps;
  const { slots } = deps.resources;
  /** How many times somebody told that a slot may be free, and the mark of the last choice, since this start. */
  let told = 0;
  let done = "";

  /** Another one each time that a cycle ends, that somebody tells, and that a Work comes to wait for a slot, or stops. */
  const markOf = (): string =>
    JSON.stringify([deps.records.cycle().endedAt, told, works.contesting()]);

  /** With what is recorded now. null: it does not ask for a slot at this moment, or a damaged record hides whether it does. */
  function look(unit: string): Work | null {
    const found = works.find(unit);
    if (typeof found !== "object" || standingOf(deps, unit, found) === null) return null;
    const work = control.settle(unit);
    const { failed } = work;
    const isItsTime =
      !failed?.retryAt || isDue({ retryAt: failed.retryAt }, deps.now(), failed.since);
    return isContesting(work) && isItsTime ? work : null;
  }

  function record(unit: string, id: string, answer: SlotAnswer): void {
    const moment = { newId, now: deps.now() };
    // It may have stopped asking while Resources answered.
    changeWork(works, unit, (work) => slotAnswered(control.decide(unit, work), id, answer, moment));
  }

  /** One of them may have been granted without anybody knowing, and then it is not free for the first of the queue. */
  async function resolve(signal: AbortSignal): Promise<void> {
    for (const unit of works.contesting()) {
      // Almost none of them asked already, and to look at one reads its ticket too.
      const found = works.find(unit);
      const id = typeof found === "object" && found.slot !== null && look(unit)?.slot?.id;
      if (!id) continue;
      const answer = await ask(signal, `the slot ${id}`, () => slots.read({ id }));
      if (answer === undefined) return;
      record(unit, id, answer);
    }
  }

  async function choose(signal: AbortSignal): Promise<void> {
    for (const unit of works.contesting()) {
      const work = look(unit);
      if (work === null) continue;
      const id = work.slot?.id ?? newId();
      if (work.slot === null) works.update(unit, (current) => askingSlot(current, id));
      const request = { id, owner: { type: "work", unit } } as const;
      // Without an answer it throws: until somebody knows who got the slot, nobody else is asked about.
      const answer = await ask(signal, `the slot ${id} of the Work ${unit}`, () =>
        slots.request(request),
      );
      if (answer === undefined) return;
      record(unit, id, answer);
      // After one that got it, the queue is read again.
      if (answer.kind === "granted" || answer.kind === "unavailable") return;
    }
  }

  return {
    /** A slot may be free. */
    tell: (): void => void (told += 1),

    /** What names the choice that is still to be made, or null. */
    pending(): string | null {
      const mark = markOf();
      return mark === done ? null : mark;
    },

    async run(signal: AbortSignal): Promise<{ readonly waitSeconds: number } | undefined> {
      const mark = markOf();
      const { kind } = await deps.operatingCondition.check({ act: "start" });
      if (kind === "withheld") return { waitSeconds: 60 };
      await resolve(signal);
      await choose(signal);
      done = mark;
      return undefined;
    },
  };
}
