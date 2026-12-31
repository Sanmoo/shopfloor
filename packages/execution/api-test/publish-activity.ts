import { isDeepStrictEqual } from "node:util";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { PublishActivity, PublishAnswer } from "../src/api/publish-activity.ts";
import type { ActivityRef } from "../src/api/types.ts";

type Unnumbered<Answer> = Answer extends unknown ? Omit<Answer, "number"> : never;
/** An answer, before who publishes gives it a number. */
export type Outcome = Unnumbered<PublishAnswer>;
type Kind = PublishAnswer["kind"];
export type PublishRequest = Parameters<PublishActivity["request"]>[0];

/** A complete one of each. */
export const sampleOutcomes = {
  "under-way": { kind: "under-way" },
  uncertain: { kind: "uncertain" },
  unresolved: {
    kind: "unresolved",
    fact: { code: "no-answer", text: "o GitHub não respondeu a tempo" },
    details: null,
  },
  done: {
    kind: "done",
    branch: "factory/42-9f3a1c2e",
    tip: "c2",
    pullRequest: { number: 7, url: "https://github.com/acme/shop/pull/7" },
  },
  held: {
    kind: "held",
    fact: { code: "branch-name-taken", text: "já existe uma referência com o nome da branch" },
    details: { kind: "reference", reference: "refs/heads/factory" },
  },
  refused: {
    kind: "refused",
    fact: { code: "provider-refused", text: "o GitHub recusou o envio" },
    details: { kind: "message", message: "push declined due to repository rule violations" },
  },
  "no-effect": {
    kind: "no-effect",
    fact: {
      code: "absent-after-sending",
      text: "o GitHub não respondeu, e o efeito não apareceu",
    },
    details: null,
  },
} as const satisfies { readonly [K in Kind]: Extract<Outcome, { readonly kind: K }> };

/** A unit with an accepted version, and nothing of it was published. What each function does is recorded when it answers. */
export type PublishActivitySetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<PublishActivity>;
  /** The first request for that version, in the first attempt. Nobody made it yet. */
  first: PublishRequest;
  /**
   * What the provider does, and who publishes finds out, until the last request has that answer. Nothing goes on but here.
   * From `under-way`: `uncertain`, the last sending, the one that opens the pull request, whose answer never came; `held`, something in the
   * way, and nothing sent; `refused`; `done`, with whatever was in the way before taken from there. From `uncertain`: `done`, `no-effect` or
   * `unresolved`. From `unresolved`: `done`.
   */
  become: (kind: Exclude<Kind, "under-way">) => Promise<void>;
  /** The name of each effect that was sent to the provider, in order, whatever came of it: such as `branch`, and then `pull-request`. */
  sent: () => Promise<readonly string[]>;
};

const isNewer = (answer: PublishAnswer, before: PublishAnswer) =>
  assert.isAbove(answer.number, before.number, `${before.kind}, and then ${answer.kind}`);

function isComplete(answer: PublishAnswer, { version }: PublishRequest): void {
  if ("fact" in answer) {
    assert.isNotEmpty(answer.fact.code);
    assert.isNotEmpty(answer.fact.text);
  }
  if (answer.kind !== "done") return;
  assert.equal(answer.tip, version);
  assert.isNotEmpty(answer.branch);
  assert.isAbove(answer.pullRequest.number, 0);
  assert.isTrue(URL.canParse(answer.pullRequest.url));
}

/** The first request, made and taken there: each answer is newer than the one before. */
async function taken(setup: PublishActivitySetup, path: readonly Exclude<Kind, "under-way">[]) {
  const { first, become } = setup;
  const publish = await setup.open();
  let last = await publish.request(first);
  assert.equal(last.kind, "under-way");
  for (const kind of path) {
    const sent = await setup.sent();
    await become(kind);
    // Nobody knows whether the last sending arrived: there is nothing else to send, however many times it is checked.
    if (last.kind !== "under-way") assert.deepEqual(await setup.sent(), sent);
    const answer = await publish.state(first);
    assert(answer.kind === kind, `${answer.kind}, and not ${kind}`);
    isNewer(answer, last);
    isComplete(answer, first);
    last = answer;
  }
  return { publish, last };
}

