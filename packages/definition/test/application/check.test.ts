import { assert, expect, test } from "vitest";
import { notRead } from "../../src/domain/diagnostic.ts";
import { changed, example, withFile } from "../domain/example.ts";
import { endless } from "../doubles/writes.ts";
import { c1, c2, d1, damage, doubt, newInstallation, refusal, source } from "./installation.ts";

const prompt = "prompts/build.md";
const { problem } = notRead("O `git` não leu a fonte.", "Tente de novo.");

test("a list that is refused is not read, and nobody is asked about it", async () => {
  const { commits, asked, versions, neighbors, create } = newInstallation();
  commits[c1] = withFile("agents/linked.yaml", { content: "builder.yaml", kind: "link" });

  const answer = await create().application.check({ commit: c1 });
  expect(answer).toMatchObject({
    kind: "refused",
    changes: null,
    diagnostics: [{ code: "unexpected-file", file: "agents/linked.yaml" }],
  });
  expect(asked.times).toBe(1);
  expect(versions.size).toBe(0);
  for (const { requests } of Object.values(neighbors.candidateValidation)) {
    expect(requests).toEqual([]);
  }
});

test("an error of form and one between files come together, and stop there", async () => {
  const { commits, versions, neighbors, create } = newInstallation();
  commits[c1] = changed(
    "factory.yaml",
    "implementation: standard",
    "implementation: standart",
    changed("agents/builder.yaml", "bash", "bosh"),
  );

  const answer = await create().application.check({ commit: c1 });
  assert(answer.kind === "refused");
  expect(answer.diagnostics.map(({ code, file, line }) => [code, file, line])).toEqual([
    ["unknown-field", "agents/builder.yaml", 4],
    ["unknown-reference", "factory.yaml", 8],
    ["unknown-reference", "factory.yaml", 8],
  ]);
  expect(versions.size).toBe(0);
  for (const { requests } of Object.values(neighbors.candidateValidation)) {
    expect(requests).toEqual([]);
  }
});

test("a commit of another version of the language says only that", async () => {
  const { commits, create } = newInstallation();
  commits[c1] = changed("factory.yaml", "version: 1", "version: 2");
  expect(await create().application.check({ commit: c1 })).toEqual({
    kind: "refused",
    commit: c1,
    version: d1,
    base: null,
    changes: null,
    diagnostics: [expect.objectContaining({ code: "unsupported-version" })],
    repaired: false,
  });
});

test("what a module finds comes with its place, among the warnings of the text", async () => {
  const { commits, neighbors, create } = newInstallation();
  commits[c1] = withFile("prompts/old.md", { content: "x" });
  const { steering, engineering, resources } = neighbors.candidateValidation;
  steering.answerTo = () => refusal({ path: null });
  engineering.answerTo = () => doubt("O alvo `shop` não respondeu.");
  resources.answerTo = () =>
    refusal({ code: "destination-not-allowed", path: "agents/builder.models[0]" });

  const answer = await create().application.check({ commit: c1 });
  assert(answer.kind === "refused");
  expect(
    answer.diagnostics.map(({ code, file, line, column }) => [code, file, line, column]),
  ).toEqual([
    ["destination-not-allowed", "agents/builder.yaml", 2, 10],
    ["unused-component", "prompts/old.md", null, null],
    ["agent-in-use", null, null, null],
    ["not-read", null, null, null],
  ]);
});

test("the modules receive the kept candidate, what it offers and 110 seconds", async () => {
  const { neighbors, create } = newInstallation();
  const { application, keptVersions } = create();
  await application.check({ commit: c1 });
  const { offer } = (await keptVersions.load(d1))!;
  for (const { requests } of Object.values(neighbors.candidateValidation)) {
    expect(requests).toEqual([{ candidate: d1, offer, deadlineAt: "2026-12-26T10:01:50.000Z" }]);
  }
});

