import { expect, test } from "vitest";
import type { Notice } from "../../src/domain/work/due.ts";
import { evaluated, type RunReading } from "../../src/domain/work/evaluation.ts";
import { environmentNeeded, environmentReleased, runEnded } from "../../src/domain/work/events.ts";
import { ended, mergeSeen } from "../../src/domain/work/outcome.ts";
import { shownAs } from "../../src/domain/work/status.ts";
import type { StatusCode } from "../../src/domain/texts/status.ts";
import {
  canceled,
  controlled,
  interrupted,
  runAsked,
  runOver,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, newWork, nothingFound, over, published, spent } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const later = "2026-12-26T10:01:00.000Z";
const cause = { code: "one", text: "one" };
const notice = (code: string): Notice => ({ number: 1, code });
const person = notice("work-limit");
const atRisk = notice("progress-at-risk");

type Activity = RunReading["occurrences"][number];
const activity = (state: Activity["state"], code?: string, until: string | null = null) => ({
  state,
  delay: code === undefined ? null : { reason: { code }, until },
});
const quota = activity("waiting", "model-quota", "2026-12-26T15:00:00.000Z");
const quotaAndStop = { ...quota, state: "stopped" } as const;
const uncertain = activity("waiting", "publication-uncertain");
const done = activity("done");
const stop = {};

const fresh = newWork("github:1:7");
const starting = runAsked(fresh, asked("r1"));
/** It gave its slot back. */
const withoutSlot = environmentReleased(starting, { run: "r1", number: 1 }, asked("r1").allocation);
const reading =
  (work: Work) =>
  (
    occurrences: readonly Activity[],
    stops: readonly object[] = [],
    notices: readonly Notice[] = [],
  ) =>
    evaluated(
      work,
      { ...nothingFound, run: { spent, occurrences, stops, native: [] } },
      { notices, now },
    );
const inSlot = reading(starting);
const outside = reading(withoutSlot);
const hold = (work: Work) => interrupted(work, now);
const unread = (work: Work) =>
  controlled(work, { withdrawal: null, deliveredElsewhere: null, isKnown: false }, now);
const need = (work: Work) => environmentNeeded(work, { run: "r1", number: 2 }, "need-1");
const end = { outcome: "complete", show: [] } as const;
const concluded = runEnded(
  starting,
  { run: "r1", number: 1 },
  { outcome: "concluded", spent },
  { end },
);
const isEnding = canceled(starting, cause);
const isEnded = ended(canceled(fresh, cause), now);
const delivered = { kind: "delivered", cause } as const;

type Row = readonly [name: string, work: Work, notices?: readonly Notice[]];
/** In the order in which the first one that holds counts: after the one that says it alone, one in which the next one holds too. */
const table: Readonly<Record<StatusCode, readonly [text: string, ...rows: readonly Row[]]>> = {
  delivered: [
    "entregue",
    ["it was delivered", { ...isEnded, outcome: delivered }],
    ["it was delivered, and something still ends", { ...isEnding, outcome: delivered }],
  ],
  canceled: [
    "cancelado: a Factory não cuida mais deste Trabalho",
    ["it ended without a delivery", isEnded],
  ],
  canceling: [
    "cancelando",
    ["nothing acts for it, and it still has to end", canceled(fresh, cause)],
    ["a person had told it to stop, and its run has a slot", canceled(hold(starting), cause)],
  ],
  interrupted: [
    "interrompido",
    ["a person told it to stop", hold(fresh)],
    ["the agent did not stop yet", hold(starting)],
  ],
  running: [
    "em execução",
    ["it has a slot, and nobody knows of the run yet", starting],
    ["it gave its slot back, and nobody asked how it is since then", withoutSlot],
    ["who publishes needs none", outside([done, activity("in-progress")])],
    ["a notice waits for a person", inSlot([]), [person]],
    ["a ticket without a reading lets it end what it does", unread(starting)],
    ["who publishes ends it too", unread(outside([activity("in-progress")]))],
    ["not only the answer of a publication is missing", outside([uncertain, activity("due")])],
    ["it goes from a step to the next", outside([done])],
    ["the next step is to begin", outside([done, activity("due")])],
    ["a stop of one step does not hold another", outside([activity("due")], [stop])],
    [
      "a stop of one step, which a notice tells, does not hold another",
      inSlot([activity("stopped"), activity("in-progress")], [stop]),
      [person],
    ],
    ["it stopped in its slot, and the notice is still to come", inSlot([], [stop])],
  ],
  "waits-person": [
    "parado, espera uma pessoa",
    ["a notice says so", withoutSlot, [person]],
    ["the slot only keeps what may be lost", starting, [atRisk]],
    ["it stopped, and its slot is still to be given back", inSlot([], [stop]), [person]],
    ["the ticket has no reading either", unread(withoutSlot), [person]],
    ["it stopped, and the notice is still to come", outside([activity("stopped")], [stop])],
    ["a limit ended while it waited for the quota", outside([quotaAndStop], [stop])],
  ],
  "waits-reading": [
    "espera uma leitura do Ticket ou do PR",
    ["the ticket has no reading", unread(withoutSlot)],
    ["nobody knows where it was merged", mergeSeen(concluded, "undetermined", now)],
    ["there is no quota either", unread(outside([quota]))],
    ["the run that is due cannot begin", unread(fresh)],
  ],
  "waits-quota": [
    "espera a cota do modelo até 2026-12-26 15:00 UTC",
    ["an activity has no model", outside([quota])],
    ["it asks for a slot too", need(outside([quota]))],
  ],
  queued: [
    "na fila",
    ["it was just born", fresh],
    ["the run asks for an environment", need(withoutSlot)],
    ["the run ended, and did not do what was asked", runOver(starting, "r1", over)],
    ["the answer of a publication is missing too", need(outside([uncertain]))],
  ],
  "waits-checks": [
    "espera o GitHub confirmar a publicação",
    ["only the answer is missing", outside([done, uncertain])],
    ["what a step left behind stopped it too", outside([done, uncertain], [stop])],
  ],
  "waits-review": ["espera a revisão do PR", ["the run concluded", concluded]],
};

test.for(
  Object.entries(table).flatMap(([code, [text, ...rows]]) =>
    rows.map(([name, work, notices = []]) => ({ code, text, name, work, notices })),
  ),
)("$code: $name", ({ code, text, work, notices }) => {
  expect(shownAs(work, notices, later).shown).toMatchObject({ code, text });
});

test("a state is dated from when it began, and not from each look", () => {
  const waiting = outside([quota]);
  expect(waiting.shown).toMatchObject({ code: "waits-quota", since: now });
  expect(shownAs(waiting, [], later)).toBe(waiting);
  // The quota comes back later than it seemed: it is still the same wait.
  const until = "2026-12-26T16:00:00.000Z";
  const longer = evaluated(
    waiting,
    {
      ...published,
      run: {
        spent,
        occurrences: [{ ...quota, delay: { ...quota.delay!, until } }],
        stops: [],
        native: [],
      },
    },
    { notices: [], now: later },
  );
  expect(longer.shown).toEqual({
    code: "waits-quota",
    text: "espera a cota do modelo até 2026-12-26 16:00 UTC",
    since: now,
  });
  expect(shownAs(hold(longer), [], later).shown.since).toBe(later);
  expect(ended(canceled(fresh, cause), later).shown).toMatchObject({
    code: "canceled",
    since: later,
  });
});
