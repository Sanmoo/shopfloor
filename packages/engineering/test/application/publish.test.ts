import { assert, describe, expect, test, vi } from "vitest";
import type { Answer } from "../../src/domain/publication.ts";
import { addPullRequest, factory } from "../doubles/github.ts";
import { minute, w1, w2 } from "./installation.ts";
import { begin } from "./working.ts";

const publishing = { unit: w1, run: "r1", position: "1" };
const first = {
  ...publishing,
  attempt: 1,
  request: 1,
  version: "c1",
  title: "Aceitar cartão",
  body: "Texto",
  show: [],
};
const branch = "factory/42-9f3a1c2e";
const reference = (name: string) => ({ kind: "reference", reference: `refs/heads/${name}` });
const marker = `<!-- factory:pull-request:k3v9x2m7q1ab ${w1} -->`;
const own = { head: branch, author: factory, body: marker };
const reason = "o Trabalho foi cancelado";
const yes = { run: "r1", answer: { kind: "yes" } } as const;

/** The version of W1 is `c1`, and it may be published. */
async function accepted(commit = "c1") {
  const place = await begin();
  place.leave(commit);
  expect(await place.inspect()).toMatchObject({ kind: "acceptable", version: commit });
  place.workAuthorization.units.set(w1, yes);
  const [app] = place.github.repositories;
  return {
    ...place,
    app: app!,
    sent: place.github.sent!,
    ask: (other: Partial<typeof first> | { version: null } = {}) =>
      place.create().publish.request({ ...first, ...other }),
    answer: async (attempt = 1): Promise<Partial<Answer>> => {
      const { number: _, ...answer } = (await place
        .create()
        .publish.state({ ...publishing, attempt })) as Answer;
      return answer;
    },
    /** Looks until there is nothing else to look at. */
    finish: async () => {
      for (let looks = 0; looks < 40 && place.publications.size > 0; looks += 1) {
        const waits = await place.create().send();
        if (waits.length === 0) return;
        await place.clock.advance(30 * minute);
      }
      assert.fail("it never ends");
    },
    branchOf: () => app!.branches[branch],
    /** Another version, which the Installation has. */
    promote: (tip: string) => {
      const { objects, refs } = place.local.repositories.get(777)!;
      objects.add(tip);
      refs.set(`refs/units/${w1}/${tip}`, tip);
      place.change({ versions: [...place.changeOf().versions, { tip, promotedAt: "" }] });
    },
  };
}
type Place = Awaited<ReturnType<typeof accepted>>;

