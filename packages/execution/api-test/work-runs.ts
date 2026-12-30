import { isDeepStrictEqual } from "node:util";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Level, StopCode } from "../src/api/types.ts";
import type { StartAnswer, StartRequest, WorkRuns } from "../src/api/work-runs.ts";

type LevelOrder = { readonly version: number; readonly level: Level };
type Reserve = {
  readonly version: number;
  readonly minutes: number;
  readonly costMicroUsd: number;
};
/** The names that a version has. */
type Names = { readonly processes: readonly string[]; readonly targets: readonly string[] };
type Started = {
  readonly level: LevelOrder;
  readonly reserve: Reserve;
  readonly stops: readonly StopCode[];
};

export type WorkRunsSetup = {
  /** Again over the same records, as after a restart: the Installation is not stopping anymore. */
  open: () => Promise<WorkRuns>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** Keeps a version of the Definition. */
  define: (version: string, names: Names) => void;
  /** From then on, the kept copy of the version cannot be read. */
  damage: (version: string) => void;
  /** What `run-control` and `run-reserve` do, also before the start. */
  setLevel: (run: string, order: LevelOrder) => Promise<void>;
  setReserve: (run: string, order: Reserve) => Promise<void>;
  /** What is recorded of a run. undefined: it did not start. */
  startedOf: (run: string) => Promise<Started | undefined>;
};

const mebibyte = 1024 * 1024;
const definition = `acme/factory-definition@${"1".repeat(40)}`;
const other = `acme/factory-definition@${"2".repeat(40)}`;
const ticket = { path: "request/ticket.json", text: '{"title":"Preço errado"}' };
const start: StartRequest = {
  run: "r1",
  unit: "u1",
  definition,
  process: "standard",
  targets: [{ repository: "acme/shop", name: "shop" }],
  reserve: { minutes: 180, costMicroUsd: 20_000_000 },
  allowedDestinations: [["claude-bridge"]],
  allocation: null,
  files: [ticket],
};
const first: Reserve = { version: 1, ...start.reserve };

async function opened(setup: WorkRunsSetup): Promise<WorkRuns> {
  const names = { processes: ["standard", "short"], targets: ["shop", "api"] };
  setup.define(definition, names);
  setup.define(other, names);
  return await setup.open();
}

/** `why`: what the reason has to say. */
async function refused(setup: WorkRunsSetup, change: Partial<StartRequest>, why: string) {
  const answer = await (await opened(setup)).implement({ ...start, ...change });
  assert(answer.kind === "invalid", answer.kind);
  assert.include(answer.reason, why);
  assert.isUndefined(await setup.startedOf(start.run));
  return answer;
}

const refusedFile = (setup: WorkRunsSetup, path: string, why = path) =>
  refused(setup, { files: [ticket, { path, text: "" }] }, why);

