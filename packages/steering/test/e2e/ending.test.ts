import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { textOf } from "@factory/shared/clock";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { Work } from "../../src/domain/work/work.ts";
import { idOf, label } from "../application/installation.ts";
import { spent } from "../runs.ts";
import { runningFor } from "./running.ts";

const seen = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: 5_000 });
type Integration = ReturnType<typeof sampleReadiness>["integration"];

async function begin(t: TestContext) {
  const place = await runningFor(t, 41);
  const { issues, requestOf, works, module, restart, clock, cycle, engineering } = place;
  const [issue] = issues as [(typeof issues)[0]];
  const request = requestOf(issue);
  const { unit, run } = request;
  /** What GitHub has of the pull request. Engineering tells by itself where it went, while the unit goes on or nobody knew. */
  const show = (integration: Integration) => {
    const state = integration.kind === "integrated" ? "integrated" : "open";
    engineering.pullRequestIntegration.kept.set(unit, integration);
    engineering.readinessSituation.kept.set(unit, sampleReadiness({ state, integration }));
  };
  engineering.changeSituation.kept.set(unit, sampleChange());
  show({ kind: "open" });
  const pass = async () => {
    await clock.advance(60_000);
    await cycle();
  };
  await restart();
  module().start();
  await pass();
  /** Until `check` passes, a minute after another. In a slow machine, one that came too soon only lets more of them pass. */
  const until = async (check: () => void) => {
    for (let minutes = 0; minutes < 8; minutes += 1) {
      const isOver = await vi.waitFor(check, { interval: 1, timeout: 40 }).then(
        () => true,
        () => false,
      );
      if (isOver) return;
      await pass();
    }
    await seen(check);
  };
  return {
    ...place,
    issue,
    unit,
    run,
    show,
    pass,
    until,
    work: () => works.find(unit) as Work,
    end: async (outcome: "concluded" | "ended") => {
      const head = { ...request, number: 1, at: textOf(clock.now()), spent };
      const end = { outcome: "complete", show: [] } as const;
      if (outcome === "concluded") await module().runEndings.concluded({ ...head, end });
      else await module().runEndings.ended({ ...head, retained: null });
    },
    /** Without the claims. */
    said: () =>
      issue.comments.map(({ body }) => body).filter((body) => body.includes("cancelado**")),
  };
}