const underWay = { kind: "under-way" };
type Condition = {
  /** What the request brings, when it is not `c1`. */
  readonly asks?: { readonly version: string | null };
  readonly set: (place: Place) => unknown;
  /** Of the first one that does not hold. */
  readonly fact: { readonly code: string; readonly text: string };
  readonly details?: object;
  /** It may pass by itself. */
  readonly isTransient?: true;
};
const superseded = {
  code: "superseded",
  text: "esta execução ou esta versão não é mais a atual",
};
const nameTaken = {
  code: "branch-name-taken",
  text: "já existe uma referência com o nome da branch",
};
const noAnswer = { code: "no-answer", text: "o GitHub não respondeu a tempo" };
const branchChanged = { code: "branch-changed", text: "a branch mudou no GitHub" };
const conditions = {
  "the unit ended": {
    set: ({ change }) => change({ endedAt: "2026-12-26T10:00:00.000Z" }),
    fact: { code: "unit-ended", text: "o Trabalho terminou" },
  },
  "the run is over": { set: ({ change }) => change({ overRuns: ["r1"] }), fact: superseded },
  "the Installation is stopping": {
    set: ({ operatingCondition }) => (operatingCondition.isStopping = true),
    fact: {
      code: "operating-condition",
      text: "a Instalação ficou em parada até as consultas acabarem",
    },
    isTransient: true,
  },
  "the Work was cancelled": {
    set: ({ workAuthorization }) =>
      workAuthorization.units.set(w1, { run: "r1", answer: { kind: "no", reason } }),
    fact: { code: "not-authorized", text: reason },
  },
  "nobody could read the ticket": {
    set: ({ workAuthorization }) =>
      workAuthorization.units.set(w1, { run: "r1", answer: { kind: "inconclusive" } }),
    fact: {
      code: "authorization-inconclusive",
      text: "a Factory ficou sem conseguir ler o Ticket até as consultas acabarem",
    },
    isTransient: true,
  },
  "there is no version": {
    asks: { version: null },
    set: () => {},
    fact: {
      code: "nothing-to-publish",
      text: "o processo pediu para publicar sem que o código mudasse",
    },
  },
  "another version is the current one": {
    set: ({ promote }) => promote("c2"),
    fact: superseded,
  },
  "it has a commit of the Factory": {
    asks: { version: "e1" },
    set: ({ promote }) => promote("e1"),
    fact: {
      code: "emergency-commit",
      text: "a versão tem um commit de segurança que não pode ser publicado",
    },
  },
  "it is damaged": {
    set: ({ local }) => (local.checking = "damaged"),
    fact: { code: "version-damaged", text: "a versão guardada não está íntegra" },
  },
  "GitHub does not answer": {
    set: ({ github }) => (github.isDown = true),
    fact: noAnswer,
    isTransient: true,
  },
  "the Factory does not find the repository": {
    set: ({ github }) => (github.repositories = []),
    fact: { code: "no-access", text: "a Factory não tem acesso ao repositório" },
    isTransient: true,
  },
  "two pull requests have the marker": {
    set: ({ app }) => [
      addPullRequest(app, { ...own, state: "closed" }),
      addPullRequest(app, { ...own, state: "closed" }),
    ],
    fact: {
      code: "several-pull-requests",
      text: "há mais de um PR com a marca deste Trabalho",
    },
  },
  "its pull request is closed": {
    set: ({ app }) => addPullRequest(app, { ...own, state: "closed", base: "release" }),
    fact: { code: "pull-request-closed", text: "o PR está fechado" },
  },
  "its pull request goes to another branch": {
    set: ({ app }) => addPullRequest(app, { ...own, base: "release" }),
    fact: { code: "target-changed", text: "o destino do PR mudou para `release`" },
  },
  "a person has a pull request of the branch": {
    set: ({ app }) => addPullRequest(app, { head: branch }),
    fact: {
      code: "foreign-pull-request",
      text: "já há um PR aberto para a branch, o #1, que a Factory não criou",
    },
  },
  "the branch already existed": {
    set: ({ app }) => (app.branches[branch] = "d1"),
    fact: nameTaken,
    details: reference(branch),
  },
  "another branch has a part of the name": {
    set: ({ app }) => (app.branches["factory"] = "a1"),
    fact: nameTaken,
    details: reference("factory"),
  },
} satisfies Record<string, Condition>;
type Name = keyof typeof conditions;
const names = Object.keys(conditions) as Name[];
const conditionOf = (name: Name): Condition => conditions[name];
const heldBy = (name: Name) => {
  const { fact, details = null } = conditionOf(name);
  return { kind: "held", fact, details };
};

describe("nothing leaves when", () => {
  test.for(names)("%s", async (name) => {
    const place = await accepted();
    const { asks, set, isTransient } = conditionOf(name);
    await place.ask(asks);
    set(place);
    const before = place.branchOf();
    await place.create().send();
    expect(await place.answer()).toEqual(isTransient ? underWay : heldBy(name));
    // With the calendar over, what may pass by itself also needs somebody.
    await place.finish();
    expect(await place.answer()).toEqual(heldBy(name));
    expect(place.sent).toEqual([]);
    expect(place.branchOf()).toBe(before);
  });

  // The ones that cannot be together have the next one in their place.
  const pairs = names.flatMap((name, index) => {
    const next = names.slice(index + 1);
    const isApart = (other: Name) =>
      [
        ["the Work was cancelled", "nobody could read the ticket"],
        ["there is no version", "another version is the current one"],
        ["there is no version", "it has a commit of the Factory"],
        ["two pull requests have the marker", "its pull request is closed"],
        ["its pull request is closed", "its pull request goes to another branch"],
      ].some(([one, another]) => one === name && another === other);
    const other = next.find((each) => !isApart(each));
    return other ? [[name, other] as const] : [];
  });
  test.for(pairs)("%s, and also %s: the first one is told", async ([name, other]) => {
    const place = await accepted();
    await place.ask({ ...conditionOf(other).asks, ...conditionOf(name).asks });
    conditionOf(other).set(place);
    conditionOf(name).set(place);
    await place.finish();
    expect(await place.answer()).toEqual(heldBy(name));
    expect(place.sent).toEqual([]);
  });
});