test("every time that the source is asked is kept, and a failure keeps when it last worked", async () => {
  const { state, kept, clock, commits, neighbors, create } = newInstallation();
  const { application } = create();
  const minute = 60_000;
  const failed = { commit: null, problem: "O `git` não leu a fonte." };
  const read = { source, commit: c1, problem: null };

  await application.check({ commit: c1 });
  const [at0, at1, at2, at3] = [0, 1, 2, 3].map((past) => `2026-12-26T10:0${past}:00.000Z`);
  expect(kept.source).toEqual({ ...read, triedAt: at0, lastReadAt: at0 });

  await clock.advance(minute);
  await application.check({ commit: c1 });
  // It is already kept, and whole.
  expect(kept.source?.triedAt).toBe(at0);
  await application.check({ commit: null });
  expect(kept.source).toEqual({ ...read, triedAt: at1, lastReadAt: at1 });

  await clock.advance(minute);
  state.problem = problem;
  expect(await application.check({ commit: null })).toEqual({
    kind: "inconclusive",
    commit: null,
    base: null,
    changes: null,
    diagnostics: [problem],
    repaired: false,
  });
  expect(kept.source).toEqual({ ...failed, source, triedAt: at2, lastReadAt: at1 });

  await clock.advance(minute);
  neighbors.trustSource.values = { ...neighbors.trustSource.values!, source: "acme/other" };
  commits[c2] = example;
  await application.check({ commit: c2 });
  const other = { ...failed, source: "acme/other", triedAt: at3, lastReadAt: null };
  expect(kept.source).toEqual(other);
});

test("a source that stops answering after the list is not an error of the commit", async () => {
  const { state, asked, versions, create } = newInstallation();
  state.wait = async () => {
    asked.times += 1;
    if (asked.times === 2) state.problem = problem;
  };
  const answer = await create().application.check({ commit: c1 });
  expect(answer).toMatchObject({ kind: "inconclusive", diagnostics: [problem] });
  expect(versions.size).toBe(0);
});

test("a version that is already kept is judged again, with its copy as it is now", async () => {
  const place = newInstallation();
  const { application } = place.create();
  await application.check({ commit: c1 });
  damage(place, c1, prompt);
  place.neighbors.reservedReferences.values = { references: ["logs-mcp"] };

  expect(await application.check({ commit: c1 })).toMatchObject({
    kind: "refused",
    repaired: true,
    diagnostics: [{ code: "reserved-credential", path: "mcpServers.logs.credential", line: 5 }],
  });
});

test("a refusal by the rules still says what would change", async () => {
  const { commits, kept, neighbors, create } = newInstallation();
  const { application } = create();
  await application.check({ commit: c1 });
  const act = { configurationRevision: 1, author: "ops", at: "2026-12-26T10:00:00.000Z" };
  kept.applications = [{ ...act, number: 1, version: d1, previous: null }];
  commits[c2] = changed(prompt, "Implemente", "Faça");
  neighbors.reservedReferences.values = { references: ["logs-mcp"] };

  expect(await application.check({ commit: c2 })).toMatchObject({
    kind: "refused",
    base: d1,
    changes: [{ path: prompt }],
  });
});

test("the applied version, repaired by its own check, has nothing different", async () => {
  const place = newInstallation();
  await place.create().application.check({ commit: c1 });
  const act = { configurationRevision: 1, author: "ops", at: "2026-12-26T10:00:00.000Z" };
  place.kept.applications = [{ ...act, number: 1, version: d1, previous: null }];
  damage(place, c1, prompt);

  expect(await place.create().application.check({ commit: c1 })).toMatchObject({
    kind: "valid",
    base: d1,
    changes: [],
    repaired: true,
  });
});

test("a copy that cannot be repaired is not judged, and the source is told of", async () => {
  const place = newInstallation();
  await place.create().application.check({ commit: c1 });
  damage(place, c1, prompt);
  place.commits[c1] = changed(prompt, "Implemente", "Faça");

  expect(await place.create().application.check({ commit: c1 })).toMatchObject({
    kind: "inconclusive",
    repaired: false,
    diagnostics: [{ code: "not-read" }],
  });
  expect(place.kept.source?.problem).toContain(prompt);
});

test("a module that breaks breaks the act", async () => {
  const { neighbors, create } = newInstallation();
  neighbors.candidateValidation.execution.answerTo = () => {
    throw new Error("broken");
  };
  await expect(create().application.check({ commit: c1 })).rejects.toThrow("broken");
});

test.each([0, 1, 2])(
  "a fall after %i writes of a repair, and the same check again",
  async (last) => {
    const place = newInstallation();
    const { writes, create } = place;
    await create().application.check({ commit: c1 });
    damage(place, c1, prompt);

    Object.assign(writes, { done: 0, last });
    await create()
      .application.check({ commit: c1 })
      .catch(() => undefined);
    expect(writes.done).toBe(last);
    Object.assign(writes, endless());

    const { application, keptVersions } = create();
    await keptVersions.recover();
    const isWhole = (await keptVersions.load(d1)) !== undefined;
    expect(isWhole).toBe(last > 0);
    expect(await application.check({ commit: c1 })).toMatchObject({
      kind: "valid",
      repaired: !isWhole,
    });
  },
);
