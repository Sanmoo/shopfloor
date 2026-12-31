import {
  access,
  constants,
  mkdir,
  readdir,
  readFile,
  readlink,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ChangeAroundActivity } from "../src/api/change-around-activity.ts";
import type { ActivityRef } from "../src/api/types.ts";

type CodeRequest = Parameters<ChangeAroundActivity["copyCode"]>[0];
type Declared = Awaited<ReturnType<ChangeAroundActivity["effectiveDeclaration"]>>;
type Prepared = Awaited<ReturnType<ChangeAroundActivity["prepare"]>>;
type Judged = Awaited<ReturnType<ChangeAroundActivity["inspect"]>>;
type PreserveRequest = Parameters<ChangeAroundActivity["preserve"]>[0];
type Preserved = Awaited<ReturnType<ChangeAroundActivity["preserve"]>>;
/** By path. A link says where it points to. */
export type CommitFiles = Readonly<
  Record<string, string | { readonly link: string } | { readonly executable: string }>
>;
type TextFiles = Readonly<Record<string, string>>;
/** What one commit of the target has. `declaration`: the files where the unit declares its environment. null: there is nothing there. */
export type TargetFiles = {
  readonly code: CommitFiles;
  readonly declaration: CommitFiles | null;
};

/** A unit that began, and whose code nobody read yet. */
export type ChangeAroundActivitySetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ChangeAroundActivity>;
  /** The first attempt of an activity of the unit, which may change the code. */
  activity: ActivityRef;
  /** The target branch goes to a new commit, with only these files. Answers which one. */
  moveTarget: (files: TargetFiles) => Promise<string>;
  /** The unit has a new commit, with only these files. Answers which one. */
  commit: (files: CommitFiles) => Promise<Omit<CodeRequest, "into">>;
  /** After the first `prepare`: the activity has a new good point, a commit with only these files. Answers which one. */
  keepPoint: (files: CommitFiles) => Promise<string>;
  /** A new and empty folder, which goes away with the test. */
  folder: () => Promise<string>;
  /** A new sandbox, without code. Answers its resource. */
  sandbox: () => Promise<string>;
  /** The text of a file of a sandbox. `path`: as it is inside. */
  readIn: (sandbox: string, path: string) => Promise<string>;
  /** What an agent does there, without a commit. */
  writeIn: (sandbox: string, path: string, text: string) => Promise<void>;
  /** The agent commits there, in the branch that it got, with only these files. `checkout`: where the code is. Answers which commit. */
  commitIn: (sandbox: string, checkout: string, files: TextFiles) => Promise<string>;
  /** The same, and the branch has only this commit: nothing of what the agent got comes before it. */
  commitAloneIn: (sandbox: string, checkout: string, files: TextFiles) => Promise<string>;
  /** From now on, the sandbox does not answer, and nobody knows whether it runs. */
  silence: (sandbox: string) => Promise<void>;
  /** After `silence`: as it was. */
  answersAgain: (sandbox: string) => Promise<void>;
  /** The sandbox ended, and Resources says so. */
  vanish: (sandbox: string) => Promise<void>;
  /** From now on, the sandbox answers and refuses everything. */
  refuse: (sandbox: string) => Promise<void>;
  /** Something that the implementer needs and cannot read now. */
  cannotRead: () => Promise<void>;
  /** After `cannotRead`. */
  readsAgain: () => Promise<void>;
  /** The unit is over. */
  endUnit: () => Promise<void>;
};

const declaration: CommitFiles = {
  Dockerfile: "FROM debian:13\n",
  "setup/tools.sh": { executable: "apt-get install -y git\n" },
};
const first: TargetFiles = { code: { "a.ts": "one" }, declaration };
const newer: TargetFiles = {
  code: { "a.ts": "two" },
  declaration: { Dockerfile: "FROM debian:14\n" },
};

/** The files in the form that the contract gives them, in any order. */
function filesOf(answer: Declared) {
  assert(answer.kind === "identified", answer.kind);
  return Object.fromEntries(
    answer.files.map(({ path, content, executable }) => {
      const text = new TextDecoder().decode(content);
      return [path, executable ? { executable: text } : text];
    }),
  );
}

function saysWhy<Answer extends { readonly kind: string }>(answer: Answer): Answer {
  assert("fact" in answer, answer.kind);
  const { code, text } = answer.fact as { code: string; text: string };
  assert.isNotEmpty(code);
  assert.isNotEmpty(text);
  return answer;
}

/** The environment of the first sandbox was declared, in a commit of the target. */
async function declared(setup: ChangeAroundActivitySetup) {
  const commit = await setup.moveTarget(first);
  const change = await setup.open();
  filesOf(await change.effectiveDeclaration({ ...setup.activity, request: 1 }));
  return { change, commit };
}

const isReady = (answer: Prepared) => {
  assert(answer.kind === "ready", answer.kind);
  const [checkout] = answer.checkouts;
  assert(checkout !== undefined && answer.checkouts.length === 1);
  return { answer, checkout, file: `${checkout.path}/a.ts` };
};

/** And the code is in it. */
async function prepared(setup: ChangeAroundActivitySetup, mayModify = true) {
  const { change, commit } = await declared(setup);
  const request = { ...setup.activity, sandbox: await setup.sandbox(), mayModify };
  const ready = isReady(await change.prepare(request));
  const { path } = ready.checkout;
  const asked = { ...request, cessation: 1, final: true, nothingRan: false };
  return {
    change,
    commit,
    request,
    asked,
    ...ready,
    commitIn: (files: TextFiles) => setup.commitIn(request.sandbox, path, files),
    commitAloneIn: (files: TextFiles) => setup.commitAloneIn(request.sandbox, path, files),
    inspect: (delivery: number) => change.inspect({ ...request, delivery }),
    /** The first time, an agent worked there, and nothing else is going to. */
    preserve: (own: Partial<PreserveRequest> = {}) => change.preserve({ ...asked, ...own }),
  };
}