test("the version leaves when it is asked for, and only once", async () => {
  const place = await accepted();
  expect(await place.ask()).toEqual({ ...underWay, number: 1 });
  expect(place.sent).toEqual([]);
  await place.create().send();
  expect(place.branchOf()).toBe("c1");
  await place.finish();
  expect(await place.ask()).toEqual({ ...underWay, number: 1 });
  await place.finish();
  expect(place.sent).toEqual(["c1"]);
  expect([...place.publications.values()][0]!.asked).toEqual({
    attempt: 1,
    request: 1,
    version: "c1",
    title: "Aceitar cartão",
    body: "Texto",
    show: [],
  });
});

test("a pull request of a fork, or that is closed and of a person, is not in the way", async () => {
  const place = await accepted();
  addPullRequest(place.app, { head: branch, isFromFork: true });
  addPullRequest(place.app, { head: branch, state: "closed" });
  addPullRequest(place.app, own);
  await place.ask();
  await place.create().send();
  expect(place.sent).toEqual(["c1"]);
});

test("a person has a pull request of the branch beside the one of the Factory", async () => {
  const place = await accepted();
  addPullRequest(place.app, own);
  const { number } = addPullRequest(place.app, { head: branch, base: "release" });
  await place.ask();
  await place.create().send();
  const text = `já há um PR aberto para a branch, o #${number}, que a Factory não criou`;
  expect(await place.answer()).toMatchObject({ kind: "held", fact: { text } });
  expect(place.sent).toEqual([]);
});

test("a person already sent the same commit: it is confirmed, and nothing leaves", async () => {
  const place = await accepted();
  await place.ask();
  place.app.branches[branch] = "c1";
  await place.finish();
  expect(await place.answer()).toEqual(underWay);
  expect(place.sent).toEqual([]);
  // From here on, it is expected there.
  place.app.branches[branch] = "c2";
  await place.ask({ position: "2" });
  await place.finish();
  const answer = await place.create().publish.state({ ...first, position: "2" });
  expect(answer).toEqual({ kind: "held", number: 2, fact: branchChanged, details: null });
  expect(place.sent).toEqual([]);
});

const noEffect = {
  kind: "no-effect",
  fact: {
    code: "absent-after-sending",
    text: "o GitHub não respondeu, e o efeito não apareceu",
  },
  details: null,
};
const refusedBy = (code: string, text: string, details: object | null = null) => ({
  kind: "refused",
  fact: { code, text },
  details,
});
type Refusal = NonNullable<Place["github"]["refusal"]>;
test.for<[what: string, Refusal, answer: object]>([
  [
    "it has a credential",
    { kind: "refused", message: `cut ${"x".repeat(1496)} end` },
    refusedBy("provider-refused", "o GitHub recusou o envio", {
      kind: "message",
      message: `${"x".repeat(1496)} end`,
    }),
  ],
  [
    "the name was taken",
    { kind: "name-taken", reference: "refs/heads/factory" },
    refusedBy(nameTaken.code, nameTaken.text, reference("factory")),
  ],
  [
    "the name was taken, and GitHub does not say by what",
    { kind: "name-taken", reference: null },
    refusedBy(nameTaken.code, nameTaken.text),
  ],
  [
    "the target changed a workflow",
    { kind: "workflow-refused", path: ".github/workflows/ci.yml" },
    refusedBy(
      "workflow-changed-on-target",
      "a `main` mudou `.github/workflows/ci.yml` depois que este Trabalho começou, e o GitHub App não pode escrever workflows",
    ),
  ],
  // The branch is where it was: somebody was writing there.
  ["it says that the branch moved, and it did not", { kind: "moved" }, noEffect],
])("GitHub does not take it, because %s: only another attempt sends it", async (given) => {
  const [, refusal, answer] = given;
  const place = await accepted();
  await place.ask();
  place.github.refusal = refusal;
  await place.create().send();
  expect(await place.answer()).toEqual(answer);
  await place.finish();
  expect(place.sent).toEqual(["c1"]);

  place.github.refusal = undefined;
  expect(await place.ask({ attempt: 2, request: 2 })).toEqual({ ...underWay, number: 3 });
  expect(await place.answer(1)).toEqual(answer);
  // The first request, once more, has its own answer.
  expect(await place.ask()).toEqual({ ...answer, number: 2 });
  await place.finish();
  expect(await place.answer(2)).toEqual(underWay);
  expect(place.sent).toEqual(["c1", "c1"]);
  expect(place.branchOf()).toBe("c1");
});

