import { describe, expect, test, vi } from "vitest";
import type { PublishAnswer } from "@factory/execution/api/publish-activity";
import { type Publication, toCheck } from "../../src/domain/publication.ts";
import { addPullRequest, factory } from "../doubles/github.ts";
import { minute, w1 } from "./installation.ts";
import {
  accepted,
  branch,
  branchChanged,
  conditionOf,
  conditions,
  done,
  first,
  heldBy,
  marker,
  type Name,
  noAnswer,
  noEffect,
  own,
  type Place,
  refusedBy,
  underWay,
} from "./publishing.ts";

/** The branch of W1 is on GitHub, and the pull request is what is missing. */
async function sent() {
  const place = await accepted();
  await place.ask();
  await place.create().send();
  expect([await place.answer(), place.branchOf(), place.opened]).toEqual([underWay, "c1", []]);
  return place;
}
const situationsOf = async (place: Place) => {
  const { changeSituation, readinessSituation } = place.create();
  const change = await changeSituation.read({ unit: w1 });
  const readiness = await readinessSituation.read({ unit: w1 });
  if (change.kind !== "known" || readiness.kind !== "known") throw new Error("it is not known");
  return { ...change, ...readiness };
};

test("the pull request of a version: how it is born, and who knows of it", async () => {
  const place = await sent();
  expect(await situationsOf(place)).toMatchObject({ publishedVersion: 1, pullRequest: null });
  await place.finish();
  expect(place.opened).toEqual([
    {
      title: "Aceitar cartão",
      head: branch,
      base: "main",
      isDraft: true,
      body: [
        marker,
        "Closes acme/app#42",
        "_Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._",
        "Texto",
      ].join("\n\n"),
    },
  ]);
  expect(await place.answer()).toEqual(done);
  expect(place.nativeAnswers.noted).toEqual([
    { unit: w1, run: "r1", position: "1", attempt: 1, answer: { ...done, number: 2 } },
  ]);
  const { number, url } = done.pullRequest;
  const linked = { number, url, node: "PR_777_1", state: "open", readAt: null, merge: null };
  expect([...place.pullRequests]).toEqual([[w1, { tip: "c1", linked }]]);
  expect(await situationsOf(place)).toMatchObject({
    publishedVersion: 1,
    pullRequest: { number, url },
    effects: [],
    state: "open",
    integration: { kind: "open" },
  });
});

test("a fall before the unit has what its publication confirmed: who asks already knows it", async () => {
  const place = await sent();
  await place.finish();
  const before = await situationsOf(place);
  place.pullRequests.clear();
  expect(await situationsOf(place)).toEqual(before);
});

test("a fall before the unit has it, and nobody asks to publish again: a cycle reads it all the same", async () => {
  const place = await sent();
  await place.create().send();
  // The publication has it, and Execution was not told yet.
  const [[id, publication]] = [...place.publications] as [[string, Publication]];
  const untold = publication.answers.filter(({ answer }) => answer.kind === "done");
  place.publications.set(id, { ...publication, untold });
  place.pullRequests.set(w1, { tip: "c1", linked: null });
  // Nor can it be.
  place.nativeAnswers.published = async () => {
    throw new Error("broken");
  };
  await expect(place.create().inform()).rejects.toThrow("broken");
  place.app.pullRequests[0]!.state = "merged";
  await place.create().observe();
  expect(await situationsOf(place)).toMatchObject({ state: "integrated" });
});

test("the target has another branch, and asks for one that is ready, and the title would close an issue", async () => {
  const place = await accepted();
  place.app.branches["release"] = "a1";
  place.change({ base: "release", openPullRequestAs: "ready" });
  await place.ask({ title: "Fixes #3" });
  await place.finish();
  expect(place.opened).toMatchObject([
    { base: "release", isDraft: false, title: "F\u200Bixes #3" },
  ]);
});