scenarios(import.meta.filename, begin, {
  "que o Trabalho tem um agente em curso, e o PR #7 aberto": ({ work }) => {
    expect(work().currentRun).not.toBeNull();
  },
  "que o Ticket diz como cancelar, e que a resposta pode levar meia hora": ({ issue }) => {
    expect(issue.comments[0]!.body.split("\n").at(-1)).toBe(
      `- Para cancelar: retire a label \`ready-for-agent\` ou feche o Ticket. O comentário de cancelamento sai depois que o agente para; se o GitHub não disser o que houve com o PR, pode levar meia hora.`,
    );
  },
  "que o agente concluiu": ({ end }) => end("concluded"),
  "o agente para": ({ end }) => end("ended"),
  "alguém tira a label do Ticket": async ({ issue, pass }) => {
    issue.labels = [];
    await pass();
  },
  "alguém fecha o Ticket": async ({ issue, pass }) => {
    issue.isOpen = false;
    await pass();
  },
  "alguém põe a label de volta, e Engenharia falha na primeira pergunta": async (place) => {
    const { world, issue, clock, engineering, logged, until } = place;
    const read = vi.spyOn(engineering.pullRequestIntegration, "read");
    read.mockRejectedValueOnce(new Error("it broke"));
    world.label(issue, label, textOf(clock.now()));
    await until(() => expect(logged).toMatchObject([{ code: "previous-not-read" }]));
  },
  "o registro do Trabalho se estraga em Engenharia": ({ engineering, unit, show }) => {
    show({ kind: "inconclusive" });
    engineering.changeSituation.kept.set(unit, "unreadable");
  },
  "o registro volta a ser o que era, e alguém fecha o PR": ({ engineering, unit, show }) => {
    engineering.changeSituation.kept.set(unit, sampleChange());
    show({ kind: "closed" });
  },
  "alguém integra o PR, e o merge fecha o Ticket, e ninguém consegue ler o PR": async ({
    issue,
    show,
    pass,
  }) => {
    issue.isOpen = false;
    show({ kind: "inconclusive" });
    await pass();
  },
  "o PR volta a ser lido, integrado no destino": ({ show }) => show({ kind: "integrated" }),
  "o Controlador parte de novo": async ({ restart, module, pass }) => {
    await restart();
    module().start();
    await pass();
  },
  "Execução sabe que o agente tem de parar": ({ execution, run, until }) =>
    until(() => expect(execution.runControl.levels.get(run)).toMatchObject({ level: "ended" })),
  "o Trabalho está: {code}": ({ work, until }, text) =>
    until(() => expect(work().shown).toMatchObject({ text })),
  "o Ticket ainda não diz nada": ({ said, issue }) => {
    expect(said()).toEqual([]);
    expect(issue.comments).toHaveLength(1);
  },
  "o Ticket diz que o Trabalho foi cancelado, com o PR que ficou aberto": async ({
    said,
    unit,
    until,
    ticketOf,
    issue,
    expectSound,
  }) => {
    await until(() => expect(said()).toHaveLength(1));
    expect(said()[0]!.split("\n").slice(1).join("\n")).toBe(`**Trabalho w1 cancelado**

A label \`ready-for-agent\` foi retirada.

- O PR #7 e a branch \`factory/41-${unit.slice(0, 8)}\` ficam no GitHub. A Factory não cuida mais deles. Se o PR for integrado, o Ticket conta como entregue.
- Para recomeçar: feche o PR #7 e ponha a label \`ready-for-agent\` de novo.`);
    await until(() => expect(ticketOf(issue)).toMatchObject({ open: null, effects: [] }));
    expectSound();
  },
  "o Ticket diz que, para recomeçar, é preciso reabri-lo": async ({ said, until }) => {
    await until(() => expect(said()).toHaveLength(1));
    expect(said()[0]!.split("\n").at(-1)).toBe(
      `- Para recomeçar: reabra o Ticket, feche o PR #7 e ponha a label \`ready-for-agent\` de novo.`,
    );
  },
  "Engenharia e Execução sabem do fim da Unidade": async ({ engineering, execution, unit }) => {
    await seen(() => expect(execution.runUnits.ended.has(unit)).toBe(true));
    expect(engineering.workUnits.endOf(unit)).toBe(execution.runUnits.ended.get(unit));
  },
  "o Ticket não entra: {code}": ({ ticketOf, issue, until }, code) =>
    until(() => expect(ticketOf(issue)!.evaluation?.refusals).toMatchObject([{ code }])),
  "o Ticket espera: {code}": ({ ticketOf, issue, until }, text) =>
    until(() =>
      expect(ticketOf(issue)!.evaluation?.waits).toMatchObject({
        text: expect.stringContaining(`${text}; nova tentativa em 2026-12-26 `),
      }),
    ),
  "o Ticket entra de novo, em outro Trabalho": ({ ticketOf, issue, until }) =>
    until(() => expect(ticketOf(issue)!.open).toMatchObject({ cycle: 2 })),
  "a label sai do Ticket, e ele não diz que foi cancelado": async ({ issue, said, until }) => {
    await until(() => expect(issue.labels).toEqual([]));
    expect(said()).toEqual([]);
  },
  "o Pedido continua guardado, e nada falta fazer": async ({
    deps,
    works,
    issue,
    work,
    ticketOf,
    until,
    expectSound,
  }) => {
    expect(await readdir(join(deps.directory, "contents"))).toEqual([work().request]);
    await until(() => expect(ticketOf(issue)!.effects).toEqual([]));
    expect([works.going(), works.owing(), works.awaitingReading()]).toEqual([[], [], []]);
    expect(works.ofTicket(idOf(issue))).toHaveLength(1);
    expectSound();
  },
});
