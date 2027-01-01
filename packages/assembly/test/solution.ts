import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { commitOnly } from "@factory/engineering/test/doubles/git";
import { runHere } from "@factory/engineering/test/doubles/sandbox";
import { agentMachine, diskFiles } from "@factory/execution/test/doubles/agent-machine";
import type { AgentTurn, Move } from "@factory/execution/test/doubles/agent-script";
import { sandboxOperationStandIn } from "@factory/resources/api-test/sandbox-operation";
import {
  markedKey,
  type ProviderWorld,
  providerWorld,
} from "@factory/resources/test/doubles/provider-world";
import { textOf } from "@factory/shared/clock";
import { expect, type TestContext } from "vitest";
import { writeKey } from "./definition-repository.ts";
import { gitHubWorld } from "./github-world.ts";
import { installationFor, sandboxProgramsFor } from "./installation.ts";
import { quietOf } from "./time.ts";

/** One turn of an agent, which the scenario writes before it begins. */
type Part = {
  readonly name: string;
  readonly moves: Move[];
  turn?: AgentTurn;
};

/** What `prepare` leaves in its folder, by the commit of the Definition. In memory, because nobody would delete a folder of the whole process. */
const prepared = new Map<string, Buffer>();

/**
 * The six modules of the Release, over databases in files and the real `git`. Of the test are only GitHub, the provider of sandboxes, the agents
 * and the clock, which outlive a Controller. The clock only moves when nothing else does: what happens at each instant does not depend
 * on how fast the machine is.
 */
