import { generateKeyPairSync } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { pollingCadenceStandIn } from "@factory/administration/api-test/polling-cadence";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { nativeAnswersStandIn } from "@factory/execution/api-test/native-answers";
import { declarationCheckStandIn } from "@factory/resources/api-test/declaration-check";
import { sandboxOperationStandIn } from "@factory/resources/api-test/sandbox-operation";
import { sandboxPreservationStandIn } from "@factory/resources/api-test/sandbox-preservation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { runGit } from "@factory/shared/command";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createGitHub } from "@factory/shared/github";
import { gitHubFake } from "@factory/shared/github-fake";
import { openRateLimiter } from "@factory/shared/rate-limiter";
import { memoryDatabase } from "@factory/shared/sqlite";
import { assert, expect, type TestContext, vi } from "vitest";
import type { Damaged } from "../../api-test/engineering-failures.ts";
import { observedIntegrationStandIn } from "../../api-test/observed-integration.ts";
import { workAuthorizationStandIn } from "../../api-test/work-authorization.ts";
import { steps } from "../../src/adapters/records.ts";
import { createEngineering, type Lifecycle, type Module } from "../../src/module.ts";
import { type GitHubState, worldOf } from "../doubles/github.ts";
import { runHere } from "../doubles/sandbox.ts";
import { temporaryFolder } from "../folder.ts";
import { branchesOf, commitOnly, git, refsOf } from "../git.ts";

/** Creates it. `?`: the unit. */
const damaged = {
  "a Publicação":
    "INSERT INTO publications (id, document, unit, is_open, is_owing) VALUES (?1 || '/r1/1', 'x', ?1, 1, 0)",
  "o PR": "INSERT INTO pull_requests (id, document, node) VALUES (?, 'x', 'PR_1')",
  "o comentário": "INSERT INTO comments (id, document) VALUES (?, 'x')",
} as const;

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const pem = key.export({ type: "pkcs8", format: "pem" });

