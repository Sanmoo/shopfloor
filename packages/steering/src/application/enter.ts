import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { DefinitionBinding } from "@factory/definition/api/definition-binding";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { Definition } from "@factory/definition/api/types";
import { readingOf } from "../domain/cycle.ts";
import { sourceOf } from "../domain/source.ts";
import {
  admitted,
  asksNow,
  evaluated,
  isHeldByPrevious,
  isOfOtherHistory,
  mayStillEnter,
  mostComments,
  nothingToEvaluate,
  obstacleIn,
  type Outcome,
  refusalIn,
  unknownSource,
  type Unread,
  unread,
} from "../domain/ticket/entry.ts";
import { hasLabel } from "../domain/ticket/observation.ts";
import { capture, type Captured, type WrittenComment } from "../domain/ticket/request.ts";
import { type Binding, isRecorded, type Ticket } from "../domain/ticket/ticket.ts";
import { later, type Refusal } from "../domain/trouble.ts";
import { isDelivered } from "../domain/work/outcome.ts";
import { outsiderIn } from "./authorship.ts";
import { readAllComments } from "./comments.ts";
import { type Found, sightingOf } from "./observe.ts";
import type { Contents, CycleRecords, TicketRepository, Tracker, WorkRepository } from "./ports.ts";
import type { createPrevious } from "./previous.ts";
import { judge, teamOf } from "./team.ts";
import { readTicket } from "./ticket.ts";

type Whole = Extract<Awaited<ReturnType<Tracker["readIssue"]>>, { kind: "read" }>;
/** What may enter, and what it would be bound to, without the commit: who holds the applied version says it. */
type Candidate = {
  readonly item: Found;
  readonly binding: Omit<Binding, "commit">;
  readonly captured: Captured;
  readonly readTo: string | null;
};

const failed: Refusal = { kind: "failed", notBefore: null };
/** While the Installation stops. */
const untilAnotherStart = { waitSeconds: 60 };

function boundTo(definition: Definition, source: string, item: Found): Candidate["binding"] {
  const { target, admissionLabel: label } = definition.sources[source]!;
  const { repository, base, environment, implementation, allowedDestinations } =
    definition.targets[target]!;
  return {
    definition: definition.version,
    target,
    repository,
    base,
    environment,
    process: implementation,
    limits: definition.processes[implementation]!.limits,
    allowedDestinations,
    label,
    ticketSlug: String(item.number),
    footer: `Closes ${item.page.reference}`,
  };
}

/** GitHub says the second, and not the instant: one of the same second may be of after the reading. */
const mayBeAfter = ({ updatedAt }: WrittenComment, readAt: string): boolean =>
  Temporal.Instant.compare(Temporal.Instant.from(updatedAt).add({ seconds: 1 }), readAt) > 0;