export async function solutionFor(t: TestContext) {
  const quiet = quietOf(t);
  const { root, clock, adapters, line, lines, logged, start, execution } = await installationFor(t);
  const now = () => textOf(clock.now());
  /** What no step would see, because somebody of the Factory caught it. */
  const defects: unknown[] = [];
  const check = () => {
    if (defects.length > 0) throw defects[0];
  };
  /** The test is over, and the Controller still has to leave. */
  let isEnding = false;
  /** The last Controller. */
  let controller: { code?: number } = {};

  const github = await gitHubWorld(t, clock, "acme/app");
  adapters.send = github.provider.send;
  adapters.access = (access) => github.provider.withGit(access);

  // By `t`, as everything here: the process may not be one of Vitest.
  const whenOver = (work: () => void) => t.onTestFinished(work);
  const lizard: ProviderWorld = providerWorld(clock, whenOver);
  lizard.disk = sandboxOperationStandIn(runHere(), whenOver);
  adapters.sandboxPrograms = await sandboxProgramsFor(t);
  adapters.resources = { providers: { lizard: lizard.provider } };

  const parts: Part[] = [];
  const agents = agentMachine(
    (turn) => {
      const { name } = turn.order.agent;
      const part = parts.find((each) => each.name === name && each.turn === undefined);
      if (part === undefined) {
        const defect = new Error(`at ${now()}, nobody wrote what the agent «${name}» does`);
        defects.push(defect);
        throw defect;
      }
      part.turn = turn;
      return part.moves;
    },
    { files: diskFiles, directory: join(root, "records/execution") },
  );
  adapters.execution = { hasClaudeCode: () => true, agents: agents.agents() };

  /** Lets the time pass until there is what `find` looks for, and answers it. `minutes`: the most that may pass, in the clock of the test. */
  async function until<Found>(
    what: string,
    find: () => Found | Promise<Found>,
    minutes = 10,
  ): Promise<NonNullable<Found>> {
    const limit = clock.elapsed() + minutes * 60_000;
    for (;;) {
      await quiet();
      if (!isEnding) check();
      const found = await find();
      if (found) return found;
      if (clock.elapsed() >= limit || (t.signal.aborted && !isEnding))
        throw new Error(`at ${now()}, not yet: ${what}\n${lines.slice(-20).join("\n")}`);
      await clock.step(limit);
    }
  }

  /** A line of the CLI, as it is typed, and what a person reads, without what aligns the columns. */
  async function type(typed: string) {
    const plain = (text: string) => text.replaceAll(/ {2,}/g, " ");
    let said: { code: unknown; out: string; err: string } | undefined;
    line(typed).then(
      ({ out, err, ...ended }) => {
        said = { code: "code" in ended && ended.code, out: plain(out), err: plain(err) };
      },
      (error: unknown) => defects.push(error),
    );
    return await until(typed, () => said);
  }

  /** The repository that `config.yaml` says, with this Definition. Answers its commit, which is the same one for the same content. */
  async function publish(definition: Record<string, string>): Promise<string> {
    const path = await github.provider.repository("acme/factory-definition");
    t.onTestFinished(() => rm(path, { recursive: true }));
    return await commitOnly(path, "refs/heads/main", definition);
  }

  /** When this instant of the day is, such as `10:00:00`, in `elapsed`. */
  function elapsedAt(time: string): number {
    const wanted = Temporal.Instant.from(`${now().slice(0, 11)}${time}Z`);
    const end = clock.elapsed() + clock.now().until(wanted).total("milliseconds");
    if (end < clock.elapsed()) throw new Error(`it is already ${now()}`);
    return end;
  }

  // It runs after the Controller stopped.
  t.onTestFinished(() => {
    check();
    expect(github.provider.problems).toEqual([]);
    const saved = [...lizard.objects.values()].map(({ snapshot }) => snapshot);
    // The provider of the test takes any one, and the real one would refuse it.
    for (const { from } of lizard.received)
      if (from !== "construction") expect(saved).toContain(from.snapshot);
  });

  return {
    /** The folder of the Installation. */
    root,
    clock,
    execution,
    github,
    lizard,
    logged,
    until,
    type,
    /** The provider accepts each end, and only from this instant of the day on shows that it happened. */
    confirmEndsFrom(time: string) {
      lizard.confirmsEndsFrom = elapsedAt(time);
    },
    /** Lets the time pass until this instant of the day. */
    async at(time: string) {
      const end = elapsedAt(time);
      await until(time, () => clock.elapsed() === end, (end - clock.elapsed()) / 60_000);
    },
    /** The next turn of the agent with this name: what it does as soon as it begins, and then it waits for `does`. An agent that begins
     *  without one fails the scenario. */
    agent(name: string, ...opening: Move[]) {
      const { promise: written, resolve: write } = Promise.withResolvers<void>();
      const part: Part = { name, moves: [...opening, { act: () => written }] };
      parts.push(part);
      return {
        /** What it received. undefined: it did not begin yet. */
        begun: () => part.turn,
        /** What its tools answered until now. */
        answers: () => agents.processes.get(part.turn!.order.invocation)!.answers,
        does(...moves: Move[]) {
          part.moves.push(...moves);
          write();
        },
      };
    },
    /** What a person does in a new one, until this Definition is the applied one. */
    async prepare(definition: Record<string, string>) {
      const commit = await publish(definition);
      expect(await type("factory setup")).toMatchObject({ code: 0 });
      const login = join(root, "credentials/claude-login");
      // Only in the folder that `setup` created: `writeKey` would create it.
      await mkdir(login, { mode: 0o700 });
      await writeKey(root);
      await writeFile(join(login, ".credentials.json"), "{}", { mode: 0o600 });
      await writeFile(join(root, "credentials/lizard-key"), markedKey, { mode: 0o600 });
      expect(await type("factory config apply")).toMatchObject({ code: 0 });
      expect(await type(`factory definition apply ${commit}`)).toMatchObject({ code: 0 });
    },
    /** A copy of what `prepare` leaves, which another Factory does once in each process: to do it is a quarter of a scenario. */
    async install(definition: Record<string, string>) {
      const commit = await publish(definition);
      let copy = prepared.get(commit);
      if (copy === undefined) {
        const other = await solutionFor(t);
        await other.prepare(definition);
        copy = execFileSync("tar", ["-cC", other.root, "."], { maxBuffer: Infinity });
        prepared.set(commit, copy);
      }
      execFileSync("tar", ["-xpC", root], { input: copy });
    },
    /** What the last Controller left with. undefined: it did not leave. */
    code: () => controller.code,
    /** A Controller over what is there, which already attends: also after the last one left. At the end of the test, the team stops it. */
    async run() {
      const before = lines.length;
      const mine: typeof controller = (controller = {});
      start().code.then(
        (code) => (mine.code = code),
        (error: unknown) => defects.push(error),
      );
      const isOver = () => mine.code !== undefined;
      t.onTestFinished(async () => {
        isEnding = true;
        if (!isOver()) await type("factory stop");
        await until("the Controller left", isOver);
      });
      const started = () => lines.slice(before).some((each) => each.includes("controller-started"));
      await until("the Controller started", started);
    },
  };
}
export type Solution = Awaited<ReturnType<typeof solutionFor>>;
