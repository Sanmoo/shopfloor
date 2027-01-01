import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import type { KnownWork } from "../../src/api/work-situation.ts";
import { drivingFor, spent } from "./driving.ts";

const reference = "#41";

async function begin(t: TestContext) {
  const place = await drivingFor(t);
  const { module, workOf, engineering } = place;
  return {
    ...place,
    shown: async () => {
      const answer = await module().workSituation.read({ unit: workOf(reference).unit });
      return answer as KnownWork;
    },
    /** What GitHub has of the pull request. */
    show: (integration: { readonly kind: "open" | "integrated" }) => {
      const { unit } = workOf(reference);
      const state = integration.kind;
      engineering.changeSituation.kept.set(unit, sampleChange());
      engineering.pullRequestIntegration.kept.set(unit, integration);
      engineering.readinessSituation.kept.set(unit, sampleReadiness({ state, integration }));
    },
    answer: "",
  };
}

scenarios(import.meta.filename, begin, {
  "alguém põe a label no Ticket {code}": ({ putLabel }, ticket) => putLabel(ticket),
  "o Ticket diz que a Factory o assumiu, como {code}, e o agente começa": async (
    { until, saidIn, isAtWork },
    name,
  ) => {
    await until(() => isAtWork(reference));
    await until(() => expect(saidIn(reference)).toHaveLength(1));
    expect(saidIn(reference)[0]).toContain(
      `**Trabalho ${name}**\n\nA Factory assumiu este Ticket.`,
    );
  },
  "a atividade dele gasta os {int} minutos que tinha": ({ spendTime }, minutes) => {
    expect(spent.seconds).toBe(minutes * 60);
    return spendTime(reference);
  },
  "o Ticket traz o Aviso {code}: a atividade chegou ao limite de tempo": async (
    { until, saidIn, workOf },
    name,
  ) => {
    await until(() => expect(saidIn(reference)).toHaveLength(2));
    await until(() => expect(workOf(reference).work.shown.code).toBe("waits-person"));
    expect(saidIn(reference)[1]).toMatch(
      new RegExp(`^\\*\\*Aviso ${name}: A atividade \`\\w+\` chegou ao limite de tempo\\*\\*`),
    );
  },
  "o Controlador para, e alguém consulta a Instalação": async ({ restart }) => {
    await restart("cli");
  },
  "o Trabalho está: {code}": async ({ until, shown }, text) => {
    await until(async () => expect((await shown()).status.text).toBe(text));
  },
  "a consulta mostra a linha que resolve: {code}, com o número a preencher": async (
    { shown, module },
    form,
  ) => {
    const line = `factory ticket 'acme/a${reference}' ${form} <n>`;
    expect((await shown()).acts[0]).toBe(line);
    const ticket = await module().ticketSituation.read({ ticket: `acme/a${reference}` });
    expect(ticket).toMatchObject({
      kind: "known",
      notices: [{ acts: [line, expect.any(String)] }],
    });
  },
  "os registros não podem ser encerrados: {code} não terminou": async ({ module }, subject) => {
    expect(await module().recordsClosure.check()).toMatchObject({
      kind: "pending",
      items: [{ subject, cause: "Não terminou." }],
    });
  },
  "o Controlador parte de novo, e alguém dá o comando {code}": async (place, text) => {
    await place.startAgain();
    const answer = await place.give(reference, text);
    place.answer = "text" in answer ? answer.text : answer.kind;
  },
  "a resposta é: {code}": ({ answer }, text) => {
    expect(answer).toBe(text);
  },
  "o agente volta a trabalhar, noutra Vaga": async (place) => {
    const { module, head, resources, execution, until, isAtWork, workOf } = place;
    await module().runEvents.environmentNeeded({ ...head(reference), need: "another" });
    await until(() => isAtWork(reference));
    const { run, allocation } = workOf(reference).work.runs[0]!;
    expect(await resources.slots.read({ id: allocation! })).toEqual({ kind: "granted" });
    expect(allocation).not.toBe(execution.workRuns.runs.get(run)!.request.allocation);
  },
  "o agente abre o PR #{int} e termina": async ({ show, module, head }, number) => {
    expect(sampleChange().pullRequest!.number).toBe(number);
    show({ kind: "open" });
    const end = { outcome: "complete", show: [] } as const;
    await module().runEndings.concluded({ ...head(reference), spent, end });
  },
  "alguém integra o PR": async ({ show, module, workOf }) => {
    show({ kind: "integrated" });
    const { unit } = workOf(reference);
    await module().observedIntegration.integrated({ unit, pullRequest: 7 });
  },
  "a Factory tira a label e fecha o Ticket": async ({ until, issueOf }) => {
    await until(() => expect(issueOf(reference)).toMatchObject({ labels: [], isOpen: false }));
  },
  "nada aparece quebrado, e os registros podem ser encerrados": async ({
    until,
    module,
    expectWhole,
  }) => {
    const closed = { kind: "nothing-pending", unpublished: [] };
    await until(async () => expect(await module().recordsClosure.check()).toEqual(closed));
    await expectWhole();
  },
});
