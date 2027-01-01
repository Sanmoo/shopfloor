import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import type { TestContext } from "vitest";
import {
  sampleUnit,
  sampleWork,
  sampleWorks,
  type WorkMoment,
} from "../../api-test/work-situation.ts";
import type { Notice } from "../../src/domain/ticket/notice.ts";
import { ended, mergeSeen } from "../../src/domain/work/outcome.ts";
import { shownAs } from "../../src/domain/work/status.ts";
import {
  canceled,
  type FailedStep,
  owing,
  restricted,
  type SlotRequest,
  withPullRequest,
  type Work,
} from "../../src/domain/work/work.ts";
import {
  finishedRun,
  limitStop,
  notices,
  recordingFor,
  today,
  withNotice,
  withRun,
  workOf,
} from "./recording.ts";

const { currentRun } = sampleWork();
const removed = { code: "label-removed", text: "a label `ready-for-agent` foi retirada" };
const pullRequest = { number: 7, url: "https://github.com/acme/app/pull/7" };
const unitOf = (title: string) =>
  Object.values(sampleWorks)
    .flat()
    .find(({ ticket }) => ticket.title === title)!.unit;

/** With what the team reads of it since then. */
const since = (time: string, work: Work, open: Notice | null = null): Work => {
  const all = open === null ? [] : [{ number: open.number, code: open.about.facts.code }];
  return shownAs(work, all, today(time));
};
/** It has to begin another run. */
const waiting = (work: Work, refusal: string | null = null, change: Partial<Work> = {}): Work => {
  const slot: SlotRequest | null = refusal === null ? null : { id: "slot", refusal };
  const shown = { code: "running", text: "em execução", since: today("04:10") } as const;
  return { ...finishedRun(work), shown, seeks: "run", slot, ...change };
};
const reviewed = (work: Work): Work => ({
  ...finishedRun(withPullRequest(work, pullRequest)),
  isAttended: true,
});
const failed = (step: FailedStep["step"], change: Partial<FailedStep>): FailedStep => ({
  step,
  failures: 2,
  since: today("06:10"),
  retryAt: today("07:15"),
  code: null,
  reason: null,
  ...change,
});
const interrupt = (work: Work, time: string) => restricted(work, "interrupted", today(time));

