import { setImmediate } from "node:timers/promises";
import { assert, describe, expect, test } from "vitest";
import { notRead } from "../../src/domain/diagnostic.ts";
import { changed, example, withFile } from "../domain/example.ts";
import { endless } from "../doubles/writes.ts";
import {
  c1,
  c2,
  commandOf,
  d1,
  d2,
  damage,
  doubt,
  type Installation,
  judgeLiveUses,
  newInstallation,
  refusal,
} from "./installation.ts";

const prompt = "prompts/build.md";
const skill = "skills/tdd/SKILL.md";
const serves = { kind: "compatible", findings: [] } as const;

/** `c1` is applied, and `c2` has another prompt. */
async function installation() {
  const place = newInstallation();
  place.commits[c2] = changed(prompt, "Implemente", "Faça");
  await place.create().application.apply({ command: commandOf(1), commit: c1 });
  return place;
}

test("the first Definition: what was checked is applied without going to the source again", async () => {
  const { asked, neighbors, create } = newInstallation();
  const { application } = create();
  const checked = await application.check({ commit: null });
  expect(checked).toMatchObject({ kind: "valid", commit: c1, base: null, changes: null });
  const { times } = asked;

  const answer = await application.apply({ command: commandOf(1), commit: c1 });
  expect(answer).toMatchObject({ kind: "applied", version: d1, base: null });
  expect(asked.times).toBe(times);
  for (const { requests } of Object.values(neighbors.candidateValidation)) {
    expect(requests).toHaveLength(2);
  }
});

test("an agent in use only leaves when its unit ends: until then, both files stay", async () => {
  const place = await installation();
  const { commits, neighbors, create } = place;
  judgeLiveUses(place, { W1: "builder" });
  neighbors.liveBindings.steering.bind("W1", d1);
  const { "agents/builder.yaml": builder, ...others } = example;
  const renamed = changed("processes/standard.yaml", "agent: builder", "agent: implementer", {
    ...others,
    "agents/implementer.yaml": builder!,
  });
  commits[c2] = renamed;
  const { application } = create();

  const refused = await application.apply({ command: commandOf(2), commit: c2 });
  assert(refused.kind === "refused");
  expect(refused.diagnostics).toMatchObject([{ code: "agent-in-use", affected: ["W1"] }]);

  const c4 = "4".repeat(40);
  commits[c4] = withFile("agents/builder.yaml", builder!, renamed);
  const both = await application.apply({ command: commandOf(3), commit: c4 });
  assert(both.kind === "applied");
  expect(both.diagnostics).toMatchObject([
    { severity: "warning", code: "unused-component", path: "agents/builder" },
  ]);
});

test("a unit that begins while a slow module answers does not stop the act", async () => {
  const place = await installation();
  const { neighbors, create } = place;
  judgeLiveUses(place, { W2: "builder" });
  neighbors.candidateValidation.engineering.answerTo = async () => {
    // Everything that does not wait for this answer runs first.
    await setImmediate();
    neighbors.liveBindings.steering.bind("W2", d1);
    return serves;
  };
  const answer = await create().application.apply({ command: commandOf(2), commit: c2 });
  expect(answer).toMatchObject({ kind: "applied", version: d2 });
});

test("a commit that the source does not have changes nothing, and is noted", async () => {
  const { state, kept, create } = await installation();
  state.problem = notRead("O `git` não leu a fonte: not our ref.", "Confira o commit.").problem;

  const answer = await create().application.apply({ command: commandOf(2), commit: c2 });
  expect(answer).toEqual({ kind: "inconclusive", diagnostics: [state.problem] });
  expect(kept.source).toMatchObject({ commit: null, problem: state.problem.message });
  expect(kept.applications).toHaveLength(1);
});