test.each([
  [
    "ci",
    "workflow-changed-here",
    "esta mudança altera `.github/workflows/ci.yml`, e o GitHub App não pode escrever workflows",
  ],
  [
    "other",
    "workflow-changed-on-target",
    "a `main` mudou `.github/workflows/other.yml` depois que este Trabalho começou, e o GitHub App não pode escrever workflows",
  ],
])('the change has the workflow "ci", and GitHub does not take "%s"', async (name, code, text) => {
  const place = await accepted("w1");
  await place.ask({ version: "w1" });
  const path = `.github/workflows/${name}.yml`;
  place.github.refusal = { kind: "workflow-refused", path };
  await place.create().send();
  expect(await place.answer()).toEqual(refusedBy(code, text));
});

async function over({ create }: Place, run: string): Promise<void> {
  const spent = { seconds: 1, costMicroUsd: 1, unknownMessages: 0 };
  const at = "2026-12-26T10:00:00.000Z";
  await create().ended({ unit: w1, run, number: 2, at, spent, retained: null });
}
const meanwhile = {
  "the team stops the Installation": {
    act: ({ operatingCondition }: Place) => void (operatingCondition.isStopping = true),
    answer: underWay,
  },
  "the Work is cancelled": {
    act: (place: Place) => void conditions["the Work was cancelled"].set(place),
    answer: heldBy("the Work was cancelled"),
  },
  "the ticket cannot be read any more": {
    act: (place: Place) => void conditions["nobody could read the ticket"].set(place),
    answer: underWay,
  },
  "the run is over": {
    act: (place: Place) => over(place, "r1"),
    answer: heldBy("the run is over"),
  },
  "the unit ends": {
    act: ({ change }: Place) => void change({ endedAt: "2026-12-26T10:00:00.000Z" }),
    answer: heldBy("the unit ended"),
  },
  "another version is promoted": {
    act: ({ promote }: Place) => promote("c2"),
    answer: heldBy("another version is the current one"),
  },
};

test.each(Object.entries(meanwhile))(
  "while it is prepared, %s: nothing leaves",
  async (_, { act, answer }) => {
    const place = await accepted();
    await place.ask();
    place.github.meanwhile = () => act(place);
    await place.create().send();
    expect(await place.answer()).toEqual(answer);
    await place.finish();
    expect(place.sent).toEqual([]);
    expect(place.branchOf()).toBeUndefined();
  },
);

test.each(["the run is over", "the unit ends", "another version is promoted"] as const)(
  "%s while the last question is being answered: nothing leaves",
  async (what) => {
    const { act, answer } = meanwhile[what];
    const place = await accepted();
    await place.ask();
    const { workAuthorization } = place;
    let asked = 0;
    const ask = workAuthorization.forRunEffect.bind(workAuthorization);
    workAuthorization.forRunEffect = async (request) => {
      const known = await ask(request);
      if ((asked += 1) === 2) await act(place);
      return known;
    };
    await place.create().send();
    expect(asked).toBe(2);
    expect(await place.answer()).toEqual(answer);
    expect(place.sent).toEqual([]);
  },
);

test("the unit ends at any moment after the last answer: the sending was recorded before, or nothing leaves", async () => {
  const outcomes = new Set<boolean>();
  for (let turns = 0; turns < 12; turns += 1) {
    const place = await accepted();
    await place.ask();
    const { workAuthorization, publications, sent } = place;
    /** Answers whether the sending was already recorded. */
    async function endAfter(): Promise<boolean> {
      for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
      const { sending, confirmedAt } = [...publications.values()][0]!.branch;
      meanwhile["the unit ends"].act(place);
      return sending !== null || confirmedAt !== null;
    }
    const ends: Promise<boolean>[] = [];
    const ask = workAuthorization.forRunEffect.bind(workAuthorization);
    let asked = 0;
    workAuthorization.forRunEffect = async (request) => {
      if ((asked += 1) === 2) ends.push(endAfter());
      return await ask(request);
    };
    await place.create().send();
    const wasRecorded = (await ends[0])!;
    expect([turns, sent]).toEqual([turns, wasRecorded ? ["c1"] : []]);
    outcomes.add(wasRecorded);
  }
  expect(outcomes.size).toBe(2);
});

