import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type {
  KnownRun,
  OccurrenceState,
  RunSituation,
  RunState,
} from "../src/api/run-situation.ts";
import type { Fact } from "../src/api/types.ts";

/** A run whose agent worked, and that cannot publish until somebody fixes something. */
export const sampleSituation: KnownRun = {
  state: "open",
  spent: { seconds: 1800, costMicroUsd: 3_200_000, unknownMessages: 2 },
  occurrences: [
    {
      position: "0",
      step: "build",
      state: "done",
      since: "2026-12-30T10:30:00.000Z",
      delay: null,
    },
    {
      position: "1/otherwise/0",
      step: "publish",
      state: "stopped",
      since: "2026-12-30T10:31:00.000Z",
      delay: null,
    },
  ],
  stops: [
    {
      stop: "5a1e0c4d-0000-4000-8000-0000000000f1",
      openedAt: "2026-12-30T10:31:00.000Z",
      position: "1/otherwise/0",
      step: "publish",
      causes: [
        {
          code: "native-held",
          fact: {
            code: "branch-name-taken",
            text: "já existe uma referência com o nome da branch",
          },
          acts: ["checkAgain"],
          attempts: null,
          spent: null,
          limits: null,
          profiles: [],
          details: {
            kind: "native",
            operation: "publish",
            details: { kind: "reference", reference: "factory/41-7c2e1b90" },
          },
        },
      ],
    },
  ],
  native: [{ operation: "publish", answer: "held" }],
};

export type RunSituationSetup = {
  situation: RunSituation;
  /** Each one begins a run, and answers which one it is. */
  begin: {
    /** As `sampleSituation` says. */
    sample: () => Promise<string>;
    /** With its first activity in that state since 10:00 of 2026-12-30. One that is due waits for a slot, and one that waits, to know whether the pull request was opened. */
    withActivity: (state: OccurrenceState) => Promise<string>;
    /** In that state. It has a stop, which nobody resolved. */
    ofState: (state: RunState) => Promise<string>;
    /** Its first activity stopped because no attempt is left, and because no model of the queue answered. */
    withTwoCauses: () => Promise<string>;
    /** Its first activity waits since 10:00 for the quota of `claude-opus-5-5`, which the Factory tries again at 15:00. */
    withoutQuota: () => Promise<string>;
    /** The same, and at 11:00 a limit of it stops it too. */
    withoutQuotaNorBalance: () => Promise<string>;
  };
  damage: (run: string) => Promise<void>;
};

const withoutQuota = {
  reason: {
    code: "model-quota",
    text: "A cota de claude-opus-5-5 acabou. A Factory continua sozinha às 2026-12-30 15:00 UTC.",
  },
  since: "2026-12-30T10:00:00.000Z",
  until: "2026-12-30T15:00:00.000Z",
};

/** Of the activities that no stop holds. */
const reasons: { readonly [State in OccurrenceState]?: Fact } = {
  due: { code: "no-allocation", text: "Espera uma Vaga." },
  waiting: {
    code: "publication-uncertain",
    text: "Ainda não se sabe se o PR foi aberto. A Factory continua conferindo.",
  },
};

async function known({ situation }: RunSituationSetup, run: string) {
  const answer = await situation.read({ run });
  assert(answer.kind === "known");
  return answer;
}

const activityStates: readonly OccurrenceState[] = [
  "due",
  "in-progress",
  "waiting",
  "stopped",
  "done",
  "superseded",
];
const runStates: readonly RunState[] = ["open", "ending", "concluded", "ended"];

export const runSituationContractTests = contractTests<RunSituation, RunSituationSetup>(
  "run-situation",
  "provided",
  {
    read: {
      "unknown-run": {
        "it never started here": ({ situation }) => situation.read({ run: "r9" }),
      },
      unreadable: {
        "its record is damaged, and the other ones go on": async (setup) => {
          const run = await setup.begin.sample();
          const other = await setup.begin.withActivity("due");
          await setup.damage(run);
          await known(setup, other);
          return await setup.situation.read({ run });
        },
      },
      known: {
        "all that the requester needs": async (setup) => {
          const answer = await known(setup, await setup.begin.sample());
          assert.deepEqual(answer, { kind: "known", ...sampleSituation });
          return answer;
        },
        ...Object.fromEntries(
          activityStates.map((state) => [
            `an activity that is ${state}`,
            async (setup: RunSituationSetup) => {
              const answer = await known(setup, await setup.begin.withActivity(state));
              const [activity] = answer.occurrences;
              assert(activity?.state === state);
              const since = "2026-12-30T10:00:00.000Z";
              const reason = reasons[state];
              assert.deepEqual(activity.delay, reason ? { reason, since, until: null } : null);
              assert.equal(answer.stops.length, state === "stopped" ? 1 : 0);
              return answer;
            },
          ]),
        ),
        ...Object.fromEntries(
          runStates.map((state) => [
            `a run that is ${state}`,
            async (setup: RunSituationSetup) => {
              const answer = await known(setup, await setup.begin.ofState(state));
              assert.equal(answer.state, state);
              const isOver = state === "concluded" || state === "ended";
              assert.equal(answer.stops.length, isOver ? 0 : 1);
              return answer;
            },
          ]),
        ),
        "two causes are one stop": async (setup) => {
          const answer = await known(setup, await setup.begin.withTwoCauses());
          assert.deepEqual(
            answer.stops.map(({ causes }) => causes.map(({ code }) => code)),
            [["attempts-exhausted", "queue-exhausted"]],
          );
          return answer;
        },
        "without quota, it waits, and says until when": async (setup) => {
          const answer = await known(setup, await setup.begin.withoutQuota());
          assert.deepInclude(answer.occurrences[0], {
            state: "waiting",
            since: "2026-12-30T10:00:00.000Z",
            delay: withoutQuota,
          });
          assert.deepEqual(answer.stops, []);
          return answer;
        },
        "a limit ends while it waits for quota: it is stopped, and still says until when": async (
          setup,
        ) => {
          const answer = await known(setup, await setup.begin.withoutQuotaNorBalance());
          assert.deepInclude(answer.occurrences[0], {
            state: "stopped",
            since: "2026-12-30T11:00:00.000Z",
            delay: withoutQuota,
          });
          assert.equal(answer.stops.length, 1);
          return answer;
        },
      },
    },
  },
);

/** `kept`: what each run answers from now on. */
export function runSituationStandIn(): RunSituation & {
  readonly kept: Map<string, KnownRun | "unreadable">;
} {
  const kept = new Map<string, KnownRun | "unreadable">();
  return {
    kept,
    async read({ run }) {
      const found = kept.get(run);
      if (!found) return { kind: "unknown-run" };
      return found === "unreadable" ? { kind: found } : { kind: "known", ...found };
    },
  };
}
