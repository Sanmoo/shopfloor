import { join } from "node:path";
import { branchesOf, git, refsOf } from "@factory/engineering/test/doubles/git";
import { scenarios } from "@factory/shared/scenarios";
import { expect } from "vitest";
import { modelDefinition } from "../definition-repository.ts";
import { type Solution, solutionFor } from "../solution.ts";
import { common } from "../steps.ts";

const commits = "echo 9 > price.txt && git commit --quiet --all --message='feat: aceitar desconto'";
const bash = (command: string) => ({ calls: [{ tool: "bash", input: { command } }] });

/** What the only command of this agent wrote, when it ended. */
function written(agent: ReturnType<Solution["agent"]>): string | undefined {
  const [answer] = (agent.begun() ? agent.answers() : []) as { readonly output: Uint8Array }[];
  return answer && Buffer.from(answer.output).toString().trim();
}

async function begin(solution: Solution) {
  const { root, github, lizard } = solution;
  const first = solution.agent("builder", bash(`${commits} && git rev-parse HEAD`));
  const second = solution.agent("builder", bash("git rev-parse HEAD && cat price.txt"));
  second.does({
    deliver: {
      title: "Aceitar desconto",
      body: "O preço cai de 10 para 9.",
      deviations: "Nenhuma.",
      alerts: [],
    },
  });
  return {
    ...solution,
    first,
    second,
    /** The ones in which an agent works, in order, each with its Work. */
    sandboxes: () =>
      lizard.received
        .filter(({ auxiliary }) => !auxiliary)
        .map(({ resource, owner }) => ({ resource, unit: (owner as { unit: string }).unit })),
    /** Whether the Installation keeps this commit. */
    keeps: async (commit: string) => {
      const refs = await refsOf(join(root, "records/engineering/repositories/1.git"));
      return refs.some((ref) => ref.endsWith(` ${commit}`));
    },
    /** Until the next start. */
    nothingBeginsSince: (time: string) => {
      expect(second.begun()).toBeUndefined();
      const sent = github.provider.calls.filter(
        ({ at, request }) => at.slice(11) >= time && !/^(GET |\s*query\b)/.test(request),
      );
      expect(sent).toEqual([]);
      expect(Object.keys(branchesOf(github.path))).toEqual(["main"]);
    },
  };
}

scenarios(
  import.meta.filename,
  async (t) => await begin(await solutionFor(t)),
  {
    "o Trabalho W1, com o agente em curso e um commit que a Instalação ainda não preservou": async (
      solution,
    ) => {
      const { clock, github, first, until, keeps } = solution;
      await solution.install(await modelDefinition());
      await solution.run();
      github.tickets.label(github.issue(41), "ready-for-agent", String(clock.now()));
      const commit = await until("the commit", () => written(first));
      expect(await keeps(commit)).toBe(false);
    },
    "o Provedor só confirma o fim da Sandbox às {time}": (solution, time) => {
      solution.confirmEndsFrom(time);
    },
    "às {time} a consulta mostra que a parada espera Recursos, pela Sandbox de W1": async (
      solution,
      time,
    ) => {
      await solution.at(time);
      const { out } = await solution.type("factory status");
      const [{ resource, unit } = expect.fail()] = solution.sandboxes();
      const waited = `Recursos falta Recurso ${resource}: O provedor não confirmou o fim da Sandbox.`;
      const [, line, ...others] = /\nPARADA\n(.+?)\n\n/s.exec(out)![1]!.split("\n");
      expect(line).toContain(waited);
      // Nobody else is missing.
      expect(others).toEqual([]);
      expect(out).toMatch(
        /\nacme\/app#41 w1 main em encerramento .* O provedor não confirmou o fim da Sandbox\.\n/,
      );
      const [claim] = solution.github.issue(41).comments;
      expect(claim!.body).toContain(` w1 ${unit} -->`);
    },
    "nenhum agente começa e nada é enviado ao GitHub depois das {time}": (
      { nothingBeginsSince },
      time,
    ) => {
      nothingBeginsSince(time);
    },
    "o Controlador sai com a parada confirmada, e o commit está preservado na Instalação": async ({
      until,
      code,
      lizard,
      keeps,
      first,
      nothingBeginsSince,
    }) => {
      await until("the Controller left", () => code() !== undefined);
      expect(code()).toBe(0);
      expect([...lizard.instances.values()].map(({ state }) => state)).not.toContain("running");
      expect(await keeps(written(first)!)).toBe(true);
      nothingBeginsSince("10:05:00");
    },
    "W1 continua do commit preservado, numa Sandbox nova, na mesma Tentativa": async ({
      until,
      first,
      second,
      sandboxes,
      execution,
    }) => {
      expect(await until("the agent", () => written(second))).toBe(`${written(first)}\n9`);
      // The conversation goes on too.
      expect(second.begun()).toMatchObject({ message: { context: { kind: "resumed" } } });
      const [{ unit } = expect.fail(), ...others] = sandboxes();
      expect(others).toEqual([{ resource: expect.any(String) as string, unit }]);
      const invocations = [first, second].map((agent) => ({
        invocation: agent.begun()!.order.invocation,
      }));
      expect(await execution().runHistory.read({ unit })).toMatchObject({
        runs: [{ occurrences: [{ attempts: [{ number: 1, invocations }] }, { step: "publish" }] }],
      });
    },
    "há um PR só, com esse commit, e um comentário operacional só": async (solution) => {
      const { github, until, first, logged } = solution;
      const { path, pullRequests } = github;
      await until("the comment of the pull request", () => pullRequests[0]?.comments[0]);
      // Time for what would come late.
      await solution.at("10:15:00");
      expect(pullRequests).toHaveLength(1);
      const { head, comments } = pullRequests[0]!;
      expect(await git(path, ["rev-list", `main..${head}`])).toBe(written(first));
      expect(comments).toHaveLength(1);
      expect(github.issue(41).comments).toHaveLength(1);
      expect((await solution.type("factory status")).out).toContain("\nVagas 0 de 1\n");
      // Nobody had to try anything again.
      const life = ["controller-starting", "controller-started"];
      expect(logged().map(({ code }) => code)).toEqual([...life, ...life]);
    },
  },
  common,
);