test("the sending cannot be recorded: it does not leave", async () => {
  const place = await accepted();
  await place.ask();
  vi.spyOn(place.publications, "set").mockImplementationOnce(() => {
    throw new Error("the disk is full");
  });
  await expect(place.create().send()).rejects.toThrow("the disk is full");
  expect(place.sent).toEqual([]);
  await place.create().send();
  expect(place.sent).toEqual(["c1"]);
});

test("the module stops at the last question: nothing leaves, nor is it recorded", async () => {
  const place = await accepted();
  await place.ask();
  const before = [...place.publications];
  const created = place.create();
  place.github.meanwhile = (signal) => {
    created.stop();
    // What `git` was doing ends with it.
    expect(signal.aborted).toBe(true);
  };
  await created.send();
  expect(place.sent).toEqual([]);
  expect([...place.publications]).toEqual(before);
});

test("the branch changes while it is prepared: it stays as the person left it", async () => {
  const place = await accepted();
  await place.ask();
  place.github.meanwhile = () => void (place.app.branches[branch] = "d1");
  await place.finish();
  expect(await place.answer()).toEqual(refusedBy(branchChanged.code, branchChanged.text));
  expect(place.branchOf()).toBe("d1");
});

test("another repository takes the name while it is prepared: neither of them receives it", async () => {
  const place = await accepted();
  const { app, github } = place;
  await place.ask();
  const other = { ...app, number: 888, node: "R_888", branches: { main: "a1" } };
  github.meanwhile = () => {
    app.name = "acme/store";
    github.repositories.push(other);
  };
  await place.create().send();
  const fact = { code: "other-repository", text: "o repositório não é mais o mesmo" };
  expect(await place.answer()).toEqual({ kind: "held", fact, details: null });
  expect([place.branchOf(), other.branches]).toEqual([undefined, { main: "a1" }]);
  expect(place.sent).toEqual([]);

  // The team asks for another look, and the reading brings the new name.
  github.meanwhile = undefined;
  await place.ask({ request: 2 });
  await place.finish();
  expect([place.branchOf(), other.branches]).toEqual(["c1", { main: "a1" }]);
});

test.each(["limited", "not-sent"] as const)(
  "GitHub cannot take it now (%s): the next step sends it, in the same attempt",
  async (fate) => {
    const place = await accepted();
    await place.ask();
    place.github.fates.push(fate);
    await place.create().send();
    expect([await place.answer(), place.sent]).toEqual([underWay, []]);
    await place.clock.advance(10_000);
    await place.create().send();
    expect([await place.answer(), place.sent]).toEqual([underWay, ["c1"]]);
  },
);

test.each(["limited", "not-sent"] as const)(
  "GitHub does not take what was already leaving (%s): it waits, and the attempt is the same",
  async (kind) => {
    const place = await accepted();
    await place.ask();
    place.github.refusal = { kind };
    for (const _ of [1, 2]) {
      await place.create().send();
      await place.clock.advance(5 * minute);
      expect(await place.answer()).toEqual(underWay);
    }
    place.github.refusal = undefined;
    await place.create().send();
    expect(place.branchOf()).toBe("c1");
    expect([...place.publications.values()][0]!.asked.attempt).toBe(1);
  },
);

test("in a stop, each step counts, and the loop asks again in one minute", async () => {
  const place = await accepted();
  place.operatingCondition.isStopping = true;
  await place.ask();
  const start = place.clock.now();
  expect(await place.create().send()).toEqual([{ waitSeconds: 60 }]);
  expect(await place.create().send()).toEqual([start.add({ seconds: 10 }).toString()]);
  await place.clock.advance(minute);
  place.operatingCondition.isStopping = false;
  // The steps of 10 s, 30 s and 1 min are one.
  expect(await place.create().send()).toEqual([undefined]);
  expect(place.sent).toEqual(["c1"]);
});

/** It leaves, and nobody knows what came of it. */
async function uncertain(fate: "lost" | "vanished") {
  const place = await accepted();
  await place.ask();
  place.github.fates.push(fate);
  await place.create().send();
  expect(await place.answer()).toEqual({ kind: "uncertain" });
  await place.clock.advance(10_000);
  return place;
}

