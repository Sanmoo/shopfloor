import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { textOf } from "@factory/shared/clock";
import { expect, test, type TestContext } from "vitest";
import {
  ticketCommandsContractTests,
  ticketCommandsStandIn,
} from "../../api-test/ticket-commands.ts";
import { cycleIn, ticketsIn } from "../../src/adapters/records.ts";
import { readCommand } from "../../src/domain/commands/command.ts";
import { noCycle } from "../../src/domain/cycle.ts";
import {
  alreadyInterrupted,
  notInterrupted,
  outOfRange,
  pendingText,
  wasCanceled,
  wasDelivered,
  wasInterrupted,
  wasLimited,
  wasResumed,
} from "../../src/domain/texts/reply.ts";
import type { WorkAct } from "../../src/domain/commands/given.ts";
import { admitted } from "../../src/domain/ticket/entry.ts";
import { newTicket } from "../../src/domain/ticket/ticket.ts";
import { registered, runAsked } from "../../src/domain/work/work.ts";
import { label } from "../application/installation.ts";
import { openUnit } from "../open-unit.ts";
import { asked, newWork, spent } from "../runs.ts";
import { steeringFor } from "./steering.ts";

const ticket = "acme/a#41";

ticketCommandsContractTests("stand-in", async () => {
  const commands = ticketCommandsStandIn();
  commands.tickets.set(ticket, "known");
  let agent: "at work" | "still" = "at work";
  let mode: "controller" | "cli" = "controller";
  let isMerged = false;
  let isInterrupted = false;
  const limits = { minutes: 240, cost: 30_000_000 };
  const answerTo = (act: WorkAct) => {
    switch (act.type) {
      case "limit": {
        const { limit, value } = act.limit;
        const before = limits[limit];
        limits[limit] = value;
        return wasLimited(1, limit, [before, value]);
      }
      case "cancel": {
        const isPending = agent === "at work" || mode === "cli";
        if (isPending) return { kind: "pending", text: pendingText("cancel", "activity") } as const;
        return isMerged ? wasDelivered(1, 7) : wasCanceled(1);
      }
      case "interrupt": {
        const isAlready = isInterrupted;
        isInterrupted = true;
        return isAlready ? alreadyInterrupted(1) : wasInterrupted(1, ticket);
      }
      case "resume": {
        const isAlready = !isInterrupted;
        isInterrupted = false;
        return isAlready ? notInterrupted(1) : wasResumed(newWork(ticket), "na fila");
      }
    }
  };
  commands.answerTo = (text) => {
    const reading = readCommand(text);
    if (reading.kind === "malformed")
      return { kind: "malformed", forms: [`factory ticket ${ticket} cancel — one`] };
    return reading.kind === "read"
      ? answerTo(reading.act as WorkAct)
      : outOfRange(ticket, reading.limit, reading.form);
  };
  return {
    async open(opened = "controller") {
      mode = opened;
      commands.isStopping = false;
      return commands;
    },
    late: (answer) => answer,
    rest: async () => void (agent = "still"),
    merge: () => void (isMerged = true),
    damage: () => void commands.tickets.set(ticket, "unreadable"),
    stop: () => void (commands.isStopping = true),
    restore: () => void (commands.epoch += 1),
  };
});

