import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { TicketReading } from "@factory/execution/api/ticket-reading";
import type { ToolAnswer } from "@factory/execution/api/types";
import { asked, kept, type Outcome } from "../domain/readings.ts";
import { sourceOf } from "../domain/source.ts";
import { pageOf, type Problem, problemTexts } from "../domain/texts/reading.ts";
import { referenceIn } from "../domain/ticket/reference.ts";
import { capture } from "../domain/ticket/request.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import type { Refusal } from "../domain/trouble.ts";
import { readWhole } from "./numbered.ts";
import type {
  Contents,
  CycleRecords,
  ReadingRepository,
  TicketRepository,
  Tracker,
} from "./ports.ts";
import { nameIn } from "./reading.ts";

/** What answers in 5 minutes gives the tracker this much. */
const mostSeconds = 4 * 60;
const failed: Refusal = { kind: "failed", notBefore: null };
const unavailable = {
  kind: "tool-error",
  text: problemTexts({ reference: "", source: "" }).unavailable,
} as const;
type Activity = { readonly unit: string; readonly occurrence: string };

/** The number of an item of the source, by any of the names that the source had since the ticket entered. */
function itemOf(ticket: Ticket, reference: string): number | Problem {
  const asked = referenceIn(reference);
  if (asked === null) return "invalid-reference";
  const { repository, number } = asked;
  const names = [nameIn(ticket.page.reference), ticket.open!.binding.repository];
  const isInSource =
    repository === null || names.some((name) => name.toLowerCase() === repository.toLowerCase());
  return isInSource ? number : "outside-source";
}

/** What an agent reads of the tracker: the request of its own ticket, as it was admitted, and other items of the same source. */
export function createTicketReading(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly readings: ReadingRepository;
  readonly contents: Contents;
  readonly tracker: Tracker;
  readonly operatingCondition: OperatingCondition;
  readonly within: <T>(seconds: number, work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
}): TicketReading {
  const { tickets, records, readings, contents, tracker, operatingCondition, within } = deps;
  /** The readings of now. Who asks meanwhile waits for the same one: another one would spend the same questions again. */
  const ongoing = new Map<string, ReturnType<typeof readItem>>();

  /** Asks the tracker for an item, and keeps it for the whole unit. */
  async function readItem(
    ticket: Ticket,
    number: number,
    { unit, occurrence }: Activity,
  ): Promise<{ readonly digest: string } | Problem> {
    const source = sourceOf(records.sources(), ticket.source)?.found;
    if (!source || (await operatingCondition.check({ act: "observe" })).kind === "withheld")
      return "unavailable";

    let isSpent = false;
    async function ask<T>(question: () => Promise<T>): Promise<T | Refusal> {
      readings.update(unit, (current) => {
        const next = asked(current, occurrence);
        isSpent = next === current;
        return next;
      });
      return isSpent ? failed : await question();
    }
    const place = { node: source.node, repository: ticket.source, number };
    const read = await within(mostSeconds, (signal) => readWhole({ tracker, ask, signal }, place));
    if (read.kind === "failed" || read.kind === "limited")
      return isSpent ? "read-limit" : "unavailable";
    if (read.kind !== "read") return read.kind;

    const { text, length, cuts } = capture(read.content);
    // Before the record that mentions it. Without the record, the next start removes it.
    const digest = await contents.add(text);
    const reading = { digest, length, cuts, readAt: read.content.readAt };
    return readings.update(unit, (current) => kept(current, number, reading)).items[number]!;
  }

  function keptOf(unit: string, item: number) {
    const known = readings.find(unit);
    return known === "damaged" ? "unavailable" : known.items[item];
  }

  async function find(
    ticket: Ticket,
    item: number,
    activity: Activity,
  ): Promise<{ readonly digest: string } | Problem> {
    if (item === ticket.number) return ticket.open!.request;
    const known = keptOf(activity.unit, item);
    if (known) return known;
    const key = JSON.stringify([activity, item]);
    const reading =
      ongoing.get(key) ??
      readItem(ticket, item, activity).finally(() => {
        ongoing.delete(key);
      });
    ongoing.set(key, reading);
    const found = await reading;
    // Another activity may have kept it meanwhile.
    return typeof found === "string" ? (keptOf(activity.unit, item) ?? found) : found;
  }

  async function answerOf(outcome: Outcome): Promise<ToolAnswer> {
    if ("problem" in outcome) return { kind: "tool-error", text: outcome.problem };
    const text = await contents.read(outcome.digest);
    return text === null ? unavailable : pageOf(text, outcome.offset);
  }

  return {
    async read({ unit, run, position, call, reference, offset }) {
      const known = readings.outcomeOf(unit, call);
      if (known) return await answerOf(known);
      const ticket = tickets.withUnit(unit);
      if (!ticket) return unavailable;

      const occurrence = `${run}/${position}`;
      const item = itemOf(ticket, reference);
      const found =
        typeof item === "number" ? await find(ticket, item, { unit, occurrence }) : item;
      const texts = problemTexts({ reference, source: nameIn(ticket.page.reference) });
      const outcome =
        typeof found === "string" ? { problem: texts[found] } : { digest: found.digest, offset };
      // A damaged record keeps nothing. Who repeats the call hears the same: nothing was read either.
      if (readings.find(unit) !== "damaged" && !readings.outcomeOf(unit, call)) {
        const ofSource = typeof item === "number" ? item : null;
        readings.answered({ unit, call, occurrence, item: ofSource }, outcome);
      }
      return await answerOf(readings.outcomeOf(unit, call) ?? outcome);
    },
  };
}