describe("no pull request is opened when", () => {
  // The others are only of the branch.
  const names = (Object.keys(conditions) as Name[]).filter(
    (name) =>
      ![
        "there is no version",
        "it has a commit of the Factory",
        "the branch already existed",
        "another branch has a part of the name",
      ].includes(name),
  );
  test.for(names)("%s", async (name) => {
    const place = await sent();
    const { set, isTransient } = conditionOf(name);
    set(place);
    const before = place.app.pullRequests.length;
    await place.create().send();
    expect(await place.answer()).toEqual(isTransient ? underWay : heldBy(name));
    await place.finish();
    expect(await place.answer()).toEqual(heldBy(name));
    expect(place.opened).toEqual([]);
    expect(place.app.pullRequests).toHaveLength(before);
  });

  test("the one of the Factory was already merged", async () => {
    const place = await sent();
    addPullRequest(place.app, { ...own, state: "merged" });
    await place.finish();
    expect(await place.answer()).toEqual(heldBy("its pull request is closed"));
    expect(place.opened).toEqual([]);
  });
});

const meanwhile: Record<string, { act: (place: Place) => unknown; answer: object }> = {
  "the team stops the Installation": {
    act: ({ operatingCondition }) => (operatingCondition.isStopping = true),
    answer: underWay,
  },
  "the Work is cancelled": {
    act: conditions["the Work was cancelled"].set,
    answer: heldBy("the Work was cancelled"),
  },
  "the ticket cannot be read any more": {
    act: conditions["nobody could read the ticket"].set,
    answer: underWay,
  },
  "the run is over": {
    act: ({ create }) =>
      create().ended({
        unit: w1,
        run: "r1",
        number: 2,
        at: "2026-12-26T10:00:00.000Z",
        spent: { seconds: 1, costMicroUsd: 1, unknownMessages: 0 },
        retained: null,
      }),
    answer: heldBy("the run is over"),
  },
  "the unit ends": {
    act: conditions["the unit ended"].set,
    answer: heldBy("the unit ended"),
  },
};
test.each(Object.entries(meanwhile))(
  "while the pull request is prepared, %s: nothing leaves",
  async (_, { act, answer }) => {
    const place = await sent();
    place.github.meanwhile = async () => {
      await act(place);
    };
    await place.create().send();
    expect(await place.answer()).toEqual(answer);
    expect(place.opened).toEqual([]);
    expect(place.app.pullRequests).toEqual([]);
  },
);

test.each<[what: string, act: (place: Place) => unknown, name: Name | "changed"]>([
  [
    "somebody closes one",
    ({ app }) => addPullRequest(app, { ...own, state: "closed" }),
    "its pull request is closed",
  ],
  [
    "somebody opens one",
    ({ app }) => addPullRequest(app, { head: branch }),
    "a person has a pull request of the branch",
  ],
  ["the branch changes", ({ app }) => (app.branches[branch] = "d1"), "changed"],
  ["the branch is deleted", ({ app }) => delete app.branches[branch], "changed"],
])("%s after the first question: nothing leaves", async (_, act, name) => {
  const place = await sent();
  const ask = place.workAuthorization.forRunEffect.bind(place.workAuthorization);
  vi.spyOn(place.workAuthorization, "forRunEffect").mockImplementationOnce(async (request) => {
    act(place);
    return await ask(request);
  });
  const before = place.app.pullRequests.length;
  await place.create().send();
  await place.finish();
  const changed = { kind: "held", fact: branchChanged, details: null };
  expect(await place.answer()).toEqual(name === "changed" ? changed : heldBy(name));
  expect(place.opened).toEqual([]);
  expect(place.app.pullRequests.length - before).toBeLessThanOrEqual(1);
});

test("a person has a commit over the one of the Factory: after they take it away, the same attempt opens it", async () => {
  const place = await sent();
  place.app.branches[branch] = "d1";
  await place.clock.advance(minute);
  await place.create().send();
  expect(await place.answer()).toEqual({ kind: "held", fact: branchChanged, details: null });
  place.app.branches[branch] = "c1";
  await place.ask({ request: 2 });
  await place.finish();
  expect(await place.answer()).toEqual(done);
  expect(place.sent).toEqual(["c1"]);
});

test("GitHub still shows the branch as it was before: it waits, and nobody is called", async () => {
  const place = await accepted();
  place.github.stale = { branches: { main: "a1" }, pullRequests: [] };
  await place.ask();
  for (const seconds of [0, 10, 20]) {
    await place.clock.advance(seconds * 1000);
    await place.create().send();
    expect([await place.answer(), place.opened]).toEqual([underWay, []]);
  }
  place.github.stale = undefined;
  await place.clock.advance(minute);
  await place.create().send();
  expect(await place.answer()).toEqual(done);
  expect(place.told()).toEqual([[2, "done"]]);
});