/** Evaluates whether a ticket may enter and, if it may, captures the request and opens the unit. One at a time in the Installation. */
export function createEnter(deps: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly readPrevious: ReturnType<typeof createPrevious>;
  readonly records: CycleRecords;
  readonly tracker: Tracker;
  readonly contents: Contents;
  readonly operatingCondition: OperatingCondition;
  readonly definitionContent: DefinitionContent;
  readonly definitionBinding: DefinitionBinding;
  readonly now: () => string;
}): (id: string, signal: AbortSignal) => Promise<{ readonly waitSeconds: number } | undefined> {
  const { tickets, works, records, tracker, contents, definitionContent, definitionBinding, now } =
    deps;

  const isWithheld = async () =>
    (await deps.operatingCondition.check({ act: "accept" })).kind === "withheld";

  /** The applied one. null: none is, or its copy is damaged. */
  async function readApplied(): Promise<Definition | null> {
    const applied = await definitionContent.applied();
    if (applied.kind === "nothing-applied") return null;
    const kept = await definitionContent.read({ version: applied.version });
    return kept.kind === "read" ? kept.definition : null;
  }

  /** The name of the source of the ticket in this version. null: the last cycle did not read it, or read it by another version. */
  function sourceIn(definition: Definition, id: string, ticket: Ticket): string | null {
    const cycle = records.cycle();
    const source = sourceOf(records.sources(), ticket.source);
    const isKnown = readingOf(id, ticket, cycle, source).kind === "observed" && !source!.isToFind;
    return isKnown && cycle.definition === definition.version ? source!.name : null;
  }

  /** What is in the way, in the ticket or left by other Works of it. null: nothing. */
  async function findObstacle(
    id: string,
    ticket: Ticket,
    { item, body, comments }: Whole,
    written: readonly WrittenComment[],
    signal: AbortSignal,
  ): Promise<Outcome | Unread | null> {
    const knowsUnit = (unit: string) => tickets.knowsUnit(unit);
    const refusal = refusalIn({
      hasSubIssues: item.hasSubIssues,
      foreignPullRequest: item.page.foreignPullRequest,
      hasOtherHistory: written.some((comment) => isOfOtherHistory(comment, ticket, knowsUnit)),
      comments,
    });
    const found = refusal ?? (await deps.readPrevious(id, body, signal));
    if (found === null || "kind" in found) return found;
    // What only this reading saw may be corrected before the next cycle, which would show nothing new.
    const isSeen = isRecorded(ticket, sightingOf(item, ticket.source));
    return { ...found, isOfCycle: found.isOfCycle || !isSeen };
  }

  /** What the whole ticket says, and the request, when nothing in it prevents the entry. */
  async function read(
    id: string,
    ticket: Ticket,
    whole: Whole,
    binding: Candidate["binding"],
    signal: AbortSignal,
  ): Promise<Outcome | Candidate | Unread> {
    const { item, body, comments, lastComment } = whole;
    const { reference, title, url } = item.page;
    const name = reference.slice(0, reference.lastIndexOf("#"));
    const place = { name, number: item.number, purpose: "on-demand", signal } as const;
    const isToRead = comments > 0 && comments <= mostComments;
    const written = isToRead ? await readAllComments(tracker, place, whole) : [];
    if ("kind" in written) return written;

    const obstacle = await findObstacle(id, ticket, whole, written, signal);
    if (obstacle) return obstacle;
    const isOfTeam = teamOf(tracker, place);
    const opened = await outsiderIn(whole.authorship, binding.label, isOfTeam);
    if (!("outsider" in opened)) return opened;

    const readAt = item.sentAt;
    // The ones that were there with the rest. Another one is not part of what the label authorized.
    const before = written.filter(({ id }) => id <= lastComment);
    const there = await judge(before, isOfTeam);
    if ("kind" in there) return there;
    if (there.some((comment) => comment.isOfTeam && mayBeAfter(comment, readAt))) return failed;
    return {
      item,
      binding,
      captured: capture({
        reference,
        title,
        state: "open",
        url,
        readAt,
        version: "R1",
        ...opened,
        body,
        comments: there,
      }),
      readTo: written.map(({ createdAt }) => createdAt).reduce(later, "") || null,
    };
  }

  async function evaluate(
    id: string,
    ticket: Ticket,
    signal: AbortSignal,
  ): Promise<Outcome | Candidate> {
    const startedAt = now();
    const definition = await readApplied();
    const obstacle = obstacleIn(ticket, definition !== null);
    if (obstacle) return obstacle;
    const source = sourceIn(definition!, id, ticket);
    if (source === null) return unknownSource;
    const left = isHeldByPrevious(ticket, definition!.version)
      ? await deps.readPrevious(id, null, signal)
      : null;
    const settle = <Found extends object>(found: Found | Unread) =>
      "kind" in found ? unread(ticket, found, startedAt) : found;
    if (left) return settle(left);

    const whole = await tracker.readIssue({ node: ticket.node, signal });
    if (whole.kind !== "read") return unread(ticket, whole, startedAt);
    const { item } = whole;
    const binding = boundTo(definition!, source, item);
    const isAsked =
      item.isOpen && item.repository === ticket.source && hasLabel(item.labels, binding.label);
    if (!isAsked) return nothingToEvaluate;
    const found = await read(id, ticket, whole, binding, signal);
    return settle(found);
  }

  /** Engineering may have told it while the rest was read, and the ticket did not hear it yet. */
  const isAnyDelivered = (id: string): boolean =>
    works.ofTicket(id).some(({ work }) => work !== "damaged" && isDelivered(work));

  /** null: it entered. */
  async function admit(
    id: string,
    ticket: Ticket,
    { item, binding, captured, readTo }: Candidate,
  ): Promise<Outcome | null> {
    const { text, length, cuts } = captured;
    // Before the record that mentions it. Without the record, the next start removes it.
    const digest = await contents.add(text);
    const request = { digest, title: item.page.title, length, cuts, readAt: item.sentAt };
    const bound = await definitionBinding.whileApplied(async ({ version, commit }) => {
      if (version !== binding.definition) return false;
      // Nothing waits from here on.
      if (!mayStillEnter(readTicket(tickets, id), ticket) || isAnyDelivered(id)) return false;
      const admission = {
        ...sightingOf(item, ticket.source),
        binding: { ...binding, commit },
        request,
        readTo,
      };
      tickets.admit(id, (current, drawn) => admitted(current, admission, drawn, now()));
      return true;
    });
    if (bound.kind === "nothing-applied") return obstacleIn(ticket, false);
    return bound.result ? null : nothingToEvaluate;
  }

  return async (id, signal) => {
    if (await isWithheld()) return untilAnotherStart;
    const ticket = readTicket(tickets, id);
    const { definition, endedAt: cycle } = records.cycle();
    const basis = { observation: ticket.observations, definition, cycle, at: now() };
    const found = await evaluate(id, ticket, signal);
    // What a stop cut is not a failure.
    if (signal.aborted) return undefined;
    // The readings may have taken long.
    if ("captured" in found && (await isWithheld())) return untilAnotherStart;
    const outcome = "captured" in found ? await admit(id, ticket, found) : found;
    if (outcome && asksNow(readTicket(tickets, id)))
      tickets.update(id, (current) => evaluated(current, outcome, basis));
    return undefined;
  };
}
