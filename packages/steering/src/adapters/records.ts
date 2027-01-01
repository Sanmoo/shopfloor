import { randomInt, randomUUID } from "node:crypto";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import { receiptsTable } from "@factory/shared/receipts";
import type { Database, Row, Step } from "@factory/shared/sqlite";
import { failuresTable } from "@factory/shared/work-loop";
import { ofCommand, ofTicket } from "../application/objects.ts";
import type { CycleRecords, TicketRepository } from "../application/ports.ts";
import type { Over } from "../domain/commands/given.ts";
import { type Cycle, noCycle } from "../domain/cycle.ts";
import type { Source } from "../domain/source.ts";
import { carrying, undecided, withoutOver } from "../domain/ticket/commands.ts";
import { nextEffectAt } from "../domain/ticket/effects.ts";
import { isObserved, owesFollow, type Ticket } from "../domain/ticket/ticket.ts";
import type { Trouble } from "../domain/trouble.ts";
import { readDigests } from "./readings.ts";

/**
 * What is outside `tickets.document` has to be found in SQL, or to survive a damaged document.
 * `source`: the number of the repository. `reference`: in lower case, because GitHub does not tell the case apart.
 * `definition`: the version that `open_unit` is bound to. `cycle`: its number, 1 of `w1`.
 * `observation`: the number of the last one that was recorded.
 * `owes`: the last observation is still to be followed, or nobody decided a command of it. `is_carrying`: others still have to carry out a command of it. `next_effect`: when the next step of an effect is, or null without any.
 * `works.id`: the unit. `works.owes`: who still has to know something of it, with commas. Empty: nobody.
 * `works.request`: the digest of the content with its request. `works.awaits_reading`: its end waits for the pull requests of the ticket.
 * `works.ended_at`: null before its end. `works.is_retaining`: an agent of it could not save everything.
 * `works.sequence`: its place in the queue, where it is only while `is_contesting`. `works.starting`: the run that is on its way to Execution.
 * `identities`: what was drawn, and may not be drawn again: a marker, or the beginning of the reference of a unit.
 * `counters.admissions`: the place of the last one in the order. `counters.bindings`: another number after each binding.
 * `commands`: the ones that are over. `command`: in JSON. The order in which they came is the one of `receipts`.
 * `tracker_readings.id`: the unit. `tracker_calls.outcome`: in JSON.
 * `sources.name`: in the Definition, or null after it left. `declared`: the repository as the Definition writes it.
 * `sources.trouble`, `cycle.trouble` and `cycle.unread`: in JSON.
 */
export const steps: readonly Step[] = [
  `${failuresTable}
   ${receiptsTable}
   CREATE TABLE tickets (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     source INTEGER NOT NULL,
     reference TEXT NOT NULL,
     open_unit TEXT,
     definition TEXT,
     cycle INTEGER,
     is_observed INTEGER NOT NULL,
     observation INTEGER NOT NULL,
     owes INTEGER NOT NULL,
     is_carrying INTEGER NOT NULL,
     next_effect TEXT
   ) STRICT;
   CREATE TABLE commands (
     id TEXT PRIMARY KEY,
     ticket TEXT NOT NULL,
     command TEXT NOT NULL
   ) STRICT;
   CREATE TABLE tracker_readings (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL
   ) STRICT;
   CREATE TABLE tracker_calls (
     unit TEXT NOT NULL,
     call TEXT NOT NULL,
     occurrence TEXT NOT NULL,
     item INTEGER,
     outcome TEXT NOT NULL,
     PRIMARY KEY (unit, call)
   ) STRICT;
   CREATE TABLE works (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     ticket TEXT NOT NULL,
     cycle INTEGER NOT NULL,
     status TEXT NOT NULL,
     owes TEXT NOT NULL,
     sequence INTEGER NOT NULL,
     is_contesting INTEGER NOT NULL,
     starting TEXT,
     request TEXT NOT NULL,
     awaits_reading INTEGER NOT NULL,
     ended_at TEXT,
     is_retaining INTEGER NOT NULL,
     UNIQUE (ticket, cycle)
   ) STRICT;
   CREATE TABLE identities (
     type TEXT NOT NULL,
     text TEXT NOT NULL,
     PRIMARY KEY (type, text)
   ) STRICT;
   CREATE TABLE counters (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     admissions INTEGER NOT NULL,
     bindings INTEGER NOT NULL
   ) STRICT;
   INSERT INTO counters VALUES (1, 0, 0);
   CREATE TABLE sources (
     position INTEGER PRIMARY KEY,
     name TEXT,
     declared TEXT NOT NULL,
     label TEXT NOT NULL,
     number INTEGER,
     node TEXT,
     current_name TEXT,
     has_issues INTEGER,
     is_to_find INTEGER NOT NULL,
     trouble TEXT NOT NULL
   ) STRICT;
   CREATE TABLE cycle (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     started_at TEXT,
     ended_at TEXT,
     definition TEXT,
     trouble TEXT NOT NULL,
     unread TEXT NOT NULL,
     is_discovery_suspended INTEGER NOT NULL
   ) STRICT;`,
];