test("a module that takes all of its time leaves 10 seconds, and nothing is fetched again", async () => {
  const { asked, clock, kept, neighbors, create } = await installation();
  const { engineering } = neighbors.candidateValidation;
  const targets = doubt("Os alvos `shop` e `api` não responderam.");
  const { promise: asking, resolve } = Promise.withResolvers<void>();
  engineering.answerTo = async ({ deadlineAt }) => {
    resolve();
    const left = clock.now().until(Temporal.Instant.from(deadlineAt));
    await clock.sleep(left.total("milliseconds"));
    return targets;
  };
  const { application } = create();

  let isOver = false;
  const applying = application.apply({ command: commandOf(2), commit: c2 }).then((answer) => {
    isOver = true;
    return answer;
  });
  await asking;
  await clock.advance(109_999);
  expect(isOver).toBe(false);
  await clock.advance(1);
  expect(await applying).toMatchObject({
    kind: "inconclusive",
    diagnostics: [{ message: targets.findings[0]!.message }],
  });
  expect(kept.applications).toHaveLength(1);

  const { times } = asked;
  engineering.answerTo = () => serves;
  const again = await application.apply({ command: commandOf(2), commit: c2 });
  expect(again.kind).toBe("applied");
  expect(asked.times).toBe(times);
});

test("another version is applied over one that nobody can repair", async () => {
  const place = await installation();
  damage(place, c1, skill);
  delete (place.commits as Record<string, unknown>)[c1];
  const { application, keptVersions } = place.create();
  expect(await keptVersions.load(d1)).toBe(undefined);

  const answer = await application.apply({ command: commandOf(2), commit: c2 });
  expect(answer).toMatchObject({ kind: "applied", base: d1, changes: null });
  expect(await keptVersions.load(d2)).toBeDefined();
  // The damaged file was also of the new one.
  expect(await keptVersions.load(d1)).toBeDefined();
});

test("the applied one stays as it is when it cannot be repaired", async () => {
  const place = await installation();
  damage(place, c1, skill);
  place.state.problem = notRead("O `git` não terminou em 60 segundos.", "Tente de novo.").problem;

  const { application } = place.create();
  const answer = await application.apply({ command: commandOf(2), commit: c1 });
  expect(answer).toEqual({ kind: "inconclusive", diagnostics: [place.state.problem] });
  expect(place.kept.receipts.size).toBe(1);
});

test("the same commit in another repository is another version", async () => {
  const { neighbors, kept, create } = await installation();
  neighbors.trustSource.values = { ...neighbors.trustSource.values!, source: "acme/def2" };

  const answer = await create().application.apply({ command: commandOf(2), commit: c1 });
  const version = `acme/def2@${c1}`;
  expect(answer).toMatchObject({ kind: "applied", version, base: d1, changes: [] });
  expect(kept.applications).toMatchObject([
    { number: 1, version: d1, previous: null },
    { number: 2, version, previous: d1 },
  ]);
});

test.each<{ what: string; end: (place: Installation) => ReturnType<typeof doubt> | typeof serves }>(
  [
    { what: "could not tell", end: () => doubt("O alvo `shop` não respondeu.") },
    {
      what: "finds a stop at the end",
      end({ neighbors }) {
        neighbors.operatingCondition.isStopping = true;
        return serves;
      },
    },
  ],
)("who $what answers what the same command already got", async ({ end }) => {
  const place = await installation();
  const { neighbors, create } = place;
  const { engineering } = neighbors.candidateValidation;
  const { application } = create();
  const apply = () => application.apply({ command: commandOf(2), commit: c2 });
  let first: unknown;
  engineering.answerTo = async () => {
    engineering.answerTo = () => serves;
    first = await apply();
    return end(place);
  };

  const answer = await apply();
  expect(answer).toMatchObject({ kind: "applied", version: d2 });
  expect(answer).toEqual(first);
});

test("a stop, before the act or during it, leaves the identity free", async () => {
  const { versions, neighbors, create } = await installation();
  const { operatingCondition, candidateValidation } = neighbors;
  const { application } = create();
  const apply = () => application.apply({ command: commandOf(2), commit: c2 });

  operatingCondition.isStopping = true;
  expect(await apply()).toEqual({ kind: "not-now" });
  expect(versions.has(d2)).toBe(false);

  operatingCondition.isStopping = false;
  candidateValidation.engineering.answerTo = () => {
    operatingCondition.isStopping = true;
    return serves;
  };
  expect(await apply()).toEqual({ kind: "not-now" });
  operatingCondition.isStopping = false;
  candidateValidation.engineering.answerTo = () => serves;
  expect(await apply()).toMatchObject({ kind: "applied" });
});