const refused = refusedBy("provider-refused", "o GitHub recusou o envio", {
  kind: "message",
  message: "the words of GitHub",
});
test("GitHub does not open it: only another attempt does", async () => {
  const place = await sent();
  place.github.fates.push("refused");
  await place.finish();
  expect(await place.answer()).toEqual(refused);
  expect(place.app.pullRequests).toEqual([]);

  // The branch is there: a person may even have deleted what the first attempt found.
  await place.ask({ attempt: 2, request: 2 });
  await place.finish();
  expect(await place.answer(2)).toEqual(done);
  expect(place.sent).toEqual(["c1"]);
  expect(place.app.pullRequests).toHaveLength(1);
});

test.each(["limited", "not-sent"] as const)(
  "nothing left (%s): it waits, and the same attempt opens it",
  async (fate) => {
    const place = await sent();
    place.github.fates.push(...Array<typeof fate>(5).fill(fate));
    for (const _ of [1, 2, 3, 4, 5]) {
      await step(place);
      expect(await place.answer()).toEqual(underWay);
    }
    await step(place);
    expect(await place.answer()).toEqual(done);
    expect(place.told()).toEqual([[2, "done"]]);
    expect(place.app.pullRequests).toHaveLength(1);
  },
);
test("nothing left, until the calendar is over: the team is told", async () => {
  const place = await sent();
  place.github.fates.push(...Array<"limited">(40).fill("limited"));
  await place.finish();
  expect(await place.answer()).toEqual({ kind: "held", fact: noAnswer, details: null });
  expect(place.app.pullRequests).toEqual([]);
});

test("a person opens one right before: GitHub says so, and theirs stays as it is", async () => {
  const place = await sent();
  place.github.meanwhile = () => void addPullRequest(place.app, { head: branch });
  await place.create().send();
  const text = "já há um PR aberto para a branch, o #1, que a Factory não criou";
  expect(await place.answer()).toEqual(refusedBy("foreign-pull-request", text));
  expect(place.app.pullRequests).toMatchObject([{ body: "", author: { login: "ana" } }]);
  expect(await situationsOf(place)).toMatchObject({ pullRequest: null, state: "none" });
});

/** It left, and the answer did not come. */
async function uncertain(fate: "lost" | "vanished") {
  const place = await sent();
  place.github.fates.push(fate);
  await place.create().send();
  expect(await place.answer()).toEqual({ kind: "uncertain" });
  const [effect] = (await situationsOf(place)).effects;
  expect(effect).toEqual({
    effect: `${w1}/r1/1/pull-request`,
    type: "pull-request",
    since: "2026-12-26T10:08:00.000Z",
    nextAt: "2026-12-26T10:08:10.000Z",
    lastCheckedAt: null,
  });
  return place;
}
/** One more step of the calendar. */
async function step(place: Place) {
  await place.clock.advance(30 * minute);
  await place.create().send();
}

test.each(["open", "closed", "merged"] as const)(
  "the answer is lost, and the pull request is there, %s: it is the one of the unit, and no other is opened",
  async (state) => {
    const place = await uncertain("lost");
    // To find out is not to send, and a person may already have a commit over it.
    for (const name of ["the unit ended", "the run is over", "the Work was cancelled"] as const)
      conditions[name].set(place);
    place.app.branches[branch] = "d1";
    place.app.pullRequests[0]!.state = state;
    await place.finish();
    expect(await place.answer()).toEqual(done);
    expect(place.opened).toHaveLength(1);
    expect(place.told()).toEqual([
      [2, "uncertain"],
      [3, "done"],
    ]);
    expect(await situationsOf(place)).toMatchObject(
      state === "merged"
        ? { state: "integrated", integration: { kind: "undetermined" } }
        : { state, integration: { kind: state } },
    );
  },
);

test.each(["open", "closed", "merged"] as const)(
  "somebody wrote the description again before anybody knew of it (%s): it is still the one of the unit",
  async (state) => {
    const place = await uncertain("lost");
    Object.assign(place.app.pullRequests[0]!, { body: "of a person", state });
    await step(place);
    expect(await place.answer()).toEqual(done);
    expect(place.opened).toHaveLength(1);
  },
);

