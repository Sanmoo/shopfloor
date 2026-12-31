import type {
  Call,
  FoundRun,
  ReceivedAct,
  RunRecord,
  RunRepository,
  TechnicalRecords,
} from "../../src/application/ports.ts";
import { firstLevel, type LevelOrder, type ReserveOrder } from "../../src/domain/orders.ts";
import type { ModelOfAccount, Quota } from "../../src/domain/quota.ts";
import type { Restriction } from "../../src/domain/recording.ts";
import type { Run } from "../../src/domain/run.ts";
import { reach, type Writes } from "./writes.ts";

/** A small database. `units`: when each one ended. `calls`: by invocation. `counted`: each message. `damaged`: the runs that cannot be read. */
export type Kept = {
  readonly runs: Map<string, Run>;
  readonly levels: Map<string, LevelOrder>;
  readonly reserves: Map<string, ReserveOrder>;
  readonly units: Map<string, string>;
  readonly calls: Map<string, readonly Call[]>;
  readonly counted: Set<string>;
  readonly quotas: Map<string, Quota>;
  readonly damaged: Set<string>;
  /** By act: what it asked, and what it got. */
  readonly acts: Map<
    string,
    { readonly asked: string; readonly answer: { readonly kind: string } }
  >;
  /** Of the loop: how many times in a row each operation failed, by object and name, and whether the module knows of the last one. */
  readonly failed: Map<string, { readonly times: number; readonly isTold: boolean }>;
  restriction: Restriction;
};

export const nothing = (): Kept => ({
  runs: new Map(),
  levels: new Map(),
  reserves: new Map(),
  units: new Map(),
  calls: new Map(),
  counted: new Set(),
  quotas: new Map(),
  damaged: new Set(),
  acts: new Map(),
  failed: new Map(),
  restriction: { start: false, finish: false },
});

const keyOf = ({ session, id }: { readonly session: string; readonly id: string }) =>
  `${session}/${id}`;

export const modelKey = ({ provider, credential, model }: ModelOfAccount) =>
  `${provider}/${credential}/${model}`;