const paths = {
  "under-way": [],
  uncertain: ["uncertain"],
  unresolved: ["uncertain", "unresolved"],
  done: ["done"],
  held: ["held"],
  refused: ["refused"],
  "no-effect": ["uncertain", "no-effect"],
} as const satisfies Readonly<Record<Kind, readonly Exclude<Kind, "under-way">[]>>;

const askedAgain = (kind: Kind) => ({
  "the same request, twice at the same time and after a restart: the same answer, and nothing is sent":
    async (setup: PublishActivitySetup) => {
      const { publish, last } = await taken(setup, paths[kind]);
      const sent = await setup.sent();
      const twice = [publish.request(setup.first), publish.request(setup.first)];
      assert.deepEqual(await Promise.all(twice), [last, last]);
      const answer = await (await setup.open()).request(setup.first);
      assert.deepEqual(answer, last);
      assert.deepEqual(await setup.sent(), sent);
      return answer;
    },
});
const readAgain = (kind: Kind) => ({
  "also after a restart, and nothing is sent": async (setup: PublishActivitySetup) => {
    const { last } = await taken(setup, paths[kind]);
    const sent = await setup.sent();
    const answer = await (await setup.open()).state(setup.first);
    assert.deepEqual(answer, last);
    assert.deepEqual(await setup.sent(), sent);
    return answer;
  },
});

/** After that answer, one more request, which sends nothing by itself. */
async function next(
  setup: PublishActivitySetup,
  after: "held" | "refused" | "no-effect",
  change: Partial<PublishRequest>,
) {
  const { publish, last } = await taken(setup, paths[after]);
  const sent = await setup.sent();
  const request = { ...setup.first, ...change };
  const answer = await publish.request(request);
  isNewer(answer, last);
  assert.deepEqual(await setup.sent(), sent);
  return { publish, request, answer };
}
async function onlyOnce(setup: PublishActivitySetup, path: Parameters<typeof taken>[1]) {
  const { last } = await taken(setup, path);
  const sent = await setup.sent();
  assert.isNotEmpty(sent);
  assert.deepEqual(sent, [...new Set(sent)]);
  return last;
}
const another = { attempt: 2, request: 2 };
const published = async (setup: PublishActivitySetup, asked: Awaited<ReturnType<typeof next>>) => {
  await setup.become("done");
  const answer = await asked.publish.request(asked.request);
  isNewer(answer, asked.answer);
  isComplete(answer, asked.request);
  return answer;
};

export const publishActivityContractTests = contractTests<PublishActivity, PublishActivitySetup>(
  "publish-activity",
  "inverted",
  {
    request: {
      "under-way": {
        ...askedAgain("under-way"),
        "after `held`, the next request of the same attempt": async (setup) =>
          (await next(setup, "held", { request: 2 })).answer,
        "after `refused`, the next attempt": async (setup) =>
          (await next(setup, "refused", another)).answer,
        "after `no-effect`, the next attempt": async (setup) =>
          (await next(setup, "no-effect", another)).answer,
      },
      uncertain: askedAgain("uncertain"),
      unresolved: askedAgain("unresolved"),
      done: {
        ...askedAgain("done"),
        "nobody knew, and it was done: nothing was sent twice": async (setup) =>
          await onlyOnce(setup, ["uncertain", "done"]),
        "the same, after the checks were used up": async (setup) =>
          await onlyOnce(setup, ["uncertain", "unresolved", "done"]),
        "nothing is in the way any more, and somebody asked again": async (setup) =>
          await published(setup, await next(setup, "held", { request: 2 })),
        "in the second attempt, after it was refused": async (setup) =>
          await published(setup, await next(setup, "refused", another)),
        "in the second attempt, after nothing came of the first": async (setup) =>
          await published(setup, await next(setup, "no-effect", another)),
      },
      held: askedAgain("held"),
      refused: askedAgain("refused"),
      "no-effect": askedAgain("no-effect"),
    },
    state: {
      unknown: {
        "nobody asked for it, also after a restart": async (setup) => {
          const publish = await setup.open();
          assert.equal((await publish.state(setup.first)).kind, "unknown");
          return await (await setup.open()).state(setup.first);
        },
        "an attempt that did not ask yet, after another one": async (setup) => {
          const { publish, last } = await taken(setup, paths.refused);
          const answer = await publish.state({ ...setup.first, attempt: 2 });
          assert.deepEqual(await publish.state(setup.first), last);
          return answer;
        },
      },
      "under-way": readAgain("under-way"),
      uncertain: readAgain("uncertain"),
      unresolved: readAgain("unresolved"),
      done: readAgain("done"),
      held: readAgain("held"),
      refused: readAgain("refused"),
      "no-effect": readAgain("no-effect"),
    },
  },
);