test("the answer is lost: a reading confirms it, whoever is still authorized", async () => {
  const place = await uncertain("lost");
  // To find out is not to send.
  for (const name of ["the unit ended", "the run is over", "the Work was cancelled"] as const)
    conditions[name].set(place);
  await place.create().send();
  expect(await place.answer()).toEqual(underWay);
  await place.finish();
  expect(place.sent).toEqual(["c1"]);
});

test("it did not arrive, and only another attempt sends it again", async () => {
  const place = await uncertain("vanished");
  await place.create().send();
  expect(await place.answer()).toEqual(noEffect);
  await place.ask({ attempt: 2, request: 2 });
  await place.finish();
  expect(place.sent).toEqual(["c1", "c1"]);
  expect(place.branchOf()).toBe("c1");
});

test("it arrives after it was taken for lost: the next attempt finds it there", async () => {
  const place = await uncertain("vanished");
  await place.create().send();
  place.app.branches[branch] = "c1";
  await place.ask({ attempt: 2, request: 2 });
  await place.finish();
  expect(await place.answer(2)).toEqual(underWay);
  expect(place.sent).toEqual(["c1"]);
});

test("a person has a commit over one whose answer was lost", async () => {
  const place = await uncertain("lost");
  place.app.branches[branch] = "d1";
  await place.finish();
  expect(await place.answer()).toEqual(refusedBy(branchChanged.code, branchChanged.text));
  expect(place.branchOf()).toBe("d1");
});

const unanswered = {
  "nobody read it before": {
    prepare: () => uncertain("lost"),
    next: { attempt: 2 },
  },
  "it was taken for lost, and arrived later": {
    prepare: async () => {
      const place = await uncertain("vanished");
      await place.finish();
      return place;
    },
    next: { attempt: 2 },
  },
  "the calendar ended before": {
    prepare: async () => {
      const place = await uncertain("lost");
      place.github.isDown = true;
      await place.finish();
      place.github.isDown = false;
      return place;
    },
    // Of another activity: this one waits for a person.
    next: { position: "2" },
  },
};
test.each(Object.entries(unanswered))(
  "a person has a commit over one whose answer was lost, and %s: the team is never told to delete the branch",
  async (_, { prepare, next }) => {
    const place = await prepare();
    place.app.branches[branch] = "d1";
    await place.finish();
    await place.ask({ ...next, request: 2 });
    await place.finish();
    const answer = () => place.create().publish.state({ ...first, ...next });
    expect(await answer()).toMatchObject({ kind: "held", fact: branchChanged, details: null });

    // The person takes it away.
    place.app.branches[branch] = "c1";
    await place.ask({ ...next, request: 3 });
    await place.finish();
    expect(await answer()).toMatchObject(underWay);
    expect(place.sent).toEqual(["c1"]);
  },
);

test("the branch was already confirmed once, and the next version did not arrive", async () => {
  const place = await accepted();
  await place.ask();
  await place.finish();
  place.promote("c2");
  await place.ask({ position: "2", version: "c2" });
  place.github.fates.push("vanished");
  await place.finish();
  expect(await place.create().publish.state({ ...first, position: "2" })).toMatchObject(noEffect);
  expect(place.branchOf()).toBe("c1");
});

test("the branch was already confirmed once, and somebody moved it while the next version left", async () => {
  const place = await accepted();
  await place.ask();
  await place.finish();
  place.promote("c2");
  await place.ask({ position: "2", version: "c2" });
  place.github.meanwhile = () => void (place.app.branches[branch] = "d1");
  await place.finish();
  expect(await place.create().publish.state({ ...first, position: "2" })).toMatchObject(
    refusedBy(branchChanged.code, branchChanged.text),
  );
  expect(place.branchOf()).toBe("d1");

  place.github.meanwhile = undefined;
  place.app.branches[branch] = "c1";
  await place.ask({ position: "2", version: "c2", attempt: 2, request: 2 });
  await place.finish();
  expect(place.branchOf()).toBe("c2");
});

test.each(["GitHub does not answer", "the Installation is stopping"] as const)(
  "%s until the calendar is over: nothing else leaves, and only a person goes on",
  async (name) => {
    const place = await uncertain("lost");
    conditions[name].set(place);
    await place.create().send();
    expect(await place.answer()).toEqual({ kind: "uncertain" });
    await place.finish();
    expect(await place.answer()).toEqual({ kind: "unresolved", fact: noAnswer, details: null });
    expect(place.sent).toEqual(["c1"]);
  },
);

