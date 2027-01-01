import { expect, test } from "vitest";
import { type TicketMoment, ticketMoments } from "../../api-test/ticket-situation.ts";
import { sampleUnit, type WorkMoment, workMoments } from "../../api-test/work-situation.ts";
import type { recordingFor } from "./recording.ts";
import { ticketsFor } from "./ticket-moments.ts";
import { worksFor } from "./work-moments.ts";

const ticket = "acme/app#41";
const line = (form: string) => `factory ticket '${ticket}' ${form}`;
/** What a person may ask of any Work. */
const all = ["interrupt", "resume", "cancel", "limit minutes <n>", "limit cost <n>"].map(line);

/** Each line that is offered is taken, and each other one of a Work is not. Each of them over the same records. */
async function linesIn(
  place: Pick<Awaited<ReturnType<typeof recordingFor>>, "restart" | "database">,
) {
  const { database, restart } = place;
  const { ticketSituation, workSituation, ticketCommands } = await restart("cli");
  const known = await ticketSituation.read({ ticket });
  const work = await workSituation.read({ unit: sampleUnit });
  const notices = known.kind === "known" ? known.notices : [];
  const offered = work.kind === "known" ? work.acts : [];
  expect(offered).toEqual(expect.arrayContaining(notices.flatMap(({ acts }) => acts)));

  const kept = ["tickets", "works", "commands", "receipts"].map(
    (table) => [table, database.read.all(`SELECT * FROM ${table}`)] as const,
  );
  const restore = () =>
    database.transaction((db) => {
      for (const [table, rows] of kept) {
        db.run(`DELETE FROM ${table}`);
        for (const row of rows) {
          const values = Object.values(row) as (string | number | null)[];
          db.run(`INSERT INTO ${table} VALUES (${values.map(() => "?").join()})`, ...values);
        }
      }
    });
  const taken: string[] = [];
  for (const each of new Set([...all, ...offered])) {
    const text = each.slice(line("").length).replaceAll("<n>", "1000");
    const command = { id: "1-copied", author: "ana" };
    const { kind } = await ticketCommands.give({ command, ticket, text });
    if (kind === "accepted" || kind === "pending") taken.push(each);
    restore();
  }
  return { offered: offered.toSorted(), taken: taken.toSorted() };
}

test.for(Object.keys(workMoments) as WorkMoment[])(
  "the lines of a Work are the ones that are taken: %s",
  async (moment, t) => {
    const place = await worksFor(t);
    place.facts[moment]();
    const { offered, taken } = await linesIn(place);
    expect(taken).toEqual(offered);
  },
);

test.for(Object.keys(ticketMoments) as TicketMoment[])(
  "the lines of a ticket are the ones that are taken: %s",
  async (moment, t) => {
    const place = await ticketsFor(t);
    place.facts[moment]();
    const { offered, taken } = await linesIn(place);
    expect(taken).toEqual(offered);
  },
);