test("the same, and it was already taken for closed: no other is opened", async () => {
  const place = await sent();
  const closed = addPullRequest(place.app, { ...own, state: "closed" });
  await step(place);
  expect(await place.answer()).toEqual(heldBy("its pull request is closed"));
  closed.body = "of a person";
  await place.ask({ request: 2 });
  await place.finish();
  expect(await place.answer()).toEqual(heldBy("its pull request is closed"));
  expect(place.opened).toEqual([]);
});

test("of two with the marker, the team takes it from one: the other is the one of the unit", async () => {
  const place = await sent();
  addPullRequest(place.app, { ...own, state: "closed", body: "of a person" });
  addPullRequest(place.app, own);
  await place.finish();
  expect(await place.answer()).toMatchObject({ kind: "done", pullRequest: { number: 2 } });
  expect(place.opened).toEqual([]);
});

test("it did not arrive: three readings in a row prove it, and only another attempt opens it", async () => {
  const place = await uncertain("vanished");
  for (const _ of [1, 2]) {
    await step(place);
    expect(await place.answer()).toEqual({ kind: "uncertain" });
  }
  // This one says nothing: it begins again.
  place.github.isDown = true;
  await step(place);
  place.github.isDown = false;
  for (const _ of [1, 2]) {
    await step(place);
    expect(await place.answer()).toEqual({ kind: "uncertain" });
  }
  await step(place);
  expect(await place.answer()).toEqual(noEffect);
  expect(place.opened).toHaveLength(1);
  await place.ask({ attempt: 2, request: 2 });
  await place.finish();
  expect(await place.answer(2)).toEqual(done);
  expect(place.app.pullRequests).toHaveLength(1);
});

test("it is taken for lost, and GitHub shows it later: the next attempt finds it", async () => {
  const place = await uncertain("lost");
  place.github.stale = { branches: { ...place.app.branches }, pullRequests: [] };
  await place.finish();
  expect(await place.answer()).toEqual(noEffect);
  place.github.stale = undefined;
  await place.ask({ attempt: 2, request: 2 });
  await place.finish();
  expect(await place.answer(2)).toEqual(done);
  expect(place.opened).toHaveLength(1);
});

test("the same, and GitHub still does not show it: it refuses the second one, and the first is linked when it appears", async () => {
  const place = await uncertain("lost");
  place.github.stale = { branches: { ...place.app.branches }, pullRequests: [] };
  await place.finish();
  await place.ask({ attempt: 2, request: 2 });
  await place.create().send();
  expect(await place.answer(2)).toEqual({ kind: "uncertain" });
  place.github.stale = undefined;
  await place.finish();
  expect(await place.answer(2)).toEqual(done);
  expect(place.opened).toHaveLength(2);
  expect(place.app.pullRequests).toHaveLength(1);
});

test("GitHub says that there is one, and nobody can read it", async () => {
  const place = await sent();
  place.github.meanwhile = () => {
    addPullRequest(place.app, own);
    place.github.stale = { branches: {}, pullRequests: [] };
  };
  await place.create().send();
  place.github.meanwhile = undefined;
  // This one does not count among the three.
  for (const _ of [1, 2]) {
    await step(place);
    expect(await place.answer()).toEqual({ kind: "uncertain" });
  }
  place.github.stale = undefined;
  await place.finish();
  expect(await place.answer()).toEqual(done);
});

test("the answer is lost, and a person has one: only the three readings say that the one of the Factory is not there", async () => {
  const place = await uncertain("vanished");
  addPullRequest(place.app, { head: branch });
  await step(place);
  expect(await place.answer()).toEqual({ kind: "uncertain" });
  await place.finish();
  expect(await place.answer()).toEqual(noEffect);
  expect(place.opened).toHaveLength(1);
});

test("somebody changed where a pull request goes to before anybody knew of it: the team is told, and no other is opened", async () => {
  const place = await uncertain("lost");
  place.app.pullRequests[0]!.base = "release";
  await step(place);
  const { code, text } = conditions["its pull request goes to another branch"].fact;
  expect(await place.answer()).toEqual(refusedBy(code, text));
  await place.ask({ attempt: 2, request: 2 });
  await place.finish();
  expect(await place.answer(2)).toEqual(heldBy("its pull request goes to another branch"));
  // It goes back: it is the one of the unit.
  place.app.pullRequests[0]!.base = "main";
  await place.ask({ attempt: 2, request: 3 });
  await place.finish();
  expect(await place.answer(2)).toEqual(done);
  expect(place.opened).toHaveLength(1);
});