export const workRunsContractTests = contractTests<WorkRuns, WorkRunsSetup>(
  "work-runs",
  "provided",
  {
    implement: {
      accepted: {
        "without an allocation: it is born free, with the reserve of the request": async (
          setup,
        ) => {
          const answer = await (await opened(setup)).implement(start);
          assert.deepEqual(await setup.startedOf(start.run), {
            level: { version: 0, level: "free" },
            reserve: first,
            stops: [],
          });
          return answer;
        },
        "with an allocation": async (setup) =>
          await (await opened(setup)).implement({ ...start, allocation: "a1" }),
        "again, after a restart, with other orders, a damaged copy and a stop": async (setup) => {
          await (await opened(setup)).implement(start);
          await setup.setReserve(start.run, { version: 2, minutes: 5, costMicroUsd: 5 });
          await setup.setLevel(start.run, { version: 1, level: "ended" });
          setup.damage(definition);
          const again = await setup.open();
          await setup.stop();
          return await again.implement(start);
        },
        "the same request, twice at the same time, with a stop between them": async (setup) => {
          const runs = await opened(setup);
          const one = runs.implement(start);
          const stopping = setup.stop();
          const two = runs.implement(start);
          await stopping;
          assert.equal((await one).kind, "accepted");
          return await two;
        },
        "a bound process that cannot be read, with a stop": async (setup) => {
          const runs = await opened(setup);
          setup.damage(definition);
          const answer = await runs.implement(start);
          assert.deepEqual((await setup.startedOf(start.run))?.stops, ["process-unreadable"]);
          return answer;
        },
        "the level and the reserve that were set before hold": async (setup) => {
          const runs = await opened(setup);
          const level = { version: 3, level: "interrupted" } as const;
          const reserve = { version: 2, minutes: 0, costMicroUsd: 0 };
          await setup.setLevel(start.run, level);
          await setup.setReserve(start.run, reserve);
          const answer = await runs.implement(start);
          assert.deepEqual(await setup.startedOf(start.run), { level, reserve, stops: [] });
          return answer;
        },
        "the longest path, a file of 1 MiB and 4 MiB in all": async (setup) => {
          const name = "request/".padEnd(1023, "n");
          const files = ["a", "b", "c", "é"].map((last) => ({
            path: `${name}${last}`,
            text: "é".repeat(mebibyte / 2),
          }));
          return await (await opened(setup)).implement({ ...start, files });
        },
        "the one refused in a stop, after the next start": async (setup) => {
          const runs = await opened(setup);
          await setup.stop();
          assert.equal((await runs.implement(start)).kind, "withheld");
          return await (await setup.open()).implement(start);
        },
      },
      conflict: {
        "other content, field by field, also after a restart, and the first one stays": async (
          setup,
        ) => {
          await (await opened(setup)).implement(start);
          const runs = await setup.open();
          const { minutes, costMicroUsd } = start.reserve;
          const changes: readonly Partial<StartRequest>[] = [
            { unit: "u2" },
            { definition: other },
            { process: "short" },
            { targets: [{ repository: "acme/shop", name: "api" }] },
            { targets: [{ repository: "acme/api", name: "shop" }] },
            { reserve: { minutes: minutes + 1, costMicroUsd } },
            { reserve: { minutes, costMicroUsd: costMicroUsd + 1 } },
            { allowedDestinations: [] },
            { allocation: "a1" },
            { files: [{ ...ticket, path: "request/other.json" }] },
            { files: [{ ...ticket, text: "{}" }] },
          ];
          for (const change of changes) {
            const answer = await runs.implement({ ...start, ...change });
            assert.equal(answer.kind, "conflict", JSON.stringify(change));
          }
          assert.equal((await runs.implement(start)).kind, "accepted");
          return await runs.implement({ ...start, files: [] });
        },
        "a wrong request, at the same time as the one that is recorded": async (setup) => {
          const runs = await opened(setup);
          const [one, two] = await Promise.all([
            runs.implement(start),
            runs.implement({ ...start, targets: [] }),
          ]);
          assert.equal(one.kind, "accepted");
          return two;
        },
      },
      "unit-busy": {
        "the other run is open, and nothing is recorded of this one": async (setup) => {
          const runs = await opened(setup);
          await runs.implement(start);
          const answer = await runs.implement({ ...start, run: "r2" });
          assert.deepEqual(answer, { kind: "unit-busy", run: start.run });
          const elsewhere = await runs.implement({ ...start, run: "r2", unit: "u2" });
          assert.equal(elsewhere.kind, "accepted");
          return answer;
        },
        "the other run is ending": async (setup) => {
          const runs = await opened(setup);
          await runs.implement(start);
          await setup.setLevel(start.run, { version: 1, level: "ended" });
          return await runs.implement({ ...start, run: "r2" });
        },
        "two runs at the same time, and only one gets the unit": async (setup) => {
          const runs = await opened(setup);
          const [one, two] = await Promise.all([
            runs.implement(start),
            runs.implement({ ...start, run: "r2" }),
          ]);
          assert.equal(one.kind, "accepted");
          assert.deepEqual(two, { kind: "unit-busy", run: start.run });
          assert.isUndefined(await setup.startedOf("r2"));
          return two;
        },
      },
      "already-ended": {
        "also for a wrong request; nothing is recorded, and the unit is not taken": async (
          setup,
        ) => {
          const runs = await opened(setup);
          await setup.setLevel(start.run, { version: 1, level: "ended" });
          const answer = await runs.implement({ ...start, targets: [] });
          assert.isUndefined(await setup.startedOf(start.run));
          assert.equal((await runs.implement({ ...start, run: "r2" })).kind, "accepted");
          assert.deepEqual(await (await setup.open()).implement(start), answer);
          return answer;
        },
      },
      invalid: {
        "zero minutes": (setup) =>
          refused(setup, { reserve: { minutes: 0, costMicroUsd: 1 } }, "minutos"),
        "a fraction of a minute": (setup) =>
          refused(setup, { reserve: { minutes: 0.5, costMicroUsd: 1 } }, "minutos"),
        "zero cost": (setup) =>
          refused(setup, { reserve: { minutes: 1, costMicroUsd: 0 } }, "custo"),
        "a process that the version does not have": (setup) =>
          refused(setup, { process: "constructor" }, "constructor"),
        "no target": (setup) => refused(setup, { targets: [] }, "alvo"),
        "a target that the version does not have": (setup) => {
          const unknown = { repository: "acme/docs", name: "toString" };
          return refused(setup, { targets: [...start.targets, unknown] }, "toString");
        },
        "a path outside `request/`": (setup) => refusedFile(setup, "requests/x"),
        "the path of the directory": (setup) => refusedFile(setup, "request"),
        "a path with `..`": (setup) => refusedFile(setup, "request/../x"),
        "a path with `.`, which would be another name of a file": (setup) =>
          refusedFile(setup, "request/./change.json"),
        "a path with an empty segment": (setup) => refusedFile(setup, "request//x"),
        "a path that ends in `/`": (setup) => refusedFile(setup, "request/x/"),
        "a repeated path": (setup) => refusedFile(setup, ticket.path),
        "a path of 1.025 characters": (setup) =>
          refusedFile(setup, "request/".padEnd(1025, "n"), "1.024"),
        "the file with the state of the change": (setup) =>
          refusedFile(setup, "request/change.json"),
        "the file with the checkouts": (setup) => refusedFile(setup, "request/checkouts.json"),
        "a file with one byte above 1 MiB": (setup) => {
          const text = `${"é".repeat(mebibyte / 2)}n`;
          return refused(setup, { files: [{ ...ticket, text }] }, "1 MiB");
        },
        "one byte above 4 MiB in all": (setup) => {
          const names = ["a", "b", "c", "d"];
          const whole = names.map((name) => ({
            path: `request/${name}`,
            text: "é".repeat(mebibyte / 2),
          }));
          return refused(setup, { files: [...whole, { path: "request/e", text: "n" }] }, "4 MiB");
        },
      },
      withheld: {
        "in a stop, also with the level already ended: nothing is recorded": async (setup) => {
          const runs = await opened(setup);
          await setup.setLevel("r2", { version: 1, level: "ended" });
          await setup.stop();
          assert.equal((await runs.implement({ ...start, run: "r2" })).kind, "withheld");
          const answer = await runs.implement(start);
          assert.isUndefined(await setup.startedOf(start.run));
          return answer;
        },
      },
    },
  },
);