/** The real module, over the ticket 41 and its `w2`. */
export async function worksFor(t: TestContext) {
  const place = await recordingFor(t);
  const { tickets, engineering, execution, operatingCondition } = place;
  const open = { unit: sampleUnit, cycle: 2, sequence: 2 };
  const id = place.ticket(41, "Somar dois números", open);
  const born = workOf(id, 2, 2);
  const running = (seen: Parameters<typeof withRun>[2]) => withRun(born, currentRun!, seen);
  /** Until the module begins, nobody would read anything. */
  let isGoing = false;
  /** There is the Work, with what the ticket says of it. */
  const keep = (work: Work, notice: Notice | null = null) => {
    tickets.update(id, (ticket) => withNotice(ticket, notice));
    place.work(sampleUnit, work);
  };
  /** Engineering read the pull request then. */
  function readAt(instant: string | null) {
    keep(since("06:10", reviewed(born)));
    engineering.changeSituation.kept.set(
      sampleUnit,
      sampleChange({ pullRequest, readAt: instant }),
    );
    engineering.readinessSituation.kept.set(sampleUnit, sampleReadiness());
    isGoing = true;
  }
  const first = () => {
    const other = { unit: unitOf("Trocar o logotipo"), cycle: 1, sequence: 1 };
    const ticket = place.ticket(44, "Trocar o logotipo", other);
    const work = { ...workOf(ticket, 1), seeks: "run", slot: { id: "s", refusal: "no-slot" } };
    place.work(other.unit, since("04:00", work as Work));
  };
  const queued = (work: Work) => () => keep(since("06:10", work));
  const facts: Readonly<Record<WorkMoment, () => void>> = {
    "the one of the sample": () =>
      keep(
        since("06:10", running({ doing: "stopped", stops: [limitStop] }), notices.limit),
        notices.limit,
      ),
    "its agent works": () =>
      keep(since("04:10", running({ allocation: "a", doing: "in-progress" }))),
    "somebody interrupted it": () =>
      keep(since("06:30", interrupt(running({ doing: "goes-on" }), "06:30"))),
    "GitHub does not answer": () =>
      keep(since("06:30", restricted(running({}), "authorization-inconclusive", today("06:30")))),
    "it waits for the quota": () =>
      keep(since("06:10", running({ doing: "waits-quota", until: today("12:00") }))),
    "it waits for GitHub to confirm its publication": () =>
      keep(since("06:10", running({ doing: "waits-checks" }))),
    "it waits for the review": () => keep(since("06:10", reviewed(born))),
    "somebody closed its pull request": () =>
      keep(since("06:10", { ...reviewed(born), isPullRequestClosed: true })),
    "nobody reads its pull request any more": () => readAt(today("06:20")),
    "nobody ever read its pull request": () => readAt(null),
    "its pull request went to another branch": () => {
      const merged = mergeSeen(reviewed(born), { pullRequest: 7, branch: "release" }, "");
      keep(since("06:10", merged, notices.elsewhere), notices.elsewhere);
    },
    "it is being canceled": () =>
      keep(since("07:00", canceled(running({ doing: "stopped" }), removed))),
    "it was canceled": () => keep(ended(canceled(reviewed(born), removed), today("07:00"))),
    "it was delivered": () => {
      const merged = mergeSeen(reviewed(born), { pullRequest: 7, branch: null }, "");
      keep(ended(merged, today("07:03")));
    },
    "nobody asked for its slot yet": queued(waiting(born)),
    "there is no free slot": queued(waiting(born, "no-slot")),
    "another one is before it": () => {
      first();
      keep(since("06:10", waiting(born)));
    },
    "somebody interrupted it in the queue": () =>
      keep(since("06:30", interrupt(waiting(born, null, { seeks: null }), "06:30"))),
    "GitHub does not answer, and it is in the queue": () => {
      const work = waiting(born, null, { seeks: null });
      keep(since("06:30", restricted(work, "authorization-inconclusive", today("06:30"))));
    },
    "somebody closed the ticket, and it is in the queue": () => {
      const work = waiting(born, null, { seeks: null });
      keep(since("06:30", restricted(work, "checking-integration", today("06:30"))));
    },
    "a notice keeps it from beginning": () =>
      keep(since("06:10", waiting(born, null, { seeks: null }), notices.request), notices.request),
    "the run of before still stops": queued(
      owing(waiting(born), { to: "resources", kind: "end-allocation", allocation: "a" }),
    ),
    "a step on the way to its run failed": queued(
      waiting(born, null, { failed: failed("register-unit", { code: "name-taken" }) }),
    ),
    "a step on the way to its run stopped": queued(
      waiting(born, null, {
        failed: failed("slot", { failures: 1, retryAt: null, code: "conflict" }),
      }),
    ),
    "the Installation is stopping": () => {
      keep(since("06:10", waiting(born)));
      operatingCondition.isStopping = true;
    },
    "there is no Configuration": queued(waiting(born, "not-configured")),
    "the Controller started, and read no ticket yet": () => {
      keep(since("06:10", waiting(born)));
      isGoing = true;
    },
  };

  /** Two that are over, and five that are not. */
  function gather() {
    facts["the one of the sample"]();
    first();
    const gathered = (number: number, title: string, isOpen: boolean) => {
      const unit = unitOf(title);
      const ticket = place.ticket(number, title, isOpen ? { unit, cycle: 1 } : null);
      return { unit, work: workOf(ticket, number - 39) };
    };
    const interrupted = gathered(42, "Corrigir o preço", true);
    const stopped = withRun(interrupted.work, "r42", { doing: "goes-on" });
    place.work(interrupted.unit, since("05:30", interrupt(stopped, "05:30")));
    const other = gathered(43, "Ordenar a lista", true);
    const nine = { number: 9, url: "https://github.com/acme/app/pull/9" };
    place.work(other.unit, since("06:00", withPullRequest(reviewed(other.work), nine)));

    const risky = gathered(45, "Apagar a conta", false);
    const cause = { code: "no-space", text: "" };
    const retained = { allocation: "a45", episode: "e1", cause };
    const lost = finishedRun(risky.work, { ending: { end: null, retained } });
    place.work(risky.unit, ended(canceled(lost, removed), today("05:00")));
    const episode = {
      episode: "e1",
      openedAt: today("05:00"),
      cause,
      lastTriedAt: today("05:00"),
    };
    engineering.changeSituation.kept.set(
      risky.unit,
      sampleChange({ pullRequest: null, episodes: [episode] }),
    );
    const before = finishedRun(workOf(id, 1, 1));
    const yesterday = "2026-12-25T15:00:00.000Z";
    place.work(sampleWorks.ended[1]!.unit, ended(canceled(before, removed), yesterday));
    const merged = gathered(39, "Mudar a senha", false);
    const six = { number: 6, url: "https://github.com/acme/app/pull/6" };
    const delivered = mergeSeen(
      withPullRequest(reviewed(merged.work), six),
      { pullRequest: 6, branch: null },
      "",
    );
    place.work(merged.unit, ended(delivered, "2026-12-25T09:00:00.000Z"));
  }

  return {
    ...place,
    id,
    born,
    keep,
    facts,
    gather,
    open: async () => {
      const module = await place.restart();
      if (!isGoing) return module.workSituation;
      execution.runSituation.kept.set(currentRun!, { ...sampleSituation, stops: [] });
      module.start();
      // In half an hour it would have read the pull request.
      await place.clock.advance(31 * 60_000);
      return module.workSituation;
    },
  };
}