/** GitHub is out until the calendar is over. */
async function unresolved(fate: "lost" | "vanished") {
  const place = await uncertain(fate);
  place.github.isDown = true;
  await place.finish();
  expect(await place.answer()).toEqual({ kind: "unresolved", fact: noAnswer, details: null });
  place.github.isDown = false;
  return place;
}
/** The team asks for one more reading. */
function check(place: Place) {
  const [[id, publication]] = [...place.publications] as [[string, Parameters<typeof toCheck>[0]]];
  place.publications.set(id, toCheck(publication));
}

test.each([
  ["lost", done],
  ["vanished", noEffect],
] as const)(
  "the calendar is over, and the team asks for one more reading (%s)",
  async (fate, answer) => {
    const place = await unresolved(fate);
    // Only a person goes on.
    expect(await place.create().send()).toEqual([]);
    const [before] = (await situationsOf(place)).effects;
    expect(before).toMatchObject({ nextAt: null });

    place.github.isDown = true;
    check(place);
    await place.finish();
    expect(await place.answer()).toMatchObject({ kind: "unresolved" });
    const [after] = (await situationsOf(place)).effects;
    expect(after!.lastCheckedAt! > before!.lastCheckedAt!).toBe(true);

    place.github.isDown = false;
    check(place);
    await place.finish();
    expect(await place.answer()).toEqual(answer);
    expect((await situationsOf(place)).effects).toEqual([]);
    expect(place.opened).toHaveLength(1);
  },
);

test("the team asks for a reading in a stop: it is done after it, and it sends nothing", async () => {
  const place = await uncertain("vanished");
  check(place);
  place.operatingCondition.isStopping = true;
  expect(await place.create().send()).toEqual([{ waitSeconds: 60 }]);
  place.operatingCondition.isStopping = false;
  await place.create().send();
  expect(await place.answer()).toEqual({ kind: "uncertain" });
  expect(place.opened).toHaveLength(1);
  // The calendar goes on from where it was.
  expect(await place.create().send()).toEqual(["2026-12-26T10:08:10Z"]);
});

describe("the change has a workflow", () => {
  async function withWorkflow() {
    const place = await accepted("w1");
    const version = place.apply(true, "web");
    await place.ask({ version: "w1" });
    return { ...place, version };
  }
  const notAllowed = {
    kind: "held",
    fact: {
      code: "workflow-not-allowed",
      text: "esta mudança altera `.github/workflows/ci.yml`, e este alvo não deixa a Factory alterar workflows",
    },
    details: null,
  };

  test("the target lets it: the repository says which one it is", async () => {
    const place = await withWorkflow();
    await place.finish();
    expect(place.sent).toEqual(["w1"]);
  });

  test("the target has another repository now: its name says which one it is", async () => {
    const place = await withWorkflow();
    place.apply(true, "app", "acme/store");
    await place.finish();
    expect(place.sent).toEqual(["w1"]);
  });

  test.each<[string, (place: Place) => unknown]>([
    ["the target does not let it any more", ({ apply }) => apply(false)],
    [
      "the Definition does not have the target any more",
      ({ apply }) => apply(true, "web", "acme/web"),
    ],
  ])("%s: nothing leaves", async (_, act) => {
    const place = await withWorkflow();
    act(place);
    await place.finish();
    expect(await place.answer()).toEqual(notAllowed);
    expect(place.sent).toEqual([]);
  });

  test("a person sent the branch: it is confirmed, and the pull request is opened", async () => {
    const place = await withWorkflow();
    place.apply(false);
    await place.finish();
    place.app.branches[branch] = "w1";
    await place.ask({ version: "w1", request: 2 });
    await place.finish();
    expect(await place.answer()).toEqual({ ...done, tip: "w1" });
    expect(place.sent).toEqual([]);
  });

  test("nobody can read what is applied: it waits", async () => {
    const place = await withWorkflow();
    place.applied.damage(place.version);
    await place.create().send();
    expect(await place.answer()).toEqual(underWay);
    await place.finish();
    expect(await place.answer()).toEqual({
      kind: "held",
      fact: {
        code: "definition-unreadable",
        text: "a cópia guardada da Definição aplicada está estragada",
      },
      details: null,
    });
    place.applied.repair(place.version);
    await place.ask({ version: "w1", request: 2 });
    await place.finish();
    expect(place.sent).toEqual(["w1"]);
  });
});