/** The real module, with a Work whose agent is at work. GitHub is never read: no Configuration was applied. */
async function commandedFor(t: TestContext) {
  const place = await steeringFor(t);
  const { clock, database, works, engineering, pollingCadence, entry } = place;
  entry.isOpen = true;
  pollingCadence.values = null;
  const now = textOf(clock.now());
  const tickets = ticketsIn(database, clock);
  const source = { name: "a-issues", declared: "acme/a", label, isToFind: false, trouble: null };
  const found = { number: 1, node: "R_1", name: "acme/a", hasIssues: true };
  cycleIn(database).saveCycle({ ...noCycle, startedAt: now, endedAt: now }, [{ ...source, found }]);
  const id = "github:1:41";
  const page = { reference: ticket, title: "", url: "", editedAt: null, foreignPullRequest: null };
  const item = { isOpen: true, isInSource: true, hasSubIssues: false, labels: [label] };
  const observation = { kind: "observed", sentAt: now, item: { kind: "found", ...item } } as const;
  tickets.create(
    id,
    newTicket(
      { source: 1, node: "I_41", number: 41, createdAt: now },
      { observation, page },
      label,
    ),
  );
  const { binding, request } = openUnit("any");
  tickets.admit(id, (current, drawn) =>
    admitted(current, { observation, page, binding, request, readTo: null }, drawn, now),
  );
  // Nobody writes in a ticket that nobody reads.
  tickets.update(id, (current) => ({ ...current, effects: [] }));
  const { unit } = (tickets.find(id) as Exclude<ReturnType<typeof tickets.find>, "damaged">)!.open!;
  works.create(unit, registered(runAsked(newWork(id), asked("r1")), "factory/41"));
  engineering.changeSituation.kept.set(unit, sampleChange());
  engineering.readinessSituation.kept.set(unit, sampleReadiness());
  engineering.pullRequestIntegration.kept.set(unit, { kind: "open" });
  return { ...place, unit };
}

ticketCommandsContractTests("real", async (t) => {
  const place = await commandedFor(t);
  const { unit, module, restart, clock, engineering, operatingCondition, database, epoch } = place;
  return {
    async open(mode = "controller") {
      operatingCondition.isStopping = false;
      const opened = await restart(mode);
      if (mode === "controller") opened.start();
      return opened.ticketCommands;
    },
    async late(answer) {
      let isWaiting = true;
      const ended = answer.finally(() => (isWaiting = false));
      const from = clock.elapsed();
      while (isWaiting) await clock.advance(1000);
      const heard = await ended;
      // The 20 seconds are only for who hears nothing.
      if (heard.kind !== "pending" && clock.elapsed() - from >= 20_000)
        throw new Error(`${heard.kind} only after 20 seconds`);
      return heard;
    },
    async rest() {
      const at = textOf(clock.now());
      const head = { unit, run: "r1", number: 1, at, spent };
      await module().runEndings.ended({ ...head, retained: null });
    },
    merge() {
      const integration = { kind: "integrated" } as const;
      engineering.pullRequestIntegration.kept.set(unit, integration);
      engineering.readinessSituation.kept.set(
        unit,
        sampleReadiness({ state: "integrated", integration }),
      );
    },
    damage: () => database.transaction((db) => db.run("UPDATE tickets SET document = '!'")),
    stop: () => void (operatingCondition.isStopping = true),
    restore: () => epoch.advance(),
  };
});

test("what could not be decided without a Controller is decided by the loop of the next start", async (t) => {
  const place = await commandedFor(t);
  const { database, clock, works, unit, restart, recorded, logged, expectSound } = place;
  const tickets = ticketsIn(database, clock);
  const change = (sql: string) => database.transaction((db) => db.run(sql));
  change("CREATE TRIGGER full BEFORE UPDATE ON works BEGIN SELECT RAISE(ABORT, 'full'); END");
  const { ticketCommands } = await restart("cli");
  const command = { id: "1-c1", author: "ana" };
  expect(await ticketCommands.give({ command, ticket, text: "interrupt" })).toEqual({
    kind: "pending",
    text: pendingText("interrupt", "controller"),
  });
  expect(logged).toMatchObject([{ code: "command-not-decided", command: "1-c1" }]);
  change("DROP TRIGGER full");

  (await restart()).start();
  await recorded(() => {
    expect(tickets.replyTo("1-c1")).toMatchObject({ kind: "accepted" });
  });
  expect(works.find(unit)).toMatchObject({ restrictions: [{ code: "interrupted" }] });
  expect(tickets.owing()).toEqual([]);
  expectSound();
});