test.each([
  { what: "source", value: { source: "acme/def2" } },
  { what: "branch", value: { branch: "next" } },
  // The only value of this Release is another one.
  { what: "way of applying", value: { apply: "automatic" as "explicit" } },
])("another $what in the Configuration supersedes what was validated", async ({ value }) => {
  const { neighbors, create } = await installation();
  const { trustSource, candidateValidation } = neighbors;
  candidateValidation.engineering.answerTo = () => {
    trustSource.values = { ...trustSource.values!, ...value };
    return serves;
  };
  const answer = await create().application.apply({ command: commandOf(2), commit: c2 });
  expect(answer).toEqual({ kind: "superseded", cause: "configuration" });
});

test("a module that breaks leaves the identity free", async () => {
  const { kept, neighbors, create } = await installation();
  const { execution } = neighbors.candidateValidation;
  const { answerTo } = execution;
  execution.answerTo = () => {
    throw new Error("broken");
  };
  const { application } = create();
  const apply = () => application.apply({ command: commandOf(2), commit: c2 });

  await expect(apply()).rejects.toThrow("broken");
  expect(kept.receipts.size).toBe(1);
  execution.answerTo = answerTo;
  expect(await apply()).toMatchObject({ kind: "applied" });
});

describe.each<{
  what: string;
  commit: string;
  before: (place: Installation) => void;
  /** Observing the source, each file, the version and the answer. */
  count: number;
  /** What the same command answers after a fall. `isWhole`: the applied version can be read. */
  repeated: (fell: { isDone: boolean; isWhole: boolean }) => object;
  applications: number;
}>([
  {
    what: "applies",
    commit: c2,
    before: () => {},
    count: 4,
    repeated: () => ({ kind: "applied", version: d2, base: d1 }),
    applications: 2,
  },
  {
    what: "is refused",
    commit: c2,
    before: ({ neighbors }) =>
      void (neighbors.candidateValidation.steering.answerTo = () => refusal({ affected: ["W1"] })),
    count: 4,
    repeated: () => ({ kind: "refused", diagnostics: [{ affected: ["W1"] }] }),
    applications: 1,
  },
  {
    what: "restores",
    commit: c1,
    before(place) {
      damage(place, c1, prompt);
      damage(place, c1, skill);
    },
    count: 4,
    repeated: ({ isDone, isWhole }) => ({
      kind: isDone || !isWhole ? "restored" : "nothing-to-apply",
    }),
    applications: 1,
  },
])("a command that $what", ({ commit, before, count, repeated, applications }) => {
  test.each([...Array(count + 1).keys()])("a fall after %i writes, and once more", async (last) => {
    const place = await installation();
    const { writes, bytes, versions, kept, create } = place;
    const { definition } = (await create().keptVersions.load(d1))!;
    before(place);
    const apply = ({ application }: ReturnType<Installation["create"]>) =>
      application.apply({ command: commandOf(2), commit });
    Object.assign(writes, { done: 0, last });
    const answer = await apply(create()).catch(() => undefined);
    expect(writes.done).toBe(last);
    const isDone = last === count;
    expect(answer !== undefined).toBe(isDone);

    Object.assign(writes, endless());
    const after = create();
    await after.keptVersions.recover();
    expect(kept.applications).toHaveLength(isDone ? applications : 1);
    const digests = [...versions.values()].flatMap(({ files }) => files.map((file) => file.digest));
    expect([...bytes.keys()].filter((digest) => !digests.includes(digest))).toEqual([]);
    const copy = await after.keptVersions.load(d1);
    expect([definition, undefined]).toContainEqual(copy?.definition);
    const isBroken = versions.has(d2) && (await after.keptVersions.load(d2)) === undefined;
    expect(isBroken).toBe(false);

    const again = await apply(after);
    expect(again).toMatchObject(repeated({ isDone, isWhole: copy !== undefined }));
    expect(isDone ? answer : again).toEqual(again);
    expect(kept.applications).toHaveLength(applications);
    expect((await create().keptVersions.load(d1))?.definition).toEqual(definition);
  });
});