/** The real module, with the real `git`, over a temporary folder, a database in memory and `github-fake`. `image`: the environment of each sandbox. */
export async function engineeringFor(t: TestContext, image: Record<string, string> = {}) {
  const folder = await temporaryFolder(t);
  const directory = join(folder, "engineering");
  await mkdir(directory);
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const logged: Record<string, unknown>[] = [];
  const log = (entry: Record<string, unknown>) => void logged.push(entry);

  const state: GitHubState = { repositories: [], isDown: false, fates: [] };
  const provider = gitHubFake({ clock, worlds: { engineering: worldOf(state) } });
  const privateKeyPath = join(folder, "app.pem");
  await writeFile(privateKeyPath, pem, { mode: 0o600 });
  const limiter = await openRateLimiter({ file: join(folder, "limits.json"), clock, log });
  const github = provider.withGit(
    createGitHub({
      limiter,
      clock,
      account: async () => ({ kind: "known", appId: 1, privateKeyPath }),
      send: provider.send,
    }).of("engineering"),
  );

  const memory = memoryDatabase(steps);
  /** Sees and changes the records from outside the module. */
  const database = memory.open();
  const definitionContent = definitionContentStandIn();
  const operatingCondition = operatingConditionStandIn();
  const epoch = epochStandIn();
  const pollingCadence = pollingCadenceStandIn();
  pollingCadence.values = { seconds: 60 };
  const workAuthorization = workAuthorizationStandIn();
  const nativeAnswers = nativeAnswersStandIn();
  const observedIntegration = observedIntegrationStandIn();
  const sandboxOperation = sandboxOperationStandIn(runHere(image), (clean) =>
    t.onTestFinished(clean),
  );
  const sandboxSituation = sandboxSituationStandIn();
  const sandboxPreservation = sandboxPreservationStandIn();
  // As the real one: an identity that nobody knows is a defect.
  const known = <Request extends { readonly resource: string }, Answer>(
    act: (request: Request) => Promise<Answer>,
  ) => {
    const work = act.bind(sandboxPreservation);
    return async (request: Request) => {
      assert(
        sandboxSituation.situations.has(request.resource),
        `${request.resource} never existed`,
      );
      return await work(request);
    };
  };
  for (const act of ["release", "openEpisode", "closeEpisode"] as const)
    sandboxPreservation[act] = known(sandboxPreservation[act] as never) as never;
  const run = vi.fn<typeof runGit>(runGit);
  const deps = {
    directory,
    off: [],
    clock,
    log,
    github,
    administration: { operatingCondition, pollingCadence, epoch },
    definition: { definitionContent },
    resources: {
      declarationCheck: declarationCheckStandIn(),
      sandboxOperation,
      sandboxSituation,
      sandboxPreservation,
    },
    execution: { nativeAnswers },
    steering: { workAuthorization, observedIntegration },
  };
  const create = () => createEngineering(deps, { openDatabase: () => memory.open(), runGit: run });
  let module: Module & Lifecycle = await create();
  await module.recover();
  const leave = async () => {
    await module.stop();
    module.close();
  };
  t.onTestFinished(async () => {
    await leave();
    database.close();
    memory.discard();
  });

  /** What opens GitHub, in the two forms that it has. */
  async function credentials() {
    const access = await github.git();
    assert(access.kind === "ready");
    const header = access.env["GIT_CONFIG_VALUE_0"]!.replace("Authorization: Basic ", "");
    const token = Buffer.from(header, "base64").toString().replace("x-access-token:", "");
    return { header, token };
  }

  /** The record of the Change of the unit is no longer what was kept. */
  const damageChange = (unit: string) =>
    database.transaction((db) =>
      db.run("UPDATE changes SET document = substr(document, 2) WHERE id = ?", unit),
    );

  let requests = 0;
  const folderOf = (number: number) => join(directory, "repositories", `${number}.git`);
  return {
    deps,
    directory,
    clock,
    logged,
    provider,
    github,
    state,
    database,
    definitionContent,
    operatingCondition,
    pollingCadence,
    epoch,
    limiter,
    workAuthorization,
    nativeAnswers,
    observedIntegration,
    sandboxOperation,
    sandboxSituation,
    sandboxPreservation,
    credentials,
    /** Every `git` of the module. */
    run,
    module: () => module,
    /** Over the same records, as a new Controller. */
    restart: async () => {
      await leave();
      module = await create();
      await module.recover();
      return module;
    },
    folderOf,
    /** One more request for the environment of the unit, which reads the target again. Answers the commit where it was. */
    bring: async (unit: string) => {
      const request = { unit, run: "r1", position: "0", attempt: 1, request: (requests += 1) };
      const answer = await module.changeAroundActivity.effectiveDeclaration(request);
      if (answer.kind !== "identified") return answer;
      const row = database.read.one(
        "SELECT answer FROM answers WHERE unit = ? ORDER BY CAST(request AS INTEGER) DESC",
        unit,
      );
      return JSON.parse(String(row!["answer"])) as { commit: string };
    },
    /** A repository on GitHub, with one commit in `main`. Gives back where it is, and that commit. */
    publish: async (name: string, number: number) => {
      const path = await provider.repository(name);
      t.onTestFinished(() => rm(path, { recursive: true }));
      const files = { "code.txt": "a1", ".factory/Dockerfile": "FROM debian:13\n" };
      const a1 = await commitOnly(path, "refs/heads/main", files);
      // Nobody asks for it.
      await git(path, ["update-ref", "refs/tags/v1", a1]);
      state.repositories.push({
        number,
        node: `R_${number}`,
        name,
        // The ones that `git` sees there.
        get branches() {
          return branchesOf(path);
        },
        pullRequests: [],
      });
      return { path, a1 };
    },
    /** Registers a Work in the target `shop`, which is `acme/shop`. */
    register: async (unit: string, ticketSlug = "42") => {
      const definition = sampleDefinition();
      definitionContent.keep(definition);
      const { version } = definition;
      const what = { unit, definition: version, target: "shop", ticketSlug, footer: "Refs #42" };
      await module.workUnits.register(what);
    },
    /** The tip of each version of the unit, from the first to the current. */
    versionsOf: (unit: string): readonly string[] =>
      database.read
        .all(
          "SELECT each.value ->> 'tip' AS tip FROM changes, json_each(document, '$.versions') AS each WHERE changes.id = ?",
          unit,
        )
        .map(({ tip }) => String(tip)),
    damageChange,
    /** The record of this kind of the unit cannot be read any more, or never could. */
    damage: (what: Damaged, unit: string) =>
      what === "a Mudança"
        ? damageChange(unit)
        : database.transaction((db) => db.run(damaged[what], unit)),
    /** What is true at the end of every case with `git`: nothing was lost, left behind or told. */
    expectSound: async (number = 777) => {
      const cwd = folderOf(number);
      const refs = await refsOf(cwd);
      expect(refs.join()).not.toContain("refs/incoming/");
      // What no reference holds goes away, and then all that they need has to be there.
      await git(cwd, ["gc", "--quiet", "--prune=now"]);
      await git(cwd, ["fsck", "--strict"]);
      expect(await refsOf(cwd)).toEqual(refs);
      expect(await readdir(join(directory, "incoming"))).toEqual([]);
      expect((await module.engineeringFailures.list()).failures).toEqual([]);
      expect(logged).toEqual([]);

      const { header, token } = await credentials();
      const commands = run.mock.calls.map(([command]) => command);
      const tables = [
        "changes",
        "publications",
        "pull_requests",
        "comments",
        "cycle",
        "repositories",
        "answers",
        "failures",
        "receipts",
      ];
      const rows = tables.map((table) => database.read.all(`SELECT * FROM ${table}`));
      const seen = JSON.stringify([rows, logged, commands.map(({ args }) => args)]);
      expect(seen).not.toContain(token);
      expect(seen).not.toContain(header);
      const withToken = commands.filter(({ env }) => JSON.stringify(env).includes(header));
      for (const command of withToken) expect(["fetch", "push"]).toContain(programOf(command));
    },
  };
}

/** `fetch`, `update-ref`: the program that the arguments of `git` ask for. */
export const programOf = ({ args }: { readonly args: readonly string[] }) =>
  args.find((arg, index) => !arg.startsWith("-") && args[index - 1] !== "-c");

export const w1 = "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c";
export const w2 = "0b1c2d3e-0000-4000-8000-000000000000";
