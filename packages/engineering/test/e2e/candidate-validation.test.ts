import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { candidateValidationContractTests } from "@factory/definition/api-test/candidate-validation";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { Definition, Target } from "@factory/definition/api/types";
import { type Outcome, runCommand, runGit } from "@factory/shared/command";
import { expect, test, type TestContext, vi } from "vitest";
import { commitOnly } from "../git.ts";
import { engineeringFor, programOf } from "./engineering.ts";

const offer = { profiles: {}, queues: {} };
const { targets } = sampleDefinition();
const shop = targets["shop"]!;
const api = targets["api"]!;
/** For the real `git`, on a busy machine. */
const patience = { timeout: 9_000 };

/** `acme/shop`, with its environment, and `acme/api`, whose environment is in the Definition. */
async function begin(t: TestContext) {
  const place = await engineeringFor(t);
  const { definitionContent, directory, provider, run, logged, database, clock } = place;
  await place.publish("acme/shop", 777);
  const { path: apiPath } = await place.publish("acme/api", 778);
  let versions = 0;
  const keep = (change: Partial<Definition> = {}) => {
    const candidate = `acme/factory-definition@${String((versions += 1)).repeat(40)}` as const;
    definitionContent.keep(sampleDefinition({ ...change, version: candidate }));
    return { candidate, offer };
  };
  const count = (program: string) =>
    run.mock.calls.filter(([command]) => programOf(command) === program).length;
  return {
    ...place,
    apiPath,
    keep,
    count,
    queries: () => provider.calls.filter(({ purpose }) => purpose === "on-demand").length,
    validate: (candidate = keep()) => {
      const deadlineAt = clock.now().add({ seconds: 110 }).toString();
      return place.module().candidateValidation.validate({ ...candidate, deadlineAt });
    },
    incoming: () => readdir(join(directory, "incoming")),
    /** What is true at the end of every case: nothing was kept, and the token is nowhere. */
    expectNothingLeft: async () => {
      expect(await readdir(join(directory, "incoming"))).toEqual([]);
      expect(await readdir(join(directory, "repositories"))).toEqual([]);
      const tables = ["changes", "repositories", "answers", "failures"];
      const rows = tables.flatMap((table) => database.read.all(`SELECT * FROM ${table}`));
      expect(rows).toEqual([]);
      const { header, token } = await place.credentials();
      const seen = JSON.stringify([logged, run.mock.calls.map(([{ args }]) => args)]);
      expect(seen).not.toContain(token);
      expect(seen).not.toContain(header);
    },
  };
}

const ofTarget: Pick<Target, "environment"> = { environment: { from: "target" } };

candidateValidationContractTests("real", async (t) => {
  const { apiPath, clock, keep, module, provider } = await begin(t);
  return {
    validation: module().candidateValidation,
    deadlineAt: "2026-12-26T10:01:50.000Z",
    reachDeadline: () => clock.advance(110_000),
    fits: async () => keep(),
    async breaks() {
      await commitOnly(apiPath, "refs/heads/main", { "code.txt": "a2" });
      return keep({
        targets: { shop: { ...shop, base: "develop" }, api: { ...api, ...ofTarget } },
      });
    },
    async cannotRead() {
      provider.trouble({ kind: "late", ms: 200_000 }, { bucket: "git", times: 1 });
      return keep();
    },
  };
});

test("five targets are one query, and each one has its own files read", async (t) => {
  const place = await begin(t);
  const { keep, publish, validate, count, queries, expectNothingLeft, logged } = place;
  await publish("acme/web", 779);
  await publish("acme/site", 780);
  const { path } = await publish("acme/legacy", 781);
  await commitOnly(path, 'refs/heads/o"ld', { ".factory/Dockerfile": { link: "x" } });
  const wanted = {
    shop,
    api: { ...api, ...ofTarget },
    web: { ...shop, repository: "acme/web" },
    site: { ...shop, repository: "acme/site" },
    legacy: { ...shop, repository: "acme/legacy", base: 'o"ld' },
  };

  expect(await validate(keep({ targets: wanted }))).toEqual({
    kind: "incompatible",
    findings: [
      {
        severity: "error",
        code: "environment-invalid",
        path: "targets.legacy.environment",
        message: "not-a-file: Dockerfile",
        fix: "Corrija os arquivos em `.factory/`, o ambiente do alvo `legacy`.",
        affected: [],
      },
    ],
  });

  expect(queries()).toBe(1);
  // In each one, the names and then the contents.
  expect(count("fetch")).toBe(10);
  expect(logged).toEqual([]);
  await expectNothingLeft();
});