/** What the next activity of the unit gets, in another sandbox. */
async function preparedNext(setup: ChangeAroundActivitySetup, change: ChangeAroundActivity) {
  const next = { ...setup.activity, position: "1", attempt: 1 };
  await change.effectiveDeclaration({ ...next, request: 1 });
  const request = { ...next, sandbox: await setup.sandbox(), mayModify: true };
  return { request, ...isReady(await change.prepare(request)) };
}

/** What the next attempt gets, in another sandbox. */
async function preparedAgain(
  setup: ChangeAroundActivitySetup,
  change: ChangeAroundActivity,
  mayModify: boolean,
) {
  const next = { ...setup.activity, attempt: 2 };
  await change.effectiveDeclaration({ ...next, request: 2 });
  const sandbox = await setup.sandbox();
  return { sandbox, ...isReady(await change.prepare({ ...next, sandbox, mayModify })) };
}

const saysWhatToCorrect = (answer: Judged): Judged => {
  assert(answer.kind === "correctable", answer.kind);
  assert.isNotEmpty(answer.reasons);
  for (const fact of answer.reasons) saysWhy({ kind: answer.kind, fact });
  return answer;
};

export const changeAroundActivityContractTests = contractTests<
  ChangeAroundActivity,
  ChangeAroundActivitySetup