const answer = { kind: "kept" };

export const columnsOf = (ticket: Ticket) => ({
  source: ticket.source,
  reference: ticket.page.reference.toLowerCase(),
  open_unit: ticket.open && ticket.open.unit,
  definition: ticket.open && ticket.open.binding.definition,
  cycle: ticket.open && ticket.open.cycle,
  is_observed: Number(isObserved(ticket)),
  observation: ticket.observations,
  owes: Number(owesFollow(ticket) || undecided(ticket).length > 0),
  is_carrying: Number(carrying(ticket).length > 0),
  next_effect: nextEffectAt(ticket),
});

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
const randomMarker = () =>
  Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");

/** The names that leave the Installation have only this part of the reference of a unit. */
const prefixOf = (unit: string) => unit.slice(0, 8);
type Drawn = { readonly kind: "drawn"; readonly type: "marker" | "unit"; readonly text: string };

/** `random` and `randomUnit`: only a test gives others. */
export function ticketsIn(
  database: Database,
  clock: Clock,
  random: () => string = randomMarker,
  randomUnit: () => string = randomUUID,
): TicketRepository {
  type Own = Drawn | { readonly kind: "admission" } | { readonly kind: "over"; command: Over };
  const tickets = documentRepository<Ticket, Own>({
    database,
    clock,
    table: "tickets",
    columns: columnsOf,
    apply(db, record, id) {
      if (record.kind === "drawn")
        db.run("INSERT INTO identities VALUES (?, ?)", record.type, record.text);
      else if (record.kind === "over") {
        const { command } = record;
        db.run("INSERT INTO commands VALUES (?, ?, ?)", command.id, id, JSON.stringify(command));
      } else db.run("UPDATE counters SET admissions = admissions + 1, bindings = bindings + 1");
    },
  });
  const isTaken = (type: Drawn["type"], text: string) =>
    database.read.one("SELECT 1 FROM identities WHERE type = ? AND text = ?", type, text) !==
    undefined;

  /** What one transaction draws. */
  function lottery() {
    const records: Drawn[] = [];
    const draw = (type: Drawn["type"], another: () => string, keyOf = (text: string) => text) => {
      for (;;) {
        const drawn = another();
        const text = keyOf(drawn);
        if (isTaken(type, text) || records.some((one) => one.type === type && one.text === text))
          continue;
        records.push({ kind: "drawn", type, text });
        return drawn;
      }
    };
    return {
      records,
      marker: () => draw("marker", random),
      unit: () => draw("unit", randomUnit, prefixOf),
    };
  }

  function find(id: string) {
    const [found] = tickets.where("id = ?", id);
    return found && ("damaged" in found ? "damaged" : found.aggregate);
  }

  return {
    find,
    named(reference) {
      // Another repository may have taken the name of one that nobody reads any more. A ticket with a unit is read, and then the newest one counts.
      const sql =
        "SELECT id FROM tickets WHERE reference = ? ORDER BY open_unit IS NULL, rowid DESC";
      const row = database.read.one(sql, reference.toLowerCase());
      return row && String(row["id"]);
    },
    create: (id, aggregate) => void tickets.create(id, { aggregate, answer }),
    update: (id, decide) =>
      void tickets.update(id, (current) => {
        const { records, marker } = lottery();
        const { ticket: aggregate, over } = withoutOver(decide(current, marker));
        const kept: Own[] = [
          ...records,
          ...over.map((command) => ({ kind: "over", command }) as const),
        ];
        // Without an open unit nobody follows it any more, and nobody decides a command again: what failed before is over too.
        const isOver = undecided(aggregate).length < undecided(current).length;
        const objects = [
          ...over.map((command) => `${ofCommand}${command.id}`),
          ...(aggregate.open && !isOver ? [] : [`${ofTicket}${id}`]),
        ];
        const forgotten = objects.map((object) => ({ kind: "forget", object }) as const);
        return { aggregate, answer, records: [...kept, ...forgotten] };
      }),
    obey: (id, receipt, decide) => tickets.update(id, decide, receipt),
    hasObeyed: (command) =>
      database.read.one("SELECT 1 FROM receipts WHERE id = ?", command) !== undefined,
    replyTo(command) {
      const row = database.read.one("SELECT command FROM commands WHERE id = ?", command);
      return row && (JSON.parse(String(row["command"])) as Over).answer;
    },
    lastCommands(id, open, count) {
      const marks = open.map(() => "?").join();
      const rows = database.read.all(
        `SELECT receipts.id, command FROM receipts LEFT JOIN commands USING (id)
         WHERE ticket = ? OR receipts.id IN (${marks}) ORDER BY position DESC LIMIT ?`,
        id,
        ...open.map((command) => command.id),
        count,
      );
      return rows
        .reverse()
        .map(({ id: command, command: over }) =>
          over === null ? open.find((each) => each.id === command)! : parse<Over>(over),
        );
    },
    admit: (id, decide) =>
      void tickets.update(id, (current) => {
        const { records, marker, unit } = lottery();
        const { admissions } = database.read.one("SELECT admissions FROM counters")!;
        const drawn = { unit: unit(), sequence: Number(admissions) + 1, draw: marker };
        const aggregate = decide(current, drawn);
        return { aggregate, answer, records: [...records, { kind: "admission" }] };
      }),
    bindings: () => Number(database.read.one("SELECT bindings FROM counters")!["bindings"]),
    openUnits: () =>
      database.read
        .all("SELECT * FROM tickets WHERE open_unit IS NOT NULL ORDER BY id")
        .map((row) => {
          const ticket = find(String(row["id"]));
          return {
            use: `${String(row["reference"])} (w${String(row["cycle"])})`,
            definition: String(row["definition"]) as DefinitionVersion,
            // A document that can be read may have lost its unit too.
            binding: ticket === "damaged" ? null : (ticket?.open?.binding ?? null),
          };
        }),
    withUnit(unit) {
      const [found] = tickets.where("open_unit = ?", unit);
      // A document that can be read may have lost its unit too.
      return found && "aggregate" in found && found.aggregate.open?.unit === unit
        ? found.aggregate
        : undefined;
    },
    knowsUnit: (unit) => isTaken("unit", prefixOf(unit)),
    mentioned() {
      const all = tickets.where("TRUE");
      const digests = all.flatMap(
        (found) => ("aggregate" in found && found.aggregate.open?.request.digest) || [],
      );
      // The column says how many there are, also when a document lost its own.
      const { open } = database.read.one("SELECT count(open_unit) AS open FROM tickets")!;
      const isWhole = digests.length === open && !all.some((found) => "damaged" in found);
      const ofWorks = database.read.all("SELECT request FROM works");
      const read = readDigests(database, clock);
      return isWhole && read
        ? new Set([...digests, ...ofWorks.map(({ request }) => String(request)), ...read])
        : null;
    },
    observed: () =>
      tickets
        .where("is_observed = 1 ORDER BY id")
        .flatMap((found) => ("damaged" in found ? [] : { id: found.id, ticket: found.aggregate })),
    listed: () =>
      database.read
        .all("SELECT id, reference, source FROM tickets WHERE is_observed = 1 ORDER BY rowid")
        .map(({ id, reference, source }) => ({
          id: String(id),
          reference: String(reference),
          source: Number(source),
          ticket: find(String(id))!,
        })),
    observedSources: () =>
      new Set(
        database.read
          .all("SELECT DISTINCT source FROM tickets WHERE is_observed = 1")
          .map(({ source }) => Number(source)),
      ),
    owing: () =>
      database.read
        .all("SELECT id FROM tickets WHERE owes = 1 ORDER BY id")
        .map(({ id }) => String(id)),
    carrying: () =>
      tickets
        .where("is_carrying = 1 ORDER BY id")
        .flatMap((found) =>
          "damaged" in found
            ? []
            : carrying(found.aggregate).map((command) => ({ ticket: found.id, command })),
        ),
    withEffects: () =>
      database.read
        .all("SELECT id FROM tickets WHERE next_effect IS NOT NULL ORDER BY id")
        .map(({ id }) => String(id)),
  };
}

