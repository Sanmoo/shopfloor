import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { Database } from "@factory/shared/sqlite";
import { forget } from "@factory/shared/work-loop";
import { ofWork } from "../application/objects.ts";
import type { WorkRepository } from "../application/ports.ts";
import { owesLevel, type Work } from "../domain/work/work.ts";

const answer = { kind: "kept" };

/** A document that can be read may have lost its parts too. */
const isWhole = ({ ticket }: Partial<Work>): boolean => ticket !== undefined;

export const workColumnsOf = (work: Work) => ({
  ticket: work.ticket,
  cycle: work.cycle,
  status: work.status,
  owes: Number(owesLevel(work)),
});

export function worksIn(database: Database, clock: Clock): WorkRepository {
  const works = documentRepository<Work, never>({
    database,
    clock,
    table: "works",
    columns: workColumnsOf,
    // It has no other records yet, so nobody calls this. The first one does not compile with it.
    apply: forget,
  });
  return {
    find(unit) {
      const [found] = works.where("id = ?", unit);
      if (found === undefined) return undefined;
      return "aggregate" in found && isWhole(found.aggregate) ? found.aggregate : "damaged";
    },
    create: (unit, aggregate) => void works.create(unit, { aggregate, answer }),
    update: (unit, decide) =>
      void works.update(unit, (current) => {
        if (!isWhole(current)) throw new Error(`the Work ${unit} cannot be read`);
        const aggregate = decide(current);
        // Nobody asks the work loop for it any more: what failed before is over too.
        const isOver = aggregate.status === "ended";
        const records = isOver ? [{ kind: "forget", object: `${ofWork}${unit}` } as const] : [];
        return { aggregate, answer, records };
      }),
    going: () =>
      database.read
        .all("SELECT id FROM works WHERE status <> 'ended' ORDER BY id")
        .map(({ id }) => String(id)),
    toBeBorn: () =>
      database.read
        .all(
          `SELECT id, open_unit FROM tickets
           WHERE open_unit IS NOT NULL AND open_unit NOT IN (SELECT id FROM works) ORDER BY id`,
        )
        .map((row) => ({ ticket: String(row["id"]), unit: String(row["open_unit"]) })),
  };
}