describe("the unit already has a pull request", () => {
  async function published() {
    const place = await sent();
    await place.finish();
    return place;
  }

  test("the same version again: it is done at once, without a look", async () => {
    const place = await published();
    place.github.isDown = true;
    const again = { position: "2", title: null, body: null } as never;
    expect(await place.ask(again)).toEqual({ ...done, number: 1 });
    expect(await place.create().send()).toEqual([]);
    expect(await situationsOf(place)).toMatchObject({ publishedVersion: 1 });
  });

  test("another version: only the branch leaves, also after somebody edited the description", async () => {
    const place = await published();
    place.app.pullRequests[0]!.body = "of a person";
    place.promote("c2");
    await place.ask({ position: "2", version: "c2" });
    await place.create().send();
    const answer = await place.create().publish.state({ ...first, position: "2" });
    expect(answer).toEqual({ ...done, tip: "c2", number: 2 });
    expect([place.sent, place.opened.length]).toEqual([["c1", "c2"], 1]);
    expect(await situationsOf(place)).toMatchObject({ publishedVersion: 2 });
  });

  test("the clock went back between two versions: the last one is still the one on GitHub, and the next one leaves", async () => {
    const place = await published();
    for (const [index, version] of ["c2", "c3"].entries()) {
      place.clock.set("2026-12-26T08:00:00.000Z");
      place.promote(version);
      const position = String(index + 2);
      await place.ask({ position, version });
      await place.finish();
      const answer = await place.create().publish.state({ ...first, position });
      expect(answer).toMatchObject({ kind: "done", tip: version });
      expect(await situationsOf(place)).toMatchObject({ publishedVersion: index + 2 });
    }
    expect(place.sent).toEqual(["c1", "c2", "c3"]);
  });

  test("somebody closed it: no other takes its place", async () => {
    const place = await published();
    place.app.pullRequests[0]!.state = "closed";
    place.promote("c2");
    await place.ask({ position: "2", version: "c2" });
    await place.finish();
    const answer = await place.create().publish.state({ ...first, position: "2" });
    expect(answer).toMatchObject(heldBy("its pull request is closed"));
    expect([place.sent, place.opened.length]).toEqual([["c1"], 1]);
  });

  test("the attempt after one that was refused finds that another activity published it", async () => {
    const place = await sent();
    place.github.fates.push("refused");
    await place.create().send();
    await place.ask({ position: "2" });
    await place.finish();
    expect(await place.ask({ attempt: 2, request: 2 })).toEqual({ ...done, number: 3 });
    expect(place.opened).toHaveLength(2);
    expect(place.app.pullRequests).toHaveLength(1);
  });
});

test.each(["title", "body"])("without a pull request, a request needs a %s", async (field) => {
  const place = await accepted();
  await expect(place.ask({ [field]: null })).rejects.toThrow("there is no pull request yet");
  expect(place.publications.size).toBe(0);
});

test("the module stops before the pull request leaves: nothing is recorded, and the attempt goes on", async () => {
  const place = await sent();
  const before = [...place.publications];
  const created = place.create();
  place.github.meanwhile = (signal) => {
    created.stop();
    // Who sends stops waiting too.
    expect(signal.aborted).toBe(true);
  };
  await created.send();
  expect([...place.publications]).toEqual(before);
  place.github.meanwhile = undefined;
  await place.finish();
  expect(await place.answer()).toEqual(done);
  expect(place.opened).toHaveLength(1);
});

test("the module stops after the pull request left: the next start reads at once, and opens no other", async () => {
  const place = await sent();
  const created = place.create();
  let left = 0;
  place.opened.push = () => {
    created.stop();
    return (left += 1);
  };
  place.github.fates.push("lost");
  await created.send();
  expect(await place.answer()).toEqual(underWay);
  await place.create().send();
  expect(await place.answer()).toEqual(done);
  expect(left).toBe(1);
});