>("change-around-activity", "inverted", {
  effectiveDeclaration: {
    identified: {
      "every file; the same request reads the same commit, also after a restart": async (setup) => {
        const { activity } = setup;
        const { change } = await declared(setup);
        await setup.moveTarget(newer);
        const same = { ...activity, request: 1 };
        assert.deepEqual(filesOf(await change.effectiveDeclaration(same)), declaration);
        const answer = await (await setup.open()).effectiveDeclaration(same);
        assert.deepEqual(filesOf(answer), declaration);
        return answer;
      },
      "a new request, before there is code in a sandbox, reads the target again": async (setup) => {
        const { change } = await declared(setup);
        await setup.moveTarget(newer);
        const answer = await change.effectiveDeclaration({ ...setup.activity, request: 2 });
        assert.deepEqual(filesOf(answer), newer.declaration);
        return answer;
      },
      "after that, always the commit where the code started": async (setup) => {
        const { change } = await prepared(setup);
        await setup.moveTarget(newer);
        const next = { ...setup.activity, attempt: 2, request: 2 };
        const answer = await change.effectiveDeclaration(next);
        assert.deepEqual(filesOf(answer), declaration);
        return answer;
      },
    },
    blocked: {
      "there is none, until somebody writes it: only an identified one is kept": async (setup) => {
        await setup.moveTarget({ ...first, declaration: null });
        const change = await setup.open();
        const request = { ...setup.activity, request: 1 };
        const answer = saysWhy(await change.effectiveDeclaration(request));
        await setup.moveTarget(first);
        assert.deepEqual(filesOf(await change.effectiveDeclaration(request)), declaration);
        return answer;
      },
      "it is not valid: a link in the place of a file": async (setup) => {
        const link = { link: "/etc/passwd" };
        await setup.moveTarget({ ...first, declaration: { Dockerfile: link } });
        const change = await setup.open();
        return saysWhy(await change.effectiveDeclaration({ ...setup.activity, request: 1 }));
      },
      "the unit is over": async (setup) => {
        const { change } = await declared(setup);
        await setup.endUnit();
        return saysWhy(await change.effectiveDeclaration({ ...setup.activity, request: 2 }));
      },
    },
    inconclusive: {
      "it cannot read what it needs, until it can": async (setup) => {
        await setup.moveTarget(first);
        await setup.cannotRead();
        const change = await setup.open();
        const request = { ...setup.activity, request: 1 };
        const answer = await change.effectiveDeclaration(request);
        await setup.readsAgain();
        assert.deepEqual(filesOf(await change.effectiveDeclaration(request)), declaration);
        return answer;
      },
    },
  },
  prepare: {
    ready: {
      "the commit of the last Declaration, also when the target moved, and after a restart": async (
        setup,
      ) => {
        const { change: before } = await declared(setup);
        const commit = await setup.moveTarget(newer);
        await before.effectiveDeclaration({ ...setup.activity, request: 2 });
        await setup.moveTarget(first);
        // As after a fall while the image was built.
        const change = await setup.open();
        const sandbox = await setup.sandbox();
        const request = { ...setup.activity, sandbox, mayModify: true };
        const { answer, checkout, file } = isReady(await change.prepare(request));
        assert.equal(checkout.commit, commit);
        assert.equal(await setup.readIn(sandbox, file), "two");
        assert.deepInclude(answer.change, {
          startCommit: commit,
          currentCommit: null,
          hasPullRequest: false,
        });
        assert.deepEqual(answer.recovery, []);
        // The same commit is the one that the agent process sees.
        const { repository } = checkout;
        const { unit } = setup.activity;
        const into = await setup.folder();
        assert.equal((await change.copyCode({ unit, repository, commit, into })).kind, "copied");
        assert.equal(await readFile(join(into, "a.ts"), "utf8"), "two");
        return answer;
      },
      "again, also after a restart: the same, and nothing there is touched": async (setup) => {
        const { change, request, answer, file } = await prepared(setup);
        await setup.writeIn(request.sandbox, file, "of the agent");
        assert.deepEqual(await change.prepare(request), answer);
        const again = await (await setup.open()).prepare(request);
        assert.deepEqual(again, answer);
        assert.equal(await setup.readIn(request.sandbox, file), "of the agent");
        return again;
      },
      "the next attempt in the same sandbox: what the agent left stays": async (setup) => {
        const { change, request, file } = await prepared(setup);
        await setup.writeIn(request.sandbox, file, "of the agent");
        const answer = await change.prepare({ ...request, attempt: 2 });
        assert.equal(isReady(answer).file, file);
        assert.equal(await setup.readIn(request.sandbox, file), "of the agent");
        return answer;
      },
      "another sandbox: the last good point of the activity": async (setup) => {
        const { change, commit, request } = await prepared(setup);
        await setup.keepPoint({ "a.ts": "of the agent" });
        const point = await setup.keepPoint({ "a.ts": "of the agent, later" });
        const next = { ...setup.activity, attempt: 2 };
        await change.effectiveDeclaration({ ...next, request: 2 });
        const sandbox = await setup.sandbox();
        const { answer, checkout, file } = isReady(
          await change.prepare({ ...request, ...next, sandbox }),
        );
        assert.equal(checkout.commit, point);
        assert.equal(answer.change?.startCommit, commit);
        assert.equal(await setup.readIn(sandbox, file), "of the agent, later");
        // The agent has to know that it does not start from nothing.
        assert.isNotEmpty(answer.recovery);
        return answer;
      },
    },
    blocked: {
      "the unit is over": async (setup) => {
        const { change } = await declared(setup);
        const sandbox = await setup.sandbox();
        await setup.endUnit();
        return saysWhy(await change.prepare({ ...setup.activity, sandbox, mayModify: true }));
      },
    },
    inconclusive: {
      "it cannot read what it needs, until it can": async (setup) => {
        const { change } = await declared(setup);
        const request = { ...setup.activity, sandbox: await setup.sandbox(), mayModify: true };
        await setup.cannotRead();
        const answer = await change.prepare(request);
        await setup.readsAgain();
        isReady(await change.prepare(request));
        return answer;
      },
    },
    "sandbox-unusable": {
      "the sandbox refuses everything, and another one serves": async (setup) => {
        const { change } = await declared(setup);
        const sandbox = await setup.sandbox();
        await setup.refuse(sandbox);
        const request = { ...setup.activity, sandbox, mayModify: true };
        const answer = saysWhy(await change.prepare(request));
        const next = { ...request, attempt: 2, sandbox: await setup.sandbox() };
        await change.effectiveDeclaration({ ...setup.activity, attempt: 2, request: 2 });
        isReady(await change.prepare(next));
        return answer;
      },
    },
  },
  copyCode: {
    copied: {
      "the files of that commit, with the links as links, on each empty folder": async (setup) => {
        const code = await setup.commit({
          "AGENTS.md": { link: "docs/rules.md" },
          "docs/rules.md": "Rules",
          "docs/missing.md": { link: "/no/such/file" },
          "run.sh": { executable: "ls" },
        });
        await setup.commit({ "docs/rules.md": "Newer rules" });
        const change = await setup.open();
        const [one, other] = [await setup.folder(), await setup.folder()];
        await change.copyCode({ ...code, into: one });
        const answer = await change.copyCode({ ...code, into: other });
        for (const into of [one, other]) {
          assert.sameMembers(await readdir(into), ["AGENTS.md", "docs", "run.sh"]);
          assert.sameMembers(await readdir(join(into, "docs")), ["rules.md", "missing.md"]);
          assert.equal(await readlink(join(into, "AGENTS.md")), "docs/rules.md");
          assert.equal(await readlink(join(into, "docs/missing.md")), "/no/such/file");
          assert.equal(await readFile(join(into, "docs/rules.md"), "utf8"), "Rules");
          await access(join(into, "run.sh"), constants.X_OK);
        }
        return answer;
      },
    },
    inconclusive: {
      "it cannot read what it needs": async (setup) => {
        const code = await setup.commit({ "a.ts": "one" });
        await setup.cannotRead();
        return await (await setup.open()).copyCode({ ...code, into: await setup.folder() });
      },
    },
  },
  inspect: {
    acceptable: {
      "a commit is the new version; the same delivery says so again, also without the sandbox":
        async (setup) => {
          const { inspect, commitIn, request, file } = await prepared(setup);
          const commit = await commitIn({ "a.ts": "of the agent" });
          const answer = await inspect(1);
          assert.deepEqual(answer, {
            kind: "acceptable",
            version: commit,
            change: { produced: true, exists: true, hasPullRequest: false },
          });
          await setup.writeIn(request.sandbox, file, "later");
          assert.deepEqual(await inspect(1), answer);
          await setup.vanish(request.sandbox);
          const again = await (await setup.open()).inspect({ ...request, delivery: 1 });
          assert.deepEqual(again, answer);
          return again;
        },
      "the next activity starts from that version, and keeps it when it changes nothing": async (
        setup,
      ) => {
        const { change, inspect, commitIn } = await prepared(setup);
        const commit = await commitIn({ "a.ts": "of the agent" });
        await inspect(1);
        const next = await preparedNext(setup, change);
        assert.equal(next.checkout.commit, commit);
        assert.equal(next.answer.change?.currentCommit, commit);
        assert.equal(await setup.readIn(next.request.sandbox, next.file), "of the agent");
        const answer = await change.inspect({ ...next.request, delivery: 1 });
        assert.deepInclude(answer, { version: commit });
        return answer;
      },
      "nothing changed, in an activity that may only read: there is no version": async (setup) => {
        const { inspect } = await prepared(setup, false);
        const answer = await inspect(1);
        assert.deepEqual(answer, {
          kind: "acceptable",
          version: null,
          change: { produced: false, exists: false, hasPullRequest: false },
        });
        return answer;
      },
      "another delivery, after what was wrong was corrected": async (setup) => {
        const { inspect, commitIn, request, file } = await prepared(setup);
        await setup.writeIn(request.sandbox, file, "of the agent");
        const first = saysWhatToCorrect(await inspect(1));
        const commit = await commitIn({ "a.ts": "of the agent" });
        assert.deepEqual(await inspect(1), first);
        const answer = await inspect(2);
        assert.deepInclude(answer, { version: commit });
        return answer;
      },
      "it was accepted, and the same code is delivered again: only the form of the result was wrong":
        async (setup) => {
          const { inspect, commitIn } = await prepared(setup);
          await commitIn({ "a.ts": "of the agent" });
          const first = await inspect(1);
          const answer = await inspect(2);
          assert.deepEqual(answer, first);
          return answer;
        },
      "the next activity only reads, in the same sandbox, and changes nothing": async (setup) => {
        const { change, inspect, commitIn, request } = await prepared(setup);
        const commit = await commitIn({ "a.ts": "of the agent" });
        await inspect(1);
        const next = { ...request, position: "1", mayModify: false };
        isReady(await change.prepare(next));
        const answer = await change.inspect({ ...next, delivery: 1 });
        assert.deepEqual(answer, {
          kind: "acceptable",
          version: commit,
          change: { produced: true, exists: true, hasPullRequest: false },
        });
        return answer;
      },
    },
    correctable: {
      "what the agent did is not in a commit, and the same delivery says so also after a restart":
        async (setup) => {
          const { inspect, commitIn, request, file } = await prepared(setup);
          await commitIn({ "a.ts": "of the agent" });
          await setup.writeIn(request.sandbox, file, "of the agent, later");
          const answer = saysWhatToCorrect(await inspect(1));
          await setup.vanish(request.sandbox);
          const again = await (await setup.open()).inspect({ ...request, delivery: 1 });
          assert.deepEqual(again, answer);
          return again;
        },
    },
    "not-preserved": {
      "the sandbox does not answer, and the same delivery is judged when it does": async (
        setup,
      ) => {
        const { inspect, commitIn, request } = await prepared(setup);
        const commit = await commitIn({ "a.ts": "of the agent" });
        await setup.silence(request.sandbox);
        const answer = await inspect(1);
        assert(answer.kind === "not-preserved", answer.kind);
        assert.isNotEmpty(answer.risk.episode);
        saysWhy({ kind: answer.kind, fact: answer.risk.cause });
        await setup.answersAgain(request.sandbox);
        assert.deepInclude(await inspect(1), { kind: "acceptable", version: commit });
        return answer;
      },
    },
    "integrity-lost": {
      "an activity that may only read changed the code: the next sandbox does not get it": async (
        setup,
      ) => {
        const { commit, inspect, commitIn, request } = await prepared(setup, false);
        await commitIn({ "a.ts": "of the agent" });
        const answer = saysWhy(await inspect(1));
        assert.deepEqual(await inspect(1), answer);
        await setup.vanish(request.sandbox);
        const change = await setup.open();
        const again = await change.inspect({ ...request, delivery: 1 });
        assert.deepEqual(again, answer);
        const next = await preparedAgain(setup, change, false);
        assert.equal(next.checkout.commit, commit);
        assert.isNotEmpty(next.answer.recovery);
        return again;
      },
      "the same, without a commit": async (setup) => {
        const { inspect, request, file } = await prepared(setup, false);
        await setup.writeIn(request.sandbox, file, "of the agent");
        return saysWhy(await inspect(1));
      },
      "the history does not start from the code that the agent got: the next sandbox gets the last good point":
        async (setup) => {
          const { change, inspect, commitAloneIn, request } = await prepared(setup);
          const point = await setup.keepPoint({ "a.ts": "a good point" });
          await commitAloneIn({ "a.ts": "of the agent" });
          const answer = saysWhy(await inspect(1));
          await setup.vanish(request.sandbox);
          const next = await preparedAgain(setup, change, true);
          assert.equal(next.checkout.commit, point);
          assert.equal(await setup.readIn(next.sandbox, next.file), "a good point");
          return answer;
        },
      "after an accepted delivery, the history is another one: the next attempt gets the accepted version":
        async (setup) => {
          const { change, inspect, commitIn, commitAloneIn, request } = await prepared(setup);
          const commit = await commitIn({ "a.ts": "of the agent" });
          await inspect(1);
          await commitAloneIn({ "a.ts": "of the agent, alone" });
          const answer = saysWhy(await inspect(2));
          await setup.vanish(request.sandbox);
          const next = await preparedAgain(setup, change, true);
          assert.equal(next.checkout.commit, commit);
          // The agent has to know why what it did is not there.
          assert.isNotEmpty(next.answer.recovery);
          return answer;
        },
    },
    "not-inspectable": {
      "the sandbox is gone before anyone judged it": async (setup) => {
        const { inspect, commitIn, request } = await prepared(setup);
        await commitIn({ "a.ts": "of the agent" });
        await setup.vanish(request.sandbox);
        return await inspect(1);
      },
      "its work was saved, and the sandbox let go of, also while it still answers: only what was judged before has an answer":
        async (setup) => {
          const { inspect, preserve, request, file } = await prepared(setup);
          await setup.writeIn(request.sandbox, file, "of the agent");
          const judged = saysWhatToCorrect(await inspect(1));
          assert.equal((await preserve()).kind, "preserved");
          assert.deepEqual(await inspect(1), judged);
          return await inspect(2);
        },
    },
  },
  preserve: {
    preserved: {
      "nothing else runs there: also what is in no commit, and the next sandbox gets it all":
        async (setup) => {
          const { commitIn, preserve, asked, request, file } = await prepared(setup);
          const commit = await commitIn({ "a.ts": "of the agent", "b.ts": "whole" });
          await setup.writeIn(request.sandbox, file, "of the agent, later");
          const answer = await preserve();
          await setup.vanish(request.sandbox);
          const change = await setup.open();
          assert.deepEqual(await change.preserve(asked), answer);
          const next = await preparedAgain(setup, change, true);
          // The Factory made this one.
          assert.notEqual(next.checkout.commit, commit);
          assert.equal(await setup.readIn(next.sandbox, next.file), "of the agent, later");
          assert.equal(await setup.readIn(next.sandbox, `${next.checkout.path}/b.ts`), "whole");
          assert.isNotEmpty(next.answer.recovery);
          return answer;
        },
      "the sandbox goes on: only the commits, and nothing there is touched": async (setup) => {
        const { change, commitIn, inspect, preserve, request, file } = await prepared(setup);
        const commit = await commitIn({ "a.ts": "of the agent" });
        await setup.writeIn(request.sandbox, file, "of the agent, later");
        const answer = await preserve({ final: false });
        assert.equal(await setup.readIn(request.sandbox, file), "of the agent, later");
        saysWhatToCorrect(await inspect(1));
        await setup.vanish(request.sandbox);
        const next = await preparedAgain(setup, change, true);
        assert.equal(next.checkout.commit, commit);
        return answer;
      },
      "each number asks about what is there by then, also after the sandbox went on": async (
        setup,
      ) => {
        const { change, preserve, request, file } = await prepared(setup);
        await preserve({ final: false });
        await setup.writeIn(request.sandbox, file, "of the agent, later");
        const answer = await preserve({ cessation: 2 });
        const next = await preparedAgain(setup, change, true);
        assert.equal(await setup.readIn(next.sandbox, next.file), "of the agent, later");
        return answer;
      },
      "another attempt took the sandbox, and never got the code there: what the one before left is saved":
        async (setup) => {
          const { change, preserve, request, file } = await prepared(setup);
          await setup.writeIn(request.sandbox, file, "of the agent");
          const answer = await preserve({ attempt: 2 });
          const next = await preparedAgain(setup, change, true);
          assert.equal(await setup.readIn(next.sandbox, next.file), "of the agent");
          return answer;
        },
      "the next activity took the sandbox, and never got the code there: the version stays": async (
        setup,
      ) => {
        const { change, inspect, commitIn, preserve } = await prepared(setup);
        const commit = await commitIn({ "a.ts": "of the agent" });
        await inspect(1);
        const own = { position: "1", mayModify: false, nothingRan: true };
        const answer = await preserve(own);
        const next = await preparedNext(setup, change);
        assert.equal(next.checkout.commit, commit);
        return answer;
      },
      "the same number, of another activity, is another question": async (setup) => {
        const { change, inspect, commitIn, preserve, request, file } = await prepared(setup);
        await commitIn({ "a.ts": "of the first" });
        await preserve({ final: false });
        await inspect(1);
        await change.prepare({ ...request, position: "1" });
        await setup.writeIn(request.sandbox, file, "of the second");
        const answer = await preserve({ position: "1" });
        const next = await preparedNext(setup, change);
        assert.equal(await setup.readIn(next.request.sandbox, next.file), "of the second");
        return answer;
      },
      "the code was refused: it is kept, and the next sandbox gets the last good point": async (
        setup,
      ) => {
        const { change, inspect, commitAloneIn, preserve } = await prepared(setup);
        const point = await setup.keepPoint({ "a.ts": "a good point" });
        await commitAloneIn({ "a.ts": "of the agent" });
        assert.equal((await inspect(1)).kind, "integrity-lost");
        const answer = await preserve();
        const next = await preparedAgain(setup, change, true);
        assert.equal(next.checkout.commit, point);
        return answer;
      },
      "an activity that may only read changed the code, and nobody judged it: the next sandbox does not get it":
        async (setup) => {
          const { change, commit, commitIn, preserve } = await prepared(setup, false);
          await commitIn({ "a.ts": "of the agent" });
          const answer = await preserve();
          const next = await preparedAgain(setup, change, false);
          assert.equal(next.checkout.commit, commit);
          return answer;
        },
      "nobody worked there after the accepted delivery: what was left running does not change the version":
        async (setup) => {
          const { change, checkout, inspect, commitIn, preserve } = await prepared(setup);
          const commit = await commitIn({ "a.ts": "of the agent" });
          await inspect(1);
          const later = await commitIn({ "a.ts": "of something that still ran" });
          const answer = await preserve({ nothingRan: true });
          // It is kept all the same.
          const { unit } = setup.activity;
          const kept = { unit, repository: checkout.repository, commit: later };
          const into = await setup.folder();
          assert.equal((await change.copyCode({ ...kept, into })).kind, "copied");
          const next = await preparedNext(setup, change);
          assert.equal(next.checkout.commit, commit);
          return answer;
        },
      "nobody worked there after the accepted delivery, and the sandbox refuses everything": async (
        setup,
      ) => {
        const { inspect, commitIn, preserve, request } = await prepared(setup);
        await commitIn({ "a.ts": "of the agent" });
        await inspect(1);
        await setup.refuse(request.sandbox);
        return await preserve({ nothingRan: true });
      },
      "the same, and the sandbox is gone": async (setup) => {
        const { inspect, commitIn, preserve, request } = await prepared(setup);
        await commitIn({ "a.ts": "of the agent" });
        await inspect(1);
        await setup.vanish(request.sandbox);
        return await preserve({ nothingRan: true });
      },
    },
    "nothing-to-preserve": {
      "the agent changed nothing: the next sandbox gets the same code": async (setup) => {
        const { commit, preserve, asked } = await prepared(setup);
        const answer = await preserve();
        const change = await setup.open();
        assert.deepEqual(await change.preserve(asked), answer);
        const next = await preparedAgain(setup, change, true);
        assert.equal(next.checkout.commit, commit);
        return answer;
      },
      "nobody asked for the code there": async (setup) => {
        const { change } = await declared(setup);
        const request = { ...setup.activity, sandbox: await setup.sandbox(), mayModify: true };
        return await change.preserve({ ...request, cessation: 1, final: true, nothingRan: true });
      },
      "no agent ever worked there, and the sandbox refuses everything": async (setup) => {
        const { preserve, request } = await prepared(setup);
        await setup.refuse(request.sandbox);
        return await preserve({ nothingRan: true });
      },
    },
    "loss-recorded": {
      "the sandbox is gone, with what the agent did: the next one gets the last safe point": async (
        setup,
      ) => {
        const { commitIn, preserve, asked, request } = await prepared(setup);
        const point = await commitIn({ "a.ts": "of the agent" });
        await preserve({ final: false });
        await commitIn({ "a.ts": "of the agent, later" });
        await setup.vanish(request.sandbox);
        const answer = await preserve({ cessation: 2 });
        const change = await setup.open();
        assert.deepEqual(await change.preserve({ ...asked, cessation: 2 }), answer);
        const next = await preparedAgain(setup, change, true);
        assert.equal(next.checkout.commit, point);
        return answer;
      },
    },
    "not-preserved": {
      "the sandbox does not answer: what may be lost, and the same question is asked again when it does":
        async (setup) => {
          const { change, commitIn, inspect, preserve, request, file } = await prepared(setup);
          await commitIn({ "a.ts": "of the agent" });
          await setup.writeIn(request.sandbox, file, "of the agent, later");
          await setup.silence(request.sandbox);
          const answer = isAtRisk(await preserve());
          // Nobody let go of it.
          assert.equal((await inspect(1)).kind, "not-preserved");
          assert.deepEqual((await preserve({ cessation: 2 })).kind, answer.kind);
          await setup.answersAgain(request.sandbox);
          assert.equal((await preserve({ cessation: 2 })).kind, "preserved");
          const next = await preparedAgain(setup, change, true);
          assert.equal(await setup.readIn(next.sandbox, next.file), "of the agent, later");
          return answer;
        },
      "the sandbox refuses everything, and an agent worked there": async (setup) => {
        const { commitIn, preserve, request } = await prepared(setup);
        await commitIn({ "a.ts": "of the agent" });
        // What is safe since before says nothing of what came later.
        await preserve({ final: false });
        await commitIn({ "a.ts": "of the agent, later" });
        await setup.refuse(request.sandbox);
        return isAtRisk(await preserve({ cessation: 2 }));
      },
      "the sandbox that goes on does not answer": async (setup) => {
        const { commitIn, preserve, request } = await prepared(setup);
        await commitIn({ "a.ts": "of the agent" });
        await setup.silence(request.sandbox);
        return isAtRisk(await preserve({ final: false }));
      },
    },
  },
});

