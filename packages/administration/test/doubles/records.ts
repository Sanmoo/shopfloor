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

/** A small database. `changes`: the number of the last change. */
export function recordsInMemory(writes: Writes): {
  readonly configurations: Configurations;
  readonly records: TechnicalRecords;
  readonly controls: Controls;
  readonly kept: { revisions: readonly Revision[]; control: Control; changes: number };
} {
  const kept = {
    revisions: [] as readonly Revision[],
    control: { stop: "running", startedAt: null, epoch: 1 } as Control,
    changes: 0,
  };
  const count = (records: readonly TechnicalRecord[]) => {
    kept.changes += records.filter(({ kind }) => kind === "change").length;
  };
  const receipts = new Map<string, { act: string; answer: Answer }>();

  function received<A extends Answer>({ id, act }: Receipt): A | Conflict | undefined {
    reach(writes);
    const known = receipts.get(id);
    if (known === undefined) return undefined;
    return known.act === act ? (known.answer as A) : { kind: "conflict" };
  }
  function commit<A extends Answer>(receipt: Receipt, answer: A, save: () => void): A | Conflict {
    const known = received<A>(receipt);
    if (known) return known;
    save();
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
        commit(receipt, answer, () => {
          const isRepeated = kept.revisions.some(({ number }) => number === aggregate.number);
          if (isRepeated) throw new Error(`there is already a revision ${aggregate.number}`);
          kept.revisions = [aggregate, ...kept.revisions];
          count(records);
        }),
    },
    controls: {
      find() {
        reach(writes);
        return kept.control;
      },
      update(decide) {
        reach(writes);
        const { aggregate, answer, records } = decide(kept.control);
        kept.control = aggregate;
        count(records);
        writes.done += 1;
        return answer;
      },
    },
    records: {
      received,
      keep: (receipt, answer) => commit(receipt, answer, () => undefined),
    },
  };
}
