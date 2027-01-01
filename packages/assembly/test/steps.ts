import { expect } from "vitest";
import { modelDefinition } from "./definition-repository.ts";
import type { Solution } from "./solution.ts";

/** What more than one `.feature` says, with the same words. Each text has one meaning only: who needs another one writes another text. */
export const common = {
  "uma Instalação nova, com a Definição modelo, uma Vaga e nenhuma Imagem": async (
    solution: Solution,
  ) => {
    await solution.install(await modelDefinition());
    await solution.run();
  },
  "às {time} {word} põe {code} na issue #{int} de {code}": async (
    solution: Solution,
    time: string,
    _person: string,
    label: string,
    number: number,
    repository: string,
  ) => {
    const { clock, github } = solution;
    const issue = github.issue(number);
    expect(issue.repository.name).toBe(repository);
    await solution.at(time);
    github.tickets.label(issue, label, String(clock.now()));
  },
  "no ciclo seguinte a Reivindicação aparece no Ticket, com {code}": async (
    { github, until }: Solution,
    work: string,
  ) => {
    const { comments } = github.issue(41);
    const claim = await until("the claim", () => comments[0], 1);
    expect(claim.body).toContain(`\n**Trabalho ${work}**\n\nA Factory assumiu este Ticket.\n`);
  },
  "às {time} o time manda parar": async (solution: Solution, time: string) => {
    await solution.at(time);
    expect(await solution.type("factory stop")).toMatchObject({ code: 0 });
  },
  "às {time} o Controlador parte de novo": async (solution: Solution, time: string) => {
    await solution.at(time);
    await solution.run();
  },
  "{word} tira o PR de rascunho": ({ github }: Solution, _person: string) => {
    Object.assign(github.pullRequests[0]!, { isDraft: false });
  },
  "{word} integra o PR, e o GitHub fecha a issue": async (
    { github }: Solution,
    _person: string,
  ) => {
    await github.merge(github.pullRequests[0]!);
    expect(github.issue(41)).toMatchObject({ isOpen: false, stateReason: "COMPLETED" });
  },
};
