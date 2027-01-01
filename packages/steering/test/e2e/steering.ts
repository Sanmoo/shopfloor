import { generateKeyPairSync } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspect } from "node:util";
import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { pollingCadenceStandIn } from "@factory/administration/api-test/polling-cadence";
import { definitionBindingStandIn } from "@factory/definition/api-test/definition-binding";
import { definitionContentStandIn } from "@factory/definition/api-test/definition-content";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createGitHub } from "@factory/shared/github";
import { gitHubFake } from "@factory/shared/github-fake";
import { openRateLimiter } from "@factory/shared/rate-limiter";
import { memoryDatabase, type Row } from "@factory/shared/sqlite";
import { failures } from "@factory/shared/work-loop";
import { expect, type TestContext } from "vitest";
import { columnsOf, steps, ticketsIn } from "../../src/adapters/records.ts";
import { workColumnsOf, worksIn } from "../../src/adapters/works.ts";
import type { Intention } from "../../src/domain/ticket/effect.ts";
import { owing } from "../../src/domain/ticket/effects.ts";
import { admitted } from "../../src/domain/ticket/entry.ts";
import {
  type Binding,
  newTicket,
  type Ticket,
  ticketId,
  unitEnded,
} from "../../src/domain/ticket/ticket.ts";
import type { Work } from "../../src/domain/work/work.ts";
import { createSteering, type Deps, type Lifecycle, type Module } from "../../src/module.ts";
import { at, definitionOf, idOf, label } from "../application/installation.ts";
import { type Issue, newWorld, worldOf } from "../doubles/github.ts";
import { temporaryFolder } from "../folder.ts";
import { keepIn, neighbors } from "../neighbors.ts";
import { openUnit } from "../open-unit.ts";

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const pem = key.export({ type: "pkcs8", format: "pem" });
/** What the token of `github-fake` has, and nothing else. */
const token = "x".repeat(36);

/** What the module needs, with the real mechanisms over `github-fake`, and a cadence of 60 s. */
export async function surroundings(
  folder: string,
  labels: Readonly<Record<string, string>>,
  start = "10:00:00",
) {
  const clock = controlledClock(at(start));
  const logged: Record<string, unknown>[] = [];
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  const world = newWorld();
  const provider = gitHubFake({ clock, worlds: { steering: worldOf(world, clock) } });
  const privateKeyPath = join(folder, "app.pem");
  await writeFile(privateKeyPath, pem, { mode: 0o600 });
  const limiter = await openRateLimiter({ file: join(folder, "limits.json"), clock, log });
  const account = async () => ({ kind: "known", appId: 1, privateKeyPath }) as const;
  const github = createGitHub({ limiter, clock, account, send: provider.send }).of("steering");

  const operatingCondition = operatingConditionStandIn();
  const pollingCadence = pollingCadenceStandIn();
  pollingCadence.values = { seconds: 60 };
  const epoch = epochStandIn();
  const definitionContent = definitionContentStandIn();
  const definitionBinding = definitionBindingStandIn();
  const others = neighbors();
  /** The team applies another version. */
  const apply = (digit: string, wanted: Readonly<Record<string, string>>) => {
    const definition = definitionOf(digit, wanted);
    definitionContent.keep(definition);
    definitionContent.apply(definition.version);
    keepIn(others, definition);
    // It waits for who holds the applied version, and never fails.
    definitionBinding
      .apply({ version: definition.version, commit: digit.repeat(40) })
      .catch(() => {});
  };
  /** Nobody enters until a test asks for it: the others count the calls and open the units themselves. */
  const entry = { isOpen: false };
  apply("1", labels);
  const { resources, execution, engineering } = others;
  const deps: Deps = {
    directory: join(folder, "steering"),
    mode: "controller",
    off: [],
    clock,
    log,
    github,
    administration: {
      operatingCondition: {
        check: async (request) =>
          request.act === "accept" && !entry.isOpen
            ? { kind: "withheld" }
            : operatingCondition.check(request),
      },
      pollingCadence,
      epoch,
    },
    definition: { definitionContent, definitionBinding },
    resources,
    execution,
    engineering,
  };
  return {
    clock,
    logged,
    world,
    provider,
    limiter,
    deps,
    definitionContent,
    apply,
    operatingCondition,
    pollingCadence,
    epoch,
    entry,
    resources,
    execution,
    engineering,
  };
}

const keptIn = <Aggregate>({ id, document, ...columns }: Row) => ({
  id: String(id),
  aggregate: JSON.parse(String(document)) as Aggregate,
  columns,
});