/** With an episode, that the team can see and give up. */
function isAtRisk(answer: Preserved): Preserved {
  assert(answer.kind === "not-preserved", answer.kind);
  assert.isNotEmpty(answer.risk.episode);
  saysWhy({ kind: answer.kind, fact: answer.risk.cause });
  return answer;
}

/** null: a link, which has none. */
function textOf(file: CommitFiles[string]): string | null {
  if (typeof file === "string") return file;
  return "executable" in file ? file.executable : null;
}

/** Where the code is in a sandbox. */
const checkoutPath = "/workspace/checkout";
const blocked = (code: string, text: string) =>
  ({ kind: "blocked", fact: { code, text } }) as const;
const unitEnded = blocked("unit-ended", "o Trabalho terminou");

export type ChangeAroundActivityControls = {
  /** The code of each commit. */
  readonly commits: Map<string, CommitFiles>;
  /** What each commit of the target declares. */
  readonly declarations: Map<string, CommitFiles | null>;
  /** The commit where the target branch is. */
  target: string | null;
  /** false: every answer that is not kept is inconclusive. */
  readable: boolean;
  /** The units that are over. */
  readonly over: Set<string>;
  /** The last good point of the activity of each unit that is not over. */
  readonly points: Map<string, string>;
  /** The current version of each unit. */
  readonly versions: Map<string, string>;
  /** The files of each sandbox with code, by their path inside. null: a link. */
  readonly sandboxes: Map<string, Map<string, string | null>>;
  /** The sandboxes that refuse everything, the ones that do not answer, and the ones that ended. */
  readonly refusing: Set<string>;
  readonly silent: Set<string>;
  readonly gone: Set<string>;
  /** Whether something that an agent did is only in that sandbox. */
  isAtRisk(sandbox: string): boolean;
  /** What an agent commits there, with only these files. `isAlone`: nothing of what it got comes before. Answers which commit. */
  commitIn(sandbox: string, files: CommitFiles, isAlone?: boolean): string;
};