export function recordsInMemory(
  kept: Kept,
  writes: Writes,
): { readonly runs: RunRepository; readonly records: TechnicalRecords } {
  function write(change: () => void) {
    reach(writes);
    const { full } = writes;
    if (full && full.times > 0 && writes.done >= full.after) {
      full.times -= 1;
      throw new Error("the disk is full");
    }
    change();
    writes.done += 1;
  }
  const openOf = (unit: string) =>
    kept.runs.values().find(({ request, outcome }) => request.unit === unit && outcome === null)
      ?.request.run;
  const read = <Answer>(answer: () => Answer): Answer => {
    reach(writes);
    return answer();
  };
  const find = (run: string) => {
    if (kept.damaged.has(run)) throw new Error(`${run} cannot be read`);
    return kept.runs.get(run);
  };
  const found = (runs: Iterable<readonly [string, Run]>): FoundRun[] =>
    [...runs].map(([id, run]) => (kept.damaged.has(id) ? { id, damaged: true } : { id, run }));

  function apply(record: RunRecord): void {
    if (record.kind === "forget") {
      for (const key of kept.failed.keys())
        if (key.startsWith(`${record.object} `)) kept.failed.delete(key);
      return;
    }
    if (record.kind === "renew") {
      kept.failed.delete(`${record.object} ${record.operation}`);
      return;
    }
    if (record.kind === "message-counted") {
      if (kept.counted.has(keyOf(record))) throw new Error(`${keyOf(record)} was counted`);
      kept.counted.add(keyOf(record));
      return;
    }
    if (record.kind === "quota") {
      const { failedAt, until } = record;
      kept.quotas.set(modelKey(record), { failedAt, until });
      return;
    }
    const { kind, invocation, number, at } = record;
    const calls = kept.calls.get(invocation) ?? [];
    kept.calls.set(
      invocation,
      kind === "call-started"
        ? [
            ...calls,
            {
              number,
              delegation: record.delegation,
              tool: record.tool,
              endedAt: null,
              mayRun: true,
            },
          ]
        : calls.map((each) =>
            each.number === number ? { ...each, endedAt: at, mayRun: record.mayRun } : each,
          ),
    );
  }

  const written = ({ name, input }: ReceivedAct) => JSON.stringify([name, input]);
  function answered(act: ReceivedAct) {
    const known = kept.acts.get(act.id);
    if (!known) return undefined;
    return known.asked === written(act) ? known.answer : ({ kind: "conflict" } as const);
  }

  const runs: RunRepository = {
    find: (run) => read(() => find(run)),
    look: (run) => read(() => found([...kept.runs].filter(([id]) => id === run))[0]),
    ofUnit: (unit) =>
      read(() => found([...kept.runs].filter(([, { request }]) => request.unit === unit))),
    openOf(unit) {
      reach(writes);
      return openOf(unit);
    },
    create: (run, first) =>
      write(() => {
        if (kept.runs.has(run) || openOf(first.request.unit) !== undefined)
          throw new Error(`${run} already exists, or its unit is taken`);
        kept.runs.set(run, first);
      }),
    update: (run, decide, records = []) =>
      write(() => {
        const current = find(run);
        if (current === undefined) throw new Error(`${run} does not exist`);
        const next = decide(current, kept.restriction);
        for (const record of records) apply(record);
        kept.runs.set(run, next);
      }),
    act<Answer extends { readonly kind: string }>(
      run: string,
      act: ReceivedAct,
      decide: (current: Run) => { run: Run; answer: Answer; records?: readonly RunRecord[] },
    ) {
      reach(writes);
      const known = answered(act);
      if (known) return known as Answer;
      const { run: next, answer, records = [] } = decide(find(run)!);
      write(() => {
        for (const record of records) apply(record);
        kept.runs.set(run, next);
        kept.acts.set(act.id, { asked: written(act), answer });
      });
      return answer;
    },
    answered: (act) => read(() => answered(act)),
    restriction: () => read(() => kept.restriction),
    open: () =>
      read(() => found(kept.runs).filter((each) => !("run" in each) || each.run.outcome === null)),
    // The column says it, also of a record that cannot be read.
    acting: () =>
      read(() =>
        found(
          [...kept.runs].filter(([, run]) =>
            run.invocations.some(({ endedAt }) => endedAt === null),
          ),
        ),
      ),
    owing: () => read(() => found([...kept.runs].filter(([, { owed }]) => owed.length > 0))),
    unsettled: () =>
      read(() =>
        found([...kept.runs].filter(([, run]) => run.outcome === null || run.owed.length)),
      ),
    all: () => read(() => found(kept.runs)),
    citing: (text) =>
      read(() => found([...kept.runs].filter(([, run]) => JSON.stringify(run).includes(text)))),
    damaged: () =>
      read(() => [...kept.damaged].map((run) => ({ run, unit: kept.runs.get(run)!.request.unit }))),
    callsOf: (invocation) => read(() => kept.calls.get(invocation) ?? []),
    uncounted: (messages) =>
      read(() => {
        const each = new Map(messages.map((message) => [keyOf(message), message]));
        return [...each.values()].filter((message) => !kept.counted.has(keyOf(message)));
      }),
  };
  const records: TechnicalRecords = {
    earlyLevel(run) {
      reach(writes);
      return kept.levels.get(run) ?? firstLevel;
    },
    keepEarlyLevel: (run, order) => write(() => kept.levels.set(run, order)),
    earlyReserve(run) {
      reach(writes);
      return kept.reserves.get(run);
    },
    keepEarlyReserve: (run, order) => write(() => kept.reserves.set(run, order)),
    restrict: (restriction) => write(() => (kept.restriction = restriction)),
    quota: (model) => read(() => kept.quotas.get(modelKey(model))),
    keepQuota: (model, quota) => write(() => kept.quotas.set(modelKey(model), quota)),
    endUnit: (unit, endedAt) =>
      write(() => {
        if (!kept.units.has(unit)) kept.units.set(unit, endedAt);
      }),
  };
  return { runs, records };
}