test("the stop cuts a reading: it is not a step", async () => {
  const place = await uncertain("lost");
  const before = [...place.publications];
  const created = place.create();
  created.stop();
  await created.send();
  expect([...place.publications]).toEqual(before);
});

test.each(["checking", "studying"] as const)(
  "nobody can say here what the version has (%s): it is a defect, and nothing leaves",
  async (what) => {
    const place = await accepted();
    await place.ask();
    for (const failure of what === "checking" ? ["failed"] : ["files", "workflows"]) {
      place.local[what] = failure as never;
      await expect(place.create().send()).rejects.toThrow("what the version c1 has");
    }
    expect(place.sent).toEqual([]);
    place.local[what] = null;
    await place.create().send();
    expect(place.sent).toEqual(["c1"]);
  },
);

test("the repository of the unit is gone from the Installation", async () => {
  const place = await accepted();
  await place.ask();
  place.local.repositories.clear();
  await place.create().send();
  expect(await place.answer()).toEqual(heldBy("it is damaged"));
});

test("somebody asks for another look before the loop knows that the last one ended", async () => {
  const place = await accepted();
  await place.ask();
  const markOf = () => {
    const { publish } = place.create();
    return publish.plan(publish.objects()[0]!, place.clock.now()).due[0]!.mark;
  };
  const before = markOf();
  place.app.branches["factory"] = "a1";
  await place.create().send();
  await place.ask({ request: 2 });
  // With the same one, the loop would record that the first look did not advance.
  expect(markOf()).not.toBe(before);
});

test("who never asked is unknown, and a unit that does not exist is a defect", async () => {
  const place = await accepted();
  expect(await place.create().publish.state(first)).toEqual({ kind: "unknown" });
  await place.ask();
  expect(await place.create().publish.state({ ...first, attempt: 2 })).toEqual({ kind: "unknown" });
  await expect(place.ask({ unit: "none" } as never)).rejects.toThrow("none does not exist");
  expect(place.publications.size).toBe(1);
});

test("a run that only published is over when its end comes, and another unit goes on", async () => {
  const place = await accepted();
  await place.ask({ run: "r2" });
  place.workAuthorization.units.set(w1, { ...yes, run: "r2" });
  await over(place, "r2");
  await over(place, "never here");
  expect(place.changeOf().overRuns).toEqual(["r2"]);
  expect(place.changes.get(w2)!.overRuns).toEqual([]);
  await place.finish();
  expect(place.sent).toEqual([]);
});

/** From the request to the end, with as many attempts as Execution would make. */
async function publish(place: Place): Promise<void> {
  for (const attempt of [1, 2, 3]) {
    await place.ask({ attempt, request: attempt });
    await place.finish();
    if ((await place.answer(attempt)).kind === "under-way") return;
  }
}
const fates = [
  ["answered", 4],
  ["lost", 5],
  ["vanished", 9],
] as const;
test.each(fates)(
  "a branch that is %s has as many writes as the falls below",
  async (fate, total) => {
    const place = await accepted();
    place.github.fates.push(fate);
    const { done } = place.writes;
    await publish(place);
    expect(place.writes.done - done).toBe(total);
  },
);
test.each(
  fates.flatMap(([fate, total]) => Array.from({ length: total }, (_, after) => ({ fate, after }))),
)(
  "a fall after $after writes, with the branch $fate: at most one for each attempt",
  async (fall) => {
    const place = await accepted();
    place.github.fates.push(fall.fate);
    place.writes.last = place.writes.done + fall.after;
    await expect(publish(place)).rejects.toThrow("the process fell");
    place.writes.last = Number.POSITIVE_INFINITY;
    const known = [...place.publications.values()];
    const attempt = known[0]?.asked.attempt ?? 1;
    const left = place.sent.length;
    await place.ask({ attempt, request: attempt });
    // What may have left is read before anything else.
    const isOut = known[0]?.branch.sending != null;
    await place.create().send();
    expect(isOut ? place.sent.length : left).toBe(left);
    await place.finish();
    if ((await place.answer(attempt)).kind !== "under-way") {
      await place.ask({ attempt: attempt + 1, request: attempt + 1 });
      await place.finish();
    }
    expect(place.branchOf()).toBe("c1");
    expect(place.sent.length).toBeLessThanOrEqual(
      [...place.publications.values()][0]!.asked.attempt,
    );
  },
);