export function changeAroundActivityStandIn(): ChangeAroundActivity & ChangeAroundActivityControls {
  type Kept<Kind, Answer> = Extract<Answer, { readonly kind: Kind }>;
  const identified = new Map<string, Kept<"identified", Declared>>();
  /** The commit of the last identified Declaration of each attempt, and the one where each unit started. */
  const candidates = new Map<string, string>();
  const starts = new Map<string, string>();
  const ready = new Map<string, Kept<"ready", Prepared>>();
  /** By activity and sandbox. */
  const delivered = new Map<string, Kept<"ready", Prepared>>();
  /** The last commit in each sandbox where an agent made one. */
  const heads = new Map<string, { readonly commit: string; readonly isAlone: boolean }>();
  const judged = new Map<string, Judged>();
  const preserved = new Map<string, Preserved>();
  /** The sandboxes that a final `preserve` let go of. */
  const left = new Set<string>();
  /** The commits that the Factory made of what was in none. */
  const emergencies = new Set<string>();
  /** What was in each sandbox the last time that all of it was safe. */
  const safe = new Map<string, string>();
  /** By activity: the commits that are not good. */
  const refused = new Map<string, string[]>();
  const attemptOf = ({ unit, run, position, attempt }: ActivityRef) =>
    JSON.stringify([unit, run, position, attempt]);
  const placeOf = ({ unit, run, position }: ActivityRef, sandbox = "") =>
    JSON.stringify([unit, run, position, sandbox]);

  const filesIn = (commit: string) =>
    new Map(
      Object.entries(standIn.commits.get(commit)!).map(([path, content]) => [
        `${checkoutPath}/${path}`,
        textOf(content),
      ]),
    );

  const contentOf = (sandbox: string) =>
    JSON.stringify([heads.get(sandbox), ...(standIn.sandboxes.get(sandbox) ?? [])]);
  const noteSafe = (sandbox: string) => void safe.set(sandbox, contentOf(sandbox));

  function deliver(
    activity: ActivityRef,
    sandbox: string,
    startCommit: string,
  ): Kept<"ready", Prepared> {
    const { unit } = activity;
    const point = standIn.points.get(unit);
    const currentCommit = standIn.versions.get(unit) ?? null;
    const commit = point ?? currentCommit ?? startCommit;
    if (!standIn.sandboxes.has(sandbox)) {
      standIn.sandboxes.set(sandbox, filesIn(commit));
      noteSafe(sandbox);
    }
    const restored = `Your earlier work on this task is back, at commit ${commit}.`;
    const bad = refused.get(placeOf(activity)) ?? [];
    const without = `These commits were refused, and they are not here: ${bad.join(", ")}. The code is at commit ${commit}.`;
    return {
      kind: "ready",
      checkouts: [{ repository: "acme/shop", path: checkoutPath, commit }],
      change: { startCommit, base: "main", currentCommit, hasPullRequest: false },
      recovery: [
        ...(point === undefined ? [] : [{ code: "restored", text: restored }]),
        ...(bad.length === 0 ? [] : [{ code: "commits-refused", text: without }]),
      ],
    };
  }

  /** What the agent committed there, if it did, is not good. */
  function refuse(activity: ActivityRef, sandbox: string, given: string): void {
    const commit = heads.get(sandbox)?.commit ?? given;
    const place = placeOf(activity);
    const known = refused.get(place) ?? [];
    if (commit !== given && !known.includes(commit)) refused.set(place, [...known, commit]);
  }

  /** What is in a sandbox that answers, for an agent that got the commit `given` there. `changed`: the files that are not as in the commit. */
  function look(sandbox: string, given: string) {
    const { commit, isAlone } = heads.get(sandbox) ?? { commit: given, isAlone: false };
    const [files, committed] = [standIn.sandboxes.get(sandbox)!, filesIn(commit)];
    const changed = [...new Set([...files.keys(), ...committed.keys()])]
      .filter((path) => files.get(path) !== committed.get(path))
      .map((path) => path.slice(checkoutPath.length + 1));
    return { commit, isAlone, changed };
  }

  function judge(unit: string, sandbox: string, given: string, mayModify: boolean): Judged {
    const { commit, isAlone, changed } = look(sandbox, given);
    const lost = (code: string, text: string) =>
      ({ kind: "integrity-lost", fact: { code, text } }) as const;
    if (!mayModify && (commit !== given || changed.length > 0))
      return lost("content-changed", "o código mudou numa atividade que só podia ler");
    if (isAlone)
      return lost("unrelated-history", "o histórico não corresponde ao que foi entregue");
    if (changed.length > 0) {
      const text = `These files have changes that are not committed: ${changed.join(", ")}. Commit or undo them.`;
      return { kind: "correctable", reasons: [{ code: "uncommitted-changes", text }] };
    }
    if (emergencies.has(commit)) {
      const text = `The factory made the commit ${commit} to save work you had not committed. Redo its content in commits of your own.`;
      return { kind: "correctable", reasons: [{ code: "emergency-commit", text }] };
    }
    const version = commit === starts.get(unit) ? null : commit;
    standIn.points.delete(unit);
    if (version !== null) standIn.versions.set(unit, version);
    const exists = version !== null;
    // Nothing is in a pull request yet.
    return {
      kind: "acceptable",
      version,
      change: { produced: exists, exists, hasPullRequest: false },
    };
  }

  function riskOf(unit: string, sandbox: string) {
    const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
    const atRisk = [{ code: "unknown", text: "o que o Builder fez depois do último ponto" }];
    const safePoint = standIn.points.get(unit) ?? null;
    const risk = { episode: `episode of ${sandbox}`, cause, safePoint, atRisk, dataMissing: true };
    return { kind: "not-preserved", risk } as const;
  }

  function newCommit(files: CommitFiles): string {
    const commit = `c${standIn.commits.size + 1}`;
    standIn.commits.set(commit, files);
    return commit;
  }

  /** A commit of all that is in the sandbox, or the one before when it has it all. A file that did not change stays as it was, with its kind. */
  function commitAll(sandbox: string, before: string): string {
    if (look(sandbox, before).changed.length === 0) return before;
    const known = standIn.commits.get(before)!;
    const files = [...standIn.sandboxes.get(sandbox)!].map(([path, text]) => {
      const name = path.slice(checkoutPath.length + 1);
      const file = known[name];
      return [name, file !== undefined && textOf(file) === text ? file : text!] as const;
    });
    const commit = newCommit(Object.fromEntries(files));
    emergencies.add(commit);
    return commit;
  }

  /** One that never got the code there found it as the activity before left it. */
  const givenTo = (activity: ActivityRef, sandbox: string): string =>
    delivered.get(placeOf(activity, sandbox))?.checkouts[0]!.commit ??
    standIn.versions.get(activity.unit) ??
    starts.get(activity.unit)!;

  /** Brings what is in a sandbox that answers. What is not good, or nobody worked for, goes aside. Answers whether there was something. */
  function bring({ sandbox, mayModify, final, nothingRan, ...activity }: PreserveRequest): boolean {
    const given = givenTo(activity, sandbox);
    const { commit, isAlone, changed } = look(sandbox, given);
    const isWhole = changed.length === 0;
    if (final || isWhole) noteSafe(sandbox);
    if (commit === given && isWhole) return false;
    const point = final ? commitAll(sandbox, commit) : commit;
    if (isAlone || !mayModify) refuse(activity, sandbox, given);
    else if (!nothingRan && point !== given) standIn.points.set(activity.unit, point);
    return true;
  }

  /** `empty`: nobody put code there. `mute`: it does not answer, or refuses everything. */
  function stateOf(sandbox: string): "empty" | "gone" | "mute" | "answers" {
    if (!standIn.sandboxes.has(sandbox)) return "empty";
    if (standIn.gone.has(sandbox)) return "gone";
    return standIn.silent.has(sandbox) || standIn.refusing.has(sandbox) ? "mute" : "answers";
  }
  /** null: nobody can tell now. */
  function save(request: PreserveRequest): Exclude<Preserved["kind"], "not-preserved"> | null {
    const { unit, sandbox, nothingRan } = request;
    const state = stateOf(sandbox);
    // Where nobody worked, what is recorded is enough.
    if (state === "gone" && !nothingRan) return "loss-recorded";
    if (state === "mute" && !nothingRan) return null;
    const hasBrought = state === "answers" && bring(request);
    const hasCode = standIn.points.has(unit) || standIn.versions.has(unit);
    return hasBrought || hasCode ? "preserved" : "nothing-to-preserve";
  }

  const standIn: ChangeAroundActivity & ChangeAroundActivityControls = {
    commits: new Map(),
    declarations: new Map(),
    target: null,
    readable: true,
    over: new Set(),
    points: new Map(),
    versions: new Map(),
    sandboxes: new Map(),
    refusing: new Set(),
    silent: new Set(),
    gone: new Set(),
    isAtRisk: (sandbox) => safe.has(sandbox) && safe.get(sandbox) !== contentOf(sandbox),
    commitIn(sandbox, files, isAlone = false) {
      const commit = newCommit(files);
      heads.set(sandbox, { commit, isAlone });
      standIn.sandboxes.set(sandbox, filesIn(commit));
      return commit;
    },
    async effectiveDeclaration({ request, ...activity }) {
      const attempt = attemptOf(activity);
      const known = identified.get(`${attempt}/${request}`);
      if (known) return known;
      if (standIn.over.has(activity.unit)) return unitEnded;
      if (!standIn.readable) return { kind: "inconclusive" };
      const commit = starts.get(activity.unit) ?? standIn.target;
      assert(commit !== null, "the test did not say where the target is");
      const files = standIn.declarations.get(commit);
      if (!files)
        return blocked("declaration-missing", "a Declaração de ambiente não existe em `.factory/`");
      const read = Object.entries(files).map(([path, file]) => {
        return { path, text: textOf(file), executable: typeof file === "object" };
      });
      const link = read.find(({ text }) => text === null);
      if (link)
        return blocked(
          "declaration-invalid",
          `a Declaração de ambiente é inválida: \`${link.path}\` não é um arquivo comum`,
        );
      const answer = {
        kind: "identified",
        files: read.map(({ path, text, executable }) => ({
          path,
          content: new TextEncoder().encode(text!),
          executable,
        })),
      } as const;
      identified.set(`${attempt}/${request}`, answer);
      candidates.set(attempt, commit);
      return answer;
    },
    async prepare({ sandbox, ...activity }) {
      const attempt = attemptOf(activity);
      const known = ready.get(`${attempt}/${sandbox}`);
      if (known) return known;
      assert(!left.has(sandbox), `nothing else runs in ${sandbox}`);
      const { unit } = activity;
      if (standIn.over.has(unit)) return unitEnded;
      if (!standIn.readable) return { kind: "inconclusive" };
      const start = starts.get(unit) ?? candidates.get(attempt);
      assert(start !== undefined, "no Declaration was identified for this attempt");
      starts.set(unit, start);
      if (standIn.refusing.has(sandbox)) {
        const text = "o ambiente recusou os arquivos do código";
        return { kind: "sandbox-unusable", fact: { code: "work-refused", text } };
      }
      const place = placeOf(activity, sandbox);
      const answer = delivered.get(place) ?? deliver(activity, sandbox, start);
      delivered.set(place, answer);
      ready.set(`${attempt}/${sandbox}`, answer);
      return answer;
    },
    async copyCode(request) {
      if (!standIn.readable) return { kind: "inconclusive" };
      const files = standIn.commits.get(request.commit);
      assert(files !== undefined, `the unit has no commit ${request.commit}`);
      for (const [path, content] of Object.entries(files)) {
        const file = join(request.into, path);
        await mkdir(dirname(file), { recursive: true });
        if (typeof content === "string") await writeFile(file, content);
        else if ("link" in content) await symlink(content.link, file);
        else await writeFile(file, content.executable, { mode: 0o755 });
      }
      return { kind: "copied" };
    },
    async inspect({ sandbox, mayModify, delivery, ...activity }) {
      const identity = `${attemptOf(activity)}/${delivery}`;
      const known = judged.get(identity);
      if (known) return known;
      if (standIn.gone.has(sandbox) || left.has(sandbox)) return { kind: "not-inspectable" };
      if (stateOf(sandbox) === "mute") return riskOf(activity.unit, sandbox);
      const code = delivered.get(placeOf(activity, sandbox));
      assert(code !== undefined, `the activity got no code in ${sandbox}`);
      const given = code.checkouts[0]!.commit;
      const answer = judge(activity.unit, sandbox, given, mayModify);
      judged.set(identity, answer);
      if (answer.kind === "integrity-lost") refuse(activity, sandbox, given);
      if (answer.kind === "acceptable") noteSafe(sandbox);
      return answer;
    },
    async preserve(request) {
      const identity = `${attemptOf(request)}/${request.cessation}`;
      const known = preserved.get(identity);
      if (known) return known;
      const kind = save(request);
      if (kind === null) return riskOf(request.unit, request.sandbox);
      preserved.set(identity, { kind });
      if (request.final) left.add(request.sandbox);
      return { kind };
    },
  };
  return standIn;
}
