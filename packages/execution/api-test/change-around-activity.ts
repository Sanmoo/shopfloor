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
/** By path. A link says where it points to. */
export type CommitFiles = Readonly<
  Record<string, string | { readonly link: string } | { readonly executable: string }>
>;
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
async function prepared(setup: ChangeAroundActivitySetup) {
  const { change, commit } = await declared(setup);
  const request = { ...setup.activity, sandbox: await setup.sandbox(), mayModify: true };
  return { change, commit, request, ...isReady(await change.prepare(request)) };
}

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
});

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
  /** The last good point of each unit. */
  readonly points: Map<string, string>;
  /** The files of each sandbox with code, by their path inside. null: a link. */
  readonly sandboxes: Map<string, Map<string, string | null>>;
  /** The sandboxes that refuse everything. */
  readonly refusing: Set<string>;
};

export function changeAroundActivityStandIn(): ChangeAroundActivity & ChangeAroundActivityControls {
  type Kept<Kind, Answer> = Extract<Answer, { readonly kind: Kind }>;
  const identified = new Map<string, Kept<"identified", Declared>>();
  /** The commit of the last identified Declaration of each attempt, and the one where each unit started. */
  const candidates = new Map<string, string>();
  const starts = new Map<string, string>();
  const ready = new Map<string, Kept<"ready", Prepared>>();
  const delivered = new Map<string, Kept<"ready", Prepared>>();
  const attemptOf = ({ unit, run, position, attempt }: ActivityRef) =>
    JSON.stringify([unit, run, position, attempt]);

  function deliver(unit: string, sandbox: string, startCommit: string): Kept<"ready", Prepared> {
    const point = standIn.points.get(unit);
    const commit = point ?? startCommit;
    const files = Object.entries(standIn.commits.get(commit)!);
    standIn.sandboxes.set(
      sandbox,
      new Map(files.map(([path, content]) => [`${checkoutPath}/${path}`, textOf(content)])),
    );
    const text = `Your earlier work on this task is back, at commit ${commit}.`;
    return {
      kind: "ready",
      checkouts: [{ repository: "acme/shop", path: checkoutPath, commit }],
      change: { startCommit, base: "main", currentCommit: null, hasPullRequest: false },
      recovery: point === undefined ? [] : [{ code: "restored", text }],
    };
  }

  const standIn: ChangeAroundActivity & ChangeAroundActivityControls = {
    commits: new Map(),
    declarations: new Map(),
    target: null,
    readable: true,
    over: new Set(),
    points: new Map(),
    sandboxes: new Map(),
    refusing: new Set(),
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
      const answer = delivered.get(sandbox) ?? deliver(unit, sandbox, start);
      delivered.set(sandbox, answer);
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
  };
  return standIn;
}
