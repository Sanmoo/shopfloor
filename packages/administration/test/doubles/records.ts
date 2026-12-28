import type {
  Answer,
  Conflict,
  Configurations,
  Controls,
  Receipt,
  TechnicalRecord,
  TechnicalRecords,
} from "../../src/application/ports.ts";
import type { Revision } from "../../src/domain/configuration.ts";
import type { Control } from "../../src/domain/control.ts";
import { reach, type Writes } from "./writes.ts";

export const neverStarted: Control = {
  stop: "running",
  stopChange: null,
  stoppingAt: null,
  confirmedAt: null,
  startedAt: null,
  epoch: 1,
};

/** A small database. `changes`: the number of the last change. `noted`: the last one that each participant answered.
 *  `failures`: the objects of the loop with something that failed. */
export function recordsInMemory(writes: Writes): {
  readonly configurations: Configurations;
  readonly records: TechnicalRecords;
  readonly controls: Controls;
  readonly kept: {
    revisions: readonly Revision[];
    control: Control;
    changes: number;
    readonly noted: Map<string, number>;
    readonly failures: Set<string>;
  };
} {
  const kept = {
    revisions: [] as readonly Revision[],
    control: neverStarted,
    changes: 0,
    noted: new Map<string, number>(),
    failures: new Set<string>(),
  };
  const save = (records: readonly TechnicalRecord[]) => {
    for (const record of records) {
      if (record.kind === "change") kept.changes += 1;
      else kept.failures.delete(record.object);
    }
  };
  const receipts = new Map<string, { act: string; answer: Answer }>();

  function received<A extends Answer>({ id, act }: Receipt): A | Conflict | undefined {
    reach(writes);
    const known = receipts.get(id);
    if (known === undefined) return undefined;
    return known.act === act ? (known.answer as A) : { kind: "conflict" };
  }
  function commit<A extends Answer>(receipt: Receipt, work: () => A): A | Conflict {
    const known = received<A>(receipt);
    if (known) return known;
    const answer = work();
    receipts.set(receipt.id, { act: receipt.act, answer });
    writes.done += 1;
    return answer;
  }

  return {
    kept,
    configurations: {
      find() {
        reach(writes);
        return kept.revisions[0];
      },
      all() {
        reach(writes);
        return kept.revisions;
      },
      create: ({ aggregate, answer, records }, receipt) =>
        commit(receipt, () => {
          const isRepeated = kept.revisions.some(({ number }) => number === aggregate.number);
          if (isRepeated) throw new Error(`there is already a revision ${aggregate.number}`);
          kept.revisions = [aggregate, ...kept.revisions];
          save(records);
          return answer;
        }),
    },
    controls: {
      find() {
        reach(writes);
        return kept.control;
      },
      update(decide, receipt) {
        reach(writes);
        const work = () => {
          const { aggregate, answer, records } = decide(kept.control);
          kept.control = aggregate;
          save(records);
          return answer;
        };
        if (receipt) return commit(receipt, work);
        writes.done += 1;
        return work();
      },
    },
    records: {
      received,
      keep: (receipt, answer) => commit(receipt, () => answer),
      lastChange() {
        reach(writes);
        return kept.changes;
      },
      noted(participant) {
        reach(writes);
        return kept.noted.get(participant) ?? 0;
      },
      note(participant, change) {
        reach(writes);
        kept.noted.set(participant, change);
        writes.done += 1;
      },
    },
  };
}
