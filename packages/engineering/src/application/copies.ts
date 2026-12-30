import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import { asked, failed, isFailing, nextTry } from "../domain/repository.ts";
import type { LocalRepositories, RepositoryRecords } from "./ports.ts";

export type Copies = ReturnType<typeof createCopies>;

const prefix = "repository/";
const longestWait = 60_000;

/** The first copy of each repository, which the work loop makes, one at a time. */
export function createCopies(deps: {
  readonly records: RepositoryRecords;
  readonly repositories: Pick<LocalRepositories, "has" | "copy">;
  readonly operatingCondition: OperatingCondition;
  readonly now: () => string;
  /** Whether it ended within this time. */
  readonly endsWithin: (ms: number, ended: Promise<void>) => Promise<boolean>;
  readonly wake: (object: string) => void;
}) {
  const { records, repositories, operatingCondition, now, endsWithin, wake } = deps;
  /** The end of each try that somebody waits for. */
  const tries = new Map<number, PromiseWithResolvers<void>>();

  async function copy(number: number, signal: AbortSignal) {
    const { kind } = await operatingCondition.check({ act: "observe" });
    if (kind === "withheld") return { waitSeconds: 60 };
    const { name, pending } = records.find(number)!;
    // A fall may have come between the copy and its record.
    const end = repositories.has(number)
      ? ({ kind: "copied" } as const)
      : await repositories.copy({ number, name, branch: pending!.branch, signal });
    if (end.kind === "limited") {
      const missing = Temporal.Instant.from(now()).until(end.retryAt);
      return { waitSeconds: missing.total("seconds") };
    }
    // It did not fail: the stop cut it.
    if (end.kind === "failed" && signal.aborted) return undefined;
    // Read again: somebody may have asked meanwhile.
    const current = records.find(number)!;
    records.save({
      ...current,
      pending: end.kind === "copied" ? null : failed(current.pending!, now()),
    });
    tries.get(number)?.resolve();
    tries.delete(number);
    return undefined;
  }

  return {
    objects: () => records.pending().map((number) => `${prefix}${number}`),

    plan(object: string, instant: Temporal.Instant) {
      const number = Number(object.slice(prefix.length));
      const pending = records.find(number)!.pending!;
      const next = nextTry(pending, instant);
      if (next) return { due: [], next };
      const run = (signal: AbortSignal) => copy(number, signal);
      return { due: [{ name: "copy", mark: pending.askedAt, run }] };
    },

    /** Asks for the copy of a repository that has a record, and waits up to 60 s for the end of a try. */
    async ask(number: number, branch: string): Promise<"copied" | "failing" | "pending"> {
      const known = records.find(number)!;
      const pending = asked(known.pending, branch, now());
      const isTold = isFailing(pending);
      records.save({ ...known, pending: { ...pending, wasTold: isTold } });
      if (isTold) return "failing";

      const { promise } = tries.getOrInsertComputed(number, () => Promise.withResolvers<void>());
      wake(`${prefix}${number}`);
      if (!(await endsWithin(longestWait, promise))) return "pending";
      const after = records.find(number)!;
      if (after.pending === null) return "copied";
      if (!isFailing(after.pending)) return "pending";
      records.save({ ...after, pending: { ...after.pending, wasTold: true } });
      return "failing";
    },
  };
}
