import type { Delegation, Invocation } from "../src/domain/invocation.ts";
import type { Profile } from "../src/domain/process.ts";
import type { Occurrence, Publication, Result, Run, Sandbox } from "../src/domain/run.ts";

/** An activity in its second attempt, of three. */
export const occurrence = (change: Partial<Occurrence> = {}): Occurrence => ({
  position: "0",
  step: "build",
  attempt: 2,
  isAttemptOpen: true,
  since: "2026-12-30T10:00:00.000Z",
  delay: null,
  waiting: null,
  declarations: 1,
  refusedImage: null,
  code: null,
  inputs: null,
  limits: { attempts: 3, minutes: 90, costMicroUsd: 12_500_000 },
  spent: { seconds: 0, costMicroUsd: 0, unknownMessages: 0 },
  queue: { id: "q1", index: 0, tried: [], withoutQuota: [] },
  session: null,
  delivery: null,
  resends: 0,
  preservations: 0,
  publication: null,
  result: null,
  ...change,
});

/** The one of `build`, with its version accepted. Nobody asked for it yet. */
export const publication = (change: Partial<Publication> = {}): Publication => ({
  version: "c2",
  title: "A title",
  body: "A body",
  show: [{ kind: "alerts", alerts: ["Look."] }],
  request: 0,
  answer: null,
  phase: "due",
  ...change,
});

/** `exists`: whether the unit has a version after the activity. null: the activity has no change. */
export const resultWith = (exists: boolean | null): Result => ({
  output: { alerts: [] },
  version: exists ? "c2" : null,
  change: exists === null ? null : { produced: exists, exists, hasPullRequest: false },
  acceptedAt: "2026-12-30T10:00:00.000Z",
});

export const sandbox = (change: Partial<Sandbox> = {}): Sandbox => ({
  request: "request-1",
  image: { image: "image-1", preparation: 1 },
  resource: "sb1",
  isLost: false,
  hasRefused: false,
  isSilent: false,
  isDiscarded: false,
  user: { position: "0", attempt: 2, mayModify: true },
  inspectedTurns: 0,
  savedTurns: 0,
  preservation: null,
  ...change,
});

export const profile: Profile = {
  name: "best",
  harness: "pi",
  provider: "claude-bridge",
  model: "claude-opus-5-5",
  reasoning: "high",
  credential: "claude",
};

/** It works since 10:00, in a turn that nobody marked yet. */
export const invocation = (change: Partial<Invocation> = {}): Invocation => ({
  id: "i1",
  position: "0",
  attempt: 2,
  sandbox: "sb1",
  profile,
  beganAt: "2026-12-30T10:00:00.000Z",
  process: null,
  grants: ["g1", "g2"],
  turns: [
    {
      from: "2026-12-30T10:00:00.000Z",
      to: null,
      markedAt: "2026-12-30T10:00:00.000Z",
    },
  ],
  end: null,
  goneAt: null,
  endedAt: null,
  commands: "unproven",
  session: null,
  delegations: [],
  calls: [],
  ...change,
});

/** One that goes on since 10:01. */
export const delegation = (change: Partial<Delegation> = {}): Delegation => ({
  id: "d1",
  agent: "reviewer",
  profile,
  from: "2026-12-30T10:01:00.000Z",
  to: null,
  outcome: null,
  session: null,
  ...change,
});

/** The run with an agent at work. */
export const working = (run: Run, change: Partial<Invocation> = {}): Run => ({
  ...run,
  allocation: "a1",
  sandbox: sandbox(),
  occurrences: [occurrence()],
  invocations: [invocation(change)],
});
