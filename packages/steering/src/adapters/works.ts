import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { Database } from "@factory/shared/sqlite";
import { forget } from "@factory/shared/work-loop";
import { debtsTo, ofIntegration, ofStart, ofWork } from "../application/objects.ts";
import type { WorkRepository } from "../application/ports.ts";
import { type Receiver, receivers } from "../domain/work/debts.ts";
import { isContesting } from "../domain/work/contest.ts";
import { awaitsReading, isRetaining } from "../domain/work/outcome.ts";
import { dueTo, keyOf, owedReceivers, type Work } from "../domain/work/work.ts";

const answer = { kind: "kept" };

/** A document that can be read may have lost its parts too. */
const isWhole = ({ ticket }: Partial<Work>): boolean => ticket !== undefined;

export const workColumnsOf = (work: Work) => ({
  ticket: work.ticket,
  cycle: work.cycle,
  status: work.status,
  owes: owedReceivers(work).join(),
  sequence: work.sequence,
  is_contesting: Number(isContesting(work)),
  starting: work.start && work.start.run,
  request: work.request,
  awaits_reading: Number(awaitsReading(work)),
  ended_at: work.endedAt,
  is_retaining: Number(isRetaining(work)),
});

/** What failed before with what is not the next thing to go out any more: it is over, and the next one does not wait for it. */
function forgotten(unit: string, before: Work, after: Work) {
  const nextOf = (work: Work, receiver: Receiver) => {
    const due = dueTo(work, receiver);
    return due && keyOf(due);
  };
  const objects = receivers
    .filter((receiver) => nextOf(before, receiver) !== nextOf(after, receiver))
    .map((receiver) => debtsTo(unit, receiver));
  const { start } = before;
  if (start !== null && after.start === null) objects.push(`${ofStart}${start.run}`);
  if (awaitsReading(before) && !awaitsReading(after))
    objects.push(`${ofIntegration}${before.ticket}`);
  return objects.map((object) => ({ kind: "forget", object }) as const);
}

const lists = {
  active: "status <> 'ended' ORDER BY sequence, id",
  ended: "status = 'ended' ORDER BY ended_at DESC, rowid DESC",
  "may-need-person": "status <> 'ended' OR is_retaining = 1",
};

export function worksIn(database: Database, clock: Clock): WorkRepository {
  const works = documentRepository<Work, never>({
    database,
    clock,
    table: "works",
    columns: workColumnsOf,
    // It has no other records yet, so nobody calls this. The first one does not compile with it.
    apply: forget,
  });
  const all = (condition: string, ...values: (string | number)[]) =>
    works.where(condition, ...values).map((found) => ({
      unit: found.id,
      work:
        "aggregate" in found && isWhole(found.aggregate) ? found.aggregate : ("damaged" as const),
    }));
  return {
    find: (unit) => all("id = ?", unit)[0]?.work,
    create: (unit, aggregate) => void works.create(unit, { aggregate, answer }),
    update: (unit, decide) =>
      void works.update(unit, (current) => {
        if (!isWhole(current)) throw new Error(`the Work ${unit} cannot be read`);
        const aggregate = decide(current);
        // Nobody asks the work loop for it any more: what failed before is over too.
        const isOver = aggregate.status === "ended";
        const over = isOver ? [{ kind: "forget", object: `${ofWork}${unit}` } as const] : [];
        const records = [...over, ...forgotten(unit, current, aggregate)];
        return { aggregate, answer, records };
      }),
    going: () =>
      database.read
        .all("SELECT id FROM works WHERE status <> 'ended' ORDER BY id")
        .map(({ id }) => String(id)),
    ofTicket: (ticket) =>
      database.read
        .all("SELECT id, cycle FROM works WHERE ticket = ? ORDER BY cycle", ticket)
        .map(({ id, cycle }) => ({ cycle: Number(cycle), ...all("id = ?", String(id))[0]! })),
    // No limit is a negative one.
    listed: (which, limit) => all(`${lists[which]} LIMIT ?`, limit ?? -1),
    awaitingReading: () =>
      database.read
        .all("SELECT id, ticket FROM works WHERE awaits_reading = 1 ORDER BY id")
        .map(({ id, ticket }) => ({ unit: String(id), ticket: String(ticket) })),
    owing: () =>
      database.read
        .all("SELECT id, owes FROM works WHERE owes <> '' ORDER BY id")
        .map(({ id, owes }) => ({
          unit: String(id),
          receivers: String(owes).split(",") as Receiver[],
        })),
    contesting: () =>
      database.read
        .all("SELECT id FROM works WHERE is_contesting = 1 ORDER BY sequence, id")
        .map(({ id }) => String(id)),
    starting: () =>
      database.read
        .all("SELECT id, starting FROM works WHERE starting IS NOT NULL ORDER BY id")
        .map(({ id, starting }) => ({ unit: String(id), run: String(starting) })),
    toBeBorn: () =>
      database.read
        .all(
          `SELECT id, open_unit FROM tickets
           WHERE open_unit IS NOT NULL AND open_unit NOT IN (SELECT id FROM works) ORDER BY id`,
        )
        .map((row) => ({ ticket: String(row["id"]), unit: String(row["open_unit"]) })),
  };
}