/** Throws when it is asked for something that no answer allows: another attempt over one that may still be published, above all. */
export type PublishActivityControls = {
  /** Each request that arrived, only once, in order. */
  readonly requests: readonly PublishRequest[];
  /** Each answer that it came to, in order. */
  readonly answers: readonly PublishAnswer[];
  /** What a new request finds at once. */
  immediate: Outcome;
  /** What becomes of the last request of the attempt. Answers it with its number, as Engineering tells it. */
  change(activity: ActivityRef, outcome: Outcome): PublishAnswer;
};

export function publishActivityStandIn(): PublishActivity & PublishActivityControls {
  type Known = { readonly request: PublishRequest; readonly answer: PublishAnswer };
  const requests: PublishRequest[] = [];
  const answers: PublishAnswer[] = [];
  /** The last one of each attempt, and of each activity. */
  const attempts = new Map<string, Known>();
  const activities = new Map<string, Known>();
  const placeOf = ({ unit, run, position }: ActivityRef) => JSON.stringify([unit, run, position]);
  const attemptOf = (activity: ActivityRef) => `${placeOf(activity)} ${activity.attempt}`;

  function record(request: PublishRequest, outcome: Outcome): PublishAnswer {
    const place = placeOf(request);
    const answer = { ...outcome, number: (activities.get(place)?.answer.number ?? 0) + 1 };
    for (const [kept, key] of [
      [attempts, attemptOf(request)],
      [activities, place],
    ] as const)
      kept.set(key, { request, answer });
    answers.push(answer);
    return answer;
  }

  /** What is wrong with asking for it after the last one. */
  function problem(request: PublishRequest, last: Known): string | undefined {
    const { kind } = last.answer;
    if (request.attempt < last.request.attempt || request.request <= last.request.request)
      return "it is older than the last one, or the same with something else in it";
    if (request.attempt === last.request.attempt)
      return kind === "held" ? undefined : `the last one is ${kind}, and nobody has to ask again`;
    return kind === "refused" || kind === "no-effect"
      ? undefined
      : `another attempt, and the last one is ${kind}: it may be published twice`;
  }

  const standIn: PublishActivity & PublishActivityControls = {
    requests,
    answers,
    immediate: sampleOutcomes["under-way"],
    change(activity, outcome) {
      const known = attempts.get(attemptOf(activity));
      if (!known) throw new Error("nobody asked for it");
      return record(known.request, outcome);
    },
    async request(request) {
      const last = activities.get(placeOf(request));
      if (last && isDeepStrictEqual(last.request, request)) return last.answer;
      const wrong = last && problem(request, last);
      if (wrong !== undefined)
        throw new Error(
          `publish-activity: request ${request.request} of attempt ${request.attempt}: ${wrong}`,
        );
      requests.push(request);
      return record(request, standIn.immediate);
    },
    state: async (activity) => attempts.get(attemptOf(activity))?.answer ?? { kind: "unknown" },
  };
  return standIn;
}