const parse = <T>(text: unknown): T => JSON.parse(String(text)) as T;

const sourceIn = (row: Row): Source => ({
  name: row["name"] as string | null,
  declared: String(row["declared"]),
  label: String(row["label"]),
  found:
    row["number"] === null
      ? null
      : {
          number: Number(row["number"]),
          node: String(row["node"]),
          name: String(row["current_name"]),
          hasIssues: row["has_issues"] === 1,
        },
  isToFind: row["is_to_find"] === 1,
  trouble: parse<Trouble | null>(row["trouble"]),
});

const valuesOf = ({ name, declared, label, found, isToFind, trouble }: Source) => [
  name,
  declared,
  label,
  ...(found
    ? [found.number, found.node, found.name, Number(found.hasIssues)]
    : [null, null, null, null]),
  Number(isToFind),
  JSON.stringify(trouble),
];

export function cycleIn(database: Database): CycleRecords {
  return {
    cycle() {
      const row = database.read.one("SELECT * FROM cycle");
      if (row === undefined) return noCycle;
      return {
        startedAt: row["started_at"],
        endedAt: row["ended_at"],
        definition: row["definition"],
        trouble: parse(row["trouble"]),
        unread: parse(row["unread"]),
        isDiscoverySuspended: row["is_discovery_suspended"] === 1,
      } as Cycle;
    },
    saveCycle(cycle, sources) {
      database.transaction((db) => {
        db.run(
          "INSERT OR REPLACE INTO cycle VALUES (1, ?, ?, ?, ?, ?, ?)",
          cycle.startedAt,
          cycle.endedAt,
          cycle.definition,
          JSON.stringify(cycle.trouble),
          JSON.stringify(cycle.unread),
          Number(cycle.isDiscoverySuspended),
        );
        if (sources === undefined) return;
        db.run("DELETE FROM sources");
        for (const [position, source] of sources.entries())
          db.run(
            "INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            position,
            ...valuesOf(source),
          );
      });
    },
    sources: () => database.read.all("SELECT * FROM sources ORDER BY position").map(sourceIn),
    source(repository) {
      const sql = "SELECT * FROM sources WHERE number = ? ORDER BY position";
      const row = database.read.one(sql, repository);
      return row && sourceIn(row);
    },
  };
}