/** The real module, over a database in memory and `github-fake`. */
export async function steeringFor(
  t: TestContext,
  labels: Readonly<Record<string, string>> = { "acme/a": label },
  start?: string,
) {
  const place = await surroundings(await temporaryFolder(t), labels, start);
  const { clock, provider, logged } = place;
  const memory = memoryDatabase(steps);
  /** Sees and changes the records from outside the module. */
  const database = memory.open();
  /** Who waits for a record looks for it after each one. */
  const looks = new Set<() => void>();
  /** Of whom the module read the document. */
  const documents: string[] = [];
  const openDatabase = () => {
    const opened = memory.open();
    const transaction: typeof opened.transaction = (work) => {
      const result = opened.transaction(work);
      for (const look of looks) look();
      return result;
    };
    const all: typeof opened.read.all = (...asked) => {
      const rows = opened.read.all(...asked);
      for (const { id, document } of rows) if (document !== undefined) documents.push(String(id));
      return rows;
    };
    return { ...opened, transaction, read: { ...opened.read, all } };
  };
  const create = (mode: Deps["mode"] = "controller") =>
    createSteering({ ...place.deps, mode }, { openDatabase });
  let asked = 0;
  let module: Module & Lifecycle = await create();
  await module.recover();
  const leave = async () => {
    await module.stop();
    module.close();
  };
  t.onTestFinished(async () => {
    await leave();
    database.close();
    memory.discard();
  });

  const works = worksIn(database, clock);
  const find = (id: string) => {
    const row = database.read.one("SELECT * FROM tickets WHERE id = ?", id);
    return row && keptIn<Ticket>(row);
  };
  const recorded = (check: () => void) =>
    new Promise<void>((resolve) => {
      const look = () => {
        try {
          check();
        } catch {
          // It is not there yet. If it never is, the test reaches its limit.
          return;
        }
        looks.delete(look);
        // The operation that recorded it ends first. Until then, to wake the loop would only make it wait.
        setImmediate(resolve);
      };
      looks.add(look);
      look();
    });
  const cycle = () =>
    recorded(() => {
      const now = textOf(clock.now());
      const row = database.read.one("SELECT started_at, ended_at FROM cycle");
      expect(row).toEqual({ started_at: now, ended_at: now });
    });

  return {
    ...place,
    database,
    documents,
    module: () => module,
    /** Over the same records, as a new Controller. */
    restart: async (mode?: Deps["mode"]) => {
      await leave();
      module = await create(mode);
      await module.recover();
      return module;
    },
    /** Until the module records what passes the check. What it does before that is real I/O, and takes any time. */
    recorded,
    /** Lets the cycle of now end: it does real I/O. */
    cycle,
    /** One cycle after another, a minute apart. */
    cycles: async (count: number) => {
      for (let index = 0; index < count; index += 1) {
        await clock.advance(60_000);
        await cycle();
      }
    },
    /** What the module asked GitHub for since the last time, without the token and the identity. */
    asked: () => {
      const calls = provider.calls.filter(({ module: from }) => from !== null);
      return calls.slice(asked, (asked = calls.length));
    },
    /** The Works, for what no other module asks for yet. */
    works,
    /** Why the last Work of the ticket ended, if it did. */
    causeOf: (id: string) => {
      const { work } = works.ofTicket(id).at(-1)!;
      return work === "damaged" ? undefined : work.outcome?.cause.code;
    },
    ticketOf: (issue: Issue) => find(idOf(issue))?.aggregate,
    /** A ticket with an open unit, for who does not care how it entered. Nobody kept its request, and so no run may begin. */
    admit: (issue: Issue) => {
      place.resources.slots.limit = 0;
      const id = idOf(issue);
      const { aggregate: ticket } = find(id)!;
      const open = openUnit(`unit of ${id}`);
      const {
        open_unit,
        definition,
        cycle: number,
        is_observed,
        owes,
      } = columnsOf({ ...ticket, open });
      database.transaction((db) =>
        db.run(
          "UPDATE tickets SET document = ?, open_unit = ?, definition = ?, cycle = ?, is_observed = ?, owes = ? WHERE id = ?",
          JSON.stringify({ ...ticket, open }),
          open_unit,
          definition,
          number,
          is_observed,
          owes,
          id,
        ),
      );
      return id;
    },
    /** Opens a unit in a new ticket, without the entry. Answers how the team knows it, and how to end it: nobody decides that yet. */
    bind: (number: number, change: Partial<Binding>) => {
      const tickets = ticketsIn(database, clock);
      const id = ticketId(1, String(number));
      const reference = `acme/app#${number}`;
      const page = { reference, title: "", url: "", editedAt: null, foreignPullRequest: null };
      const now = textOf(clock.now());
      const observation = { kind: "observed", sentAt: now, item: { kind: "gone" } } as const;
      const seen = { observation, page };
      const identity = { source: 1, node: `I_${number}`, number, createdAt: now };
      tickets.create(id, newTicket(identity, seen, null));
      const { binding, request } = openUnit("any", change);
      tickets.admit(id, (ticket, drawn) =>
        admitted(ticket, { ...seen, binding, request, readTo: null }, drawn, now),
      );
      return { use: `${reference} (w1)`, end: () => tickets.update(id, unitEnded) };
    },
    /** What a decision of the Factory owes to the ticket: nobody decides it yet. */
    owe: (issue: Issue, ...intentions: readonly Intention[]) => {
      const now = textOf(clock.now());
      ticketsIn(database, clock).update(idOf(issue), (ticket, draw) =>
        owing(ticket, intentions, { draw, now }),
      );
    },
    /** The folder has each file that the records mention, and no other. */
    expectFiles: async () => {
      const files = await readdir(join(place.deps.directory, "contents"));
      const mentioned = ticketsIn(database, clock).mentioned()!;
      expect(files.toSorted()).toEqual([...mentioned].toSorted());
    },
    /** What is true at the end of every case: nothing broke, and each column is the one of its document. */
    expectSound: () => {
      expect(provider.problems).toEqual([]);
      expect(failures(database)).toEqual([]);
      const tickets = database.read.all("SELECT * FROM tickets").map(keptIn<Ticket>);
      for (const { aggregate, columns } of tickets) expect(columns).toEqual(columnsOf(aggregate));
      const all = database.read.all("SELECT * FROM works").map(keptIn<Work>);
      for (const { aggregate, columns } of all) expect(columns).toEqual(workColumnsOf(aggregate));
      const tables = ["tickets", "works", "sources", "cycle", "tracker_readings", "tracker_calls"];
      const records = tables.map((name) => database.read.all(`SELECT * FROM ${name}`));
      const said = place.world.issues.map(({ comments }) => comments);
      const written = inspect([records, logged, said], { depth: 20, maxStringLength: null });
      expect(written).not.toContain(token);
    },
  };
}
