import { git } from "@factory/engineering/test/doubles/git";
import { scenarios } from "@factory/shared/scenarios";
import { expect } from "vitest";
import { modelDefinition } from "../definition-repository.ts";
import { solutionFor } from "../solution.ts";
import { common } from "../steps.ts";

const text = "O preço passa a aceitar desconto.";
const command = "echo 9 > price.txt && git commit --quiet --all --message='feat: aceitar desconto'";
const result = {
  title: "Aceitar desconto",
  body: "O preço cai de 10 para 9.",
  deviations: "Nenhuma.",
  review: "Nada a corrigir.",
  alerts: [],
};

scenarios(
  import.meta.filename,
  async (t) => {
    const solution = await solutionFor(t);
    solution.github.issue(41).body = text;
    const reads = { tool: "readTracker", input: { reference: "acme/app#41" } };
    return { ...solution, builder: solution.agent("builder", { calls: [reads] }) };
  },
  {
    "a Imagem é construída, e o Builder começa, com o texto da issue": async (solution) => {
      const { builder, until, type } = solution;
      await until("the Builder read the Ticket", () => builder.begun() && builder.answers()[0]);
      expect(builder.answers()).toEqual([
        { kind: "answered", text: expect.stringContaining(text) as string },
      ]);
      const { out } = await type("factory image");
      expect(out.match(/ pronta /g)).toHaveLength(1);
      const [construction] = solution.lizard.instances.values();
      const context = String(construction!.program.folders.get("/build/context"));
      expect(/FROM .*/.exec(context)![0]).toBe("FROM debian:13");
    },
    "o Builder entrega um commit": ({ builder }) => {
      builder.does({ calls: [{ tool: "bash", input: { command } }] }, { deliver: result });
    },
    "nasce um PR só, em rascunho, com {code} para a #{int} e com esse commit": async (
      { github, until },
      closes,
      number,
    ) => {
      const { path, pullRequests } = github;
      const { body, head, ...one } = await until("the pull request", () => pullRequests[0]);
      expect(pullRequests).toHaveLength(1);
      expect(head).toMatch(/^factory\/41-/);
      expect(one).toMatchObject({ isDraft: true, base: "main", title: result.title });
      expect(body).toContain(`\n${closes} acme/app#${number}\n`);
      expect(body).toContain(result.body);
      expect(await git(path, ["log", "--format=%s", `main..${head}`])).toBe(
        "feat: aceitar desconto",
      );
      expect(await git(path, ["show", `${head}:price.txt`])).toBe("9");
    },
    "o comentário do PR diz «espera a revisão do PR», e a Vaga está livre": async (solution) => {
      const { github, lizard, until, type } = solution;
      const { comments } = github.pullRequests[0]!;
      const says = () => comments[0]?.body.includes("\n**Estado:** espera a revisão do PR");
      await until("the comment of the pull request", says);
      expect(comments).toHaveLength(1);
      expect((await type("factory status")).out).toContain("\nVagas 0 de 1\n");
      // One that stays costs money, and the slot does not show it.
      const states = [...lizard.instances.values()].map(({ state }) => state);
      expect(new Set(states)).toEqual(new Set(["deleted"]));
    },
    "{code} é entregue, a label sai, e a issue continua fechada": async (
      { github, until },
      work,
    ) => {
      const issue = github.issue(41);
      await until("the label is gone", () => issue.labels.length === 0);
      const [comment] = github.pullRequests[0]!.comments;
      const delivered = () => comment!.body.includes("\n**Estado:** entregue (");
      await until("the comment says that it was delivered", delivered);
      expect(comment!.body).toContain(`\n**Trabalho ${work}** do Ticket acme/app#41 `);
      expect(issue.isOpen).toBe(false);
    },
    "o Ticket tem uma Reivindicação só, nenhum Aviso e nenhum comentário de cancelamento": async (
      solution,
    ) => {
      const { github, logged } = solution;
      // Time for what would come late.
      await solution.at("10:10:00");
      const [claim, ...others] = github.issue(41).comments;
      expect(claim!.body).toContain("\nA Factory assumiu este Ticket.\n");
      expect(others).toEqual([]);
      expect(github.pullRequests).toHaveLength(1);
      // Nobody had to try anything again.
      const codes = logged().map(({ code }) => code);
      expect(codes).toEqual(["controller-starting", "controller-started"]);
    },
  },
  {
    ...common,
    // This one never receives a copy: to prepare it is part of what it proves.
    "uma Instalação nova, com a Definição modelo, uma Vaga e nenhuma Imagem": async (solution) => {
      await solution.prepare(await modelDefinition());
      await solution.run();
    },
  },
);
