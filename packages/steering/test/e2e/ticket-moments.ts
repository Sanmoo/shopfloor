import type { TestContext } from "vitest";
import { sampleTicket, type TicketMoment } from "../../api-test/ticket-situation.ts";
import { refusals, waits } from "../../src/domain/texts/entry.ts";
import { outOfRange, wasLimited } from "../../src/domain/texts/reply.ts";
import {
  attempted,
  type Effect,
  type Intention,
  newEffect,
  refused,
} from "../../src/domain/ticket/effect.ts";
import type { Item } from "../../src/domain/ticket/observation.ts";
import { type Evaluation, observed, type Ticket } from "../../src/domain/ticket/ticket.ts";
import { canceled } from "../../src/domain/work/work.ts";
import { ended } from "../../src/domain/work/outcome.ts";
import { label } from "../application/installation.ts";
import {
  limited,
  limitStop,
  notices,
  recordingFor,
  today,
  withNotice,
  withRun,
  workOf,
} from "./recording.ts";

const { openUnit: unit, cycles } = sampleTicket();
const first = cycles[0]!.unit;
const removed = { code: "label-removed", text: "" };

/** The real module, over the three tickets of the list. */
export async function ticketsFor(t: TestContext) {
  const place = await recordingFor(t);
  const { tickets, records, cycleEnded, command, operatingCondition } = place;
  const evaluation: Evaluation = {
    observation: 1,
    definition: null,
    cycle: null,
    at: today("04:01"),
    refusals: [
      {
        ...refusals.previousOpen({ cycle: 1, url: "https://github.com/acme/app/pull/7" }),
        since: today("04:01"),
      },
    ],
    waits: null,
    trouble: null,
  };
  place.ticket(40, "Trocar o logotipo", null, { evaluation });
  const id = place.ticket(41, "Somar dois números", { unit: unit!, cycle: 2, sequence: 2 });
  place.ticket(7, "Página em branco", null);
  const over = canceled(workOf(id, 1), removed);
  place.work(first, ended(over, cycles[0]!.endedAt!));
  const work = withRun(workOf(id, 2, 2), "r1", { doing: "stopped", stops: [limitStop] });
  place.work(unit!, work);
  const change = (decide: (ticket: Ticket) => Ticket) => tickets.update(id, decide);
  change((ticket) => withNotice(ticket, notices.limit));
  const limit = {
    kind: "read",
    act: { type: "limit", limit: { limit: "minutes", value: 480 } },
  } as const;
  command(id, {
    by: "ana",
    at: today("05:00"),
    text: "limit minutes 480",
    asks: limit,
    answer: wasLimited(2, "minutes", [240, 480]),
  });
  command(id, {
    by: "bia",
    at: today("05:10"),
    text: "limit cost 0",
    asks: { kind: "out-of-range", limit: "cost", form: "limit cost <n>" },
    answer: outOfRange("acme/app#41", "cost", "limit cost <n>"),
  });

  const item: Extract<Item, { kind: "found" }> = {
    kind: "found",
    isOpen: true,
    isInSource: true,
    hasSubIssues: false,
    labels: [label],
  };
  const see = (seen: Item) =>
    change((ticket) =>
      observed(
        ticket,
        {
          observation: { kind: "observed", sentAt: today("07:03"), item: seen },
          page: null,
        },
        { label, now: today("07:03") },
      ),
    );
  const failed = { ...limited, retryAt: today("07:15"), isLimited: false };
  /** The label admitted nobody yet. */
  const enter = (found: Partial<Evaluation>) => {
    change((ticket) => ({
      ...withNotice(ticket, null),
      open: null,
      cycles: 1,
      evaluation: { ...evaluation, refusals: [], ...found },
    }));
    place.database.transaction((db) => db.run("DELETE FROM works WHERE id = ?", unit!));
  };
  const owe = (intention: Intention, since: string, step = (effect: Effect) => effect) =>
    change((ticket) => {
      const effect = newEffect(notices.limit.id, intention, { now: today(since), readFrom: null });
      return { ...ticket, effects: [step(effect)] };
    });
  const notice = { type: "notice" } as const;
  const claim = { type: "claim", cycle: 2, unit: unit!, readAt: "", label } as const;
  const sent = (effect: Effect, nextAt: string | null) => ({
    ...attempted(effect, today("06:10")),
    nextAt,
  });
  const facts: Readonly<Record<TicketMoment, () => void>> = {
    "the one of the sample": () => {},
    "GitHub said nothing about it": () => cycleEnded({ unread: { [id]: failed } }),
    "the last reading failed": () => cycleEnded({ trouble: failed }),
    "GitHub limited the calls": () => cycleEnded({ trouble: limited }),
    "the label was taken away": () => see({ ...item, labels: [] }),
    "it has sub-issues": () => see({ ...item, hasSubIssues: true }),
    "it is gone": () => see({ kind: "gone" }),
    "it was closed": () => see({ ...item, isOpen: false }),
    "it was refused": () => enter({ refusals: evaluation.refusals }),
    "the Installation is stopping, and it did not enter": () => {
      enter({});
      operatingCondition.isStopping = true;
    },
    "without a Definition, it does not enter": () => enter({ waits: waits.definitionUnavailable }),
    "the label of before is still there": () => enter({ waits: waits.labelBeingRemoved }),
    "the whole of it could not be read": () =>
      enter({ waits: waits.readingFailed(today("07:15")) }),
    "nobody knows where the other pull request went": () =>
      enter({ waits: waits.previousUndetermined(1) }),
    "commands that are not over": () => {
      place.works.update(unit!, (current) => canceled(current, removed));
      const asks = { kind: "read", act: { type: "cancel" } } as const;
      command(id, { by: "ana", at: today("07:00"), text: "cancel", asks, answer: "pending" });
      command(id, { by: "bia", at: today("07:01"), text: "limit cost 60", asks, answer: null });
    },
    "an agent asked for a person": () => change((ticket) => withNotice(ticket, notices.asked)),
    "an effect that is due": () => owe(claim, "04:00"),
    "an effect that waits for the Installation": () => {
      owe(notice, "06:10");
      operatingCondition.isStopping = true;
    },
    "an effect that may be there": () =>
      owe(notice, "06:10", (effect) => sent(effect, today("06:15"))),
    "an effect that stopped without an answer": () =>
      owe(notice, "06:10", (effect) => sent(effect, null)),
    "an effect that GitHub refused": () =>
      owe(notice, "06:10", (effect) =>
        refused(effect, "Resource not accessible by integration", today("06:11")),
      ),
  };
  return { ...place, id, units: [first, unit!] as const, facts, change, records };
}