test("Execution cannot take an answer: it is told again, and nothing is sent again", async () => {
  const place = await sent();
  const published = vi.spyOn(place.nativeAnswers, "published");
  published.mockRejectedValueOnce(new Error("its record is damaged"));
  await expect(place.create().send()).rejects.toThrow("its record is damaged");
  expect(place.told()).toEqual([]);
  await place.create().send();
  expect(place.told()).toEqual([[2, "done"]]);
  expect(place.create().publish.objects()).toEqual([]);
  expect(place.opened).toHaveLength(1);
});

test("two answers change while Execution cannot take any: it is told both, in order", async () => {
  const place = await sent();
  place.github.fates.push("lost");
  const published = vi.spyOn(place.nativeAnswers, "published");
  published.mockRejectedValue(new Error("its record is damaged"));
  // The loop goes on with the other operation of the publication.
  for (const kind of ["uncertain", "done"]) {
    await expect(place.create().send()).rejects.toThrow("its record is damaged");
    const { publish } = place.create();
    const looks = publish.plan(publish.objects()[0]!, place.clock.now()).due.slice(1);
    for (const { run } of looks) await run(new AbortController().signal);
    expect(await place.answer()).toMatchObject({ kind });
    await place.clock.advance(minute);
  }
  published.mockRestore();
  await place.create().inform();
  expect(place.told()).toEqual([
    [2, "uncertain"],
    [3, "done"],
  ]);
});

/** From the request to the end, with as many attempts as Execution would make. Answers what it was answered. */
async function publish(place: Place, from = 1): Promise<PublishAnswer> {
  let answer: PublishAnswer;
  for (let attempt = from; ; attempt += 1) {
    await place.ask({ attempt, request: attempt });
    await place.finish();
    answer = (await place.create().publish.state({ ...first, attempt })) as PublishAnswer;
    if (answer.kind !== "no-effect") return answer;
  }
}
const fates = [
  ["answered", "answered", 10],
  ["lost", "answered", 13],
  ["vanished", "answered", 17],
  ["answered", "lost", 12],
  ["answered", "vanished", 19],
] as const;
test.each(fates)(
  "with the branch %s and the pull request %s, there are as many writes as the falls below",
  async (branchFate, pullRequestFate, total) => {
    const place = await accepted();
    const again = branchFate === "vanished" ? (["answered"] as const) : [];
    place.github.fates.push(branchFate, ...again, pullRequestFate);
    const before = place.writes.done;
    expect(await publish(place)).toMatchObject(done);
    expect(place.writes.done - before).toBe(total);
  },
);
test.each(
  fates.flatMap(([branchFate, pullRequestFate, total]) =>
    Array.from({ length: total }, (_, after) => ({ branchFate, pullRequestFate, after })),
  ),
)(
  "a fall after $after writes, with the branch $branchFate and the pull request $pullRequestFate: there is only one",
  async ({ branchFate, pullRequestFate, after }) => {
    const place = await accepted();
    const again = branchFate === "vanished" ? (["answered"] as const) : [];
    place.github.fates.push(branchFate, ...again, pullRequestFate);
    place.writes.last = place.writes.done + after;
    await expect(publish(place)).rejects.toThrow("the process fell");
    place.writes.last = Number.POSITIVE_INFINITY;

    const [known] = place.publications.values();
    const left = [place.sent.length, place.opened.length];
    const isOut = (known?.pullRequest ?? known?.branch)?.sending != null;
    // What may have left is read before anything else.
    if (isOut) await place.create().send();
    expect([place.sent.length, place.opened.length]).toEqual(left);
    expect(await publish(place, known?.asked.attempt)).toMatchObject(done);

    expect(place.branchOf()).toBe("c1");
    expect(place.app.pullRequests).toMatchObject([{ author: factory, head: branch }]);
    expect(place.pullRequests.get(w1)).toMatchObject({ tip: "c1", linked: { number: 1 } });
    const { asked, answers, untold } = [...place.publications.values()][0]!;
    expect(place.sent.length).toBeLessThanOrEqual(asked.attempt);
    expect(place.opened.length).toBeLessThanOrEqual(asked.attempt);
    expect(untold).toEqual([]);
    const numbers = place.told().map(([number]) => number);
    expect(numbers).toEqual(numbers.toSorted((one, other) => Number(one) - Number(other)));
    expect(numbers.at(-1)).toBe(answers.at(-1)!.answer.number);
  },
);