test.for(["shop", "api"])(
  "in a new Installation, whose Controller never started, the environment of `%s` is read",
  async (name, t) => {
    const { directory, keep, validate, expectNothingLeft } = await begin(t);
    await rm(join(directory, "incoming"), { recursive: true });
    const answer = await validate(keep({ targets: { [name]: targets[name]! } }));
    expect(answer).toEqual({ kind: "compatible", findings: [] });
    await expectNothingLeft();
  },
);

test("a public repository is seen by everybody, and only serves with the App in it", async (t) => {
  const { state, validate, expectNothingLeft } = await begin(t);
  const [shopNow, apiNow] = state.repositories;
  shopNow!.hasApp = null;
  apiNow!.hasApp = "public";
  const { kind, findings } = await validate();
  const paths = findings.map(({ path }) => path);
  expect([kind, paths]).toEqual(["incompatible", ["targets.shop.repository"]]);
  await expectNothingLeft();
});

test("the access that the team has just given is seen, because the token is renewed before the query", async (t) => {
  const { clock, provider, validate } = await begin(t);
  await validate();
  await clock.advance(2 * 60_000);
  const before = provider.calls.length;
  await validate();
  const asked = provider.calls.slice(before).map(({ request }) => request.trim().split(/\s/)[0]);
  expect(asked).toEqual(["POST", "query"]);
});

test("a connection that drops in the transfer is not an error of the target", async (t) => {
  const { provider, validate, expectNothingLeft } = await begin(t);
  provider.trouble({ kind: "dropped" }, { bucket: "git", times: 1 });
  const why =
    "fatal: unable to access 'https://github.com/acme/shop.git/': Recv failure: Connection reset by peer";
  expect(await validate()).toEqual({
    kind: "inconclusive",
    findings: [
      {
        severity: "inconclusive",
        code: "not-read",
        path: "targets.shop.repository",
        message: `Não foi possível ler \`acme/shop\`. O \`git\` respondeu: \`${why}\`.`,
        fix: "Corrija o que a mensagem aponta, se for o caso, e tente de novo.",
        affected: [],
      },
    ],
  });
  await expectNothingLeft();
});

test.for(["the deadline", "the stop"])(
  "%s ends a transfer that does not end, and nothing of it stays",
  async (what, t) => {
    const place = await begin(t);
    const { clock, module, run, keep, validate, incoming, count, expectNothingLeft } = place;
    run.mockImplementation(async (command) =>
      programOf(command) === "fetch"
        ? await runCommand({ ...command, file: "sleep", args: ["60"] })
        : await runGit(command),
    );
    // Another target, with its environment in the Definition, would have a folder of its own there.
    const answer = validate(keep({ targets: { shop } }));
    await vi.waitFor(() => expect(count("fetch")).toBe(1), patience);
    expect(await incoming()).toHaveLength(1);

    await (what === "the stop" ? module().stop() : clock.advance(110_000));

    const message = "Não foi possível ler `acme/shop`: o GitHub não respondeu a tempo.";
    expect(await answer).toMatchObject({ kind: "inconclusive", findings: [{ message }] });
    expect(clock.now().toString()).toBe(
      what === "the stop" ? "2026-12-26T10:00:00Z" : "2026-12-26T10:01:50Z",
    );
    await expectNothingLeft();
  },
);

test("what a fall leaves in the middle goes away when the Controller starts again", async (t) => {
  const { run, keep, validate, incoming, count, restart, expectNothingLeft } = await begin(t);
  const { promise, resolve } = Promise.withResolvers<Outcome>();
  run.mockImplementation(async (command) =>
    programOf(command) === "fetch" ? await promise : await runGit(command),
  );
  const cut = validate(keep({ targets: { shop } }));
  await vi.waitFor(() => expect(count("fetch")).toBe(1), patience);
  expect(await incoming()).toHaveLength(1);
  await restart();
  await expectNothingLeft();
  resolve({ kind: "aborted" });
  await cut;
});