const above = (value: number) => Number.isSafeInteger(value) && value > 0;
const isPath = (path: string) => {
  const [folder, ...names] = path.split("/");
  const isWritten = ["request/change.json", "request/checkouts.json"].includes(path);
  const isName = (name: string) => !["", ".", ".."].includes(name);
  return folder === "request" && names.length > 0 && names.every(isName) && !isWritten;
};

/** The first thing that is wrong. `names`: null when the version cannot be read. */
function problemOf({ reserve, targets, files, process }: StartRequest, names: Names | null) {
  const paths = files.map(({ path }) => path);
  const sizes = files.map(({ text }) => Buffer.byteLength(text));
  const checks: readonly (readonly [isRight: boolean, reason: string])[] = [
    [above(reserve.minutes), "minutos"],
    [above(reserve.costMicroUsd), "custo"],
    [targets.length > 0, "nenhum alvo"],
    [paths.every((path) => Array.from(path).length <= 1024), "um caminho com mais de 1.024"],
    [paths.every(isPath) && new Set(paths).size === paths.length, `caminhos: ${paths.join(" ")}`],
    [sizes.every((size) => size <= mebibyte), "um arquivo com mais de 1 MiB"],
    [sizes.reduce((sum, size) => sum + size, 0) <= 4 * mebibyte, "mais de 4 MiB"],
    [names?.processes.includes(process) ?? true, `o processo ${process}`],
    ...targets.map(
      ({ name }) => [names?.targets.includes(name) ?? true, `o alvo ${name}`] as const,
    ),
  ];
  return checks.find(([isRight]) => !isRight)?.[1];
}

/** `levels` and `reserves`: the ones of `runControlStandIn` and `runReserveStandIn`, for the three to see the same runs. `runs`: what was
 *  accepted. To make a run final, and free its unit, add it to `final`. */
export function workRunsStandIn(
  levels: Map<string, LevelOrder> = new Map(),
  reserves: Map<string, Reserve> = new Map(),
): WorkRuns & {
  isStopping: boolean;
  readonly levels: Map<string, LevelOrder>;
  readonly reserves: Map<string, Reserve>;
  readonly runs: Map<string, { readonly request: StartRequest; readonly stops: StopCode[] }>;
  readonly final: Set<string>;
  define(version: string, names: Names): void;
  damage(version: string): void;
} {
  const versions = new Map<string, Names | null>();
  const runs = new Map<string, { readonly request: StartRequest; readonly stops: StopCode[] }>();
  const final = new Set<string>();
  const openOf = (unit: string) =>
    runs.entries().find(([run, { request }]) => request.unit === unit && !final.has(run))?.[0];

  function begin(request: StartRequest): StartAnswer {
    const { run, unit, reserve } = request;
    if (levels.get(run)?.level === "ended") return { kind: "already-ended" };
    const busy = openOf(unit);
    if (busy !== undefined) return { kind: "unit-busy", run: busy };
    const names = versions.get(request.definition);
    if (names === undefined) throw new Error(`the test did not define ${request.definition}`);
    const reason = problemOf(request, names);
    if (reason !== undefined) return { kind: "invalid", reason };
    if (!reserves.has(run)) reserves.set(run, { version: 1, ...reserve });
    runs.set(run, { request, stops: names ? [] : ["process-unreadable"] });
    return { kind: "accepted" };
  }

  return {
    isStopping: false,
    levels,
    reserves,
    runs,
    final,
    define: (version, names) => void versions.set(version, names),
    damage: (version) => void versions.set(version, null),
    async implement(request) {
      const known = runs.get(request.run)?.request;
      if (known) return { kind: isDeepStrictEqual(known, request) ? "accepted" : "conflict" };
      return this.isStopping ? { kind: "withheld" } : begin(request);
    },
  };
}
