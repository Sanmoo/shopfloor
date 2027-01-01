import { sampleUnit } from "@factory/steering/api-test/work-situation";
import { describe, expect, test } from "vitest";
import { viewsContractTests, viewsStandIn } from "../api-test/views.ts";
import type { Block, Listed, View } from "../src/api/types.ts";
import type { Views } from "../src/api/views.ts";
import {
  c1,
  cause,
  facts,
  failing,
  installation,
  note,
  nothingWaits,
  unavailable,
} from "./queries.ts";

/** What each view reads, besides what all of them do, and whose it is. */
const own = {
  status: [
    ["configuration-view.view", "Administração"],
    ["definition-status.status", "Definição"],
    ["slot-occupation.read", "Recursos"],
    ["resource-attention.list", "Recursos"],
    ["resource-failures.list", "Recursos"],
    ["administration-failures.list", "Administração"],
    ["execution-failures.list", "Execução"],
    ["steering-failures.list", "Condução"],
    ["engineering-failures.list", "Engenharia"],
    ["ticket-situation.list", "Condução"],
    ["work-situation.list", "Condução"],
  ],
  problems: [
    ["resource-attention.list", "Recursos"],
    ["resource-failures.list", "Recursos"],
    ["administration-failures.list", "Administração"],
    ["execution-failures.list", "Execução"],
    ["steering-failures.list", "Condução"],
    ["engineering-failures.list", "Engenharia"],
  ],
  tickets: [["ticket-situation.list", "Condução"]],
  ticket: [["ticket-situation.read", "Condução"]],
  works: [["work-situation.list", "Condução"]],
  work: [
    ["work-situation.read", "Condução"],
    ["change-situation.read", "Engenharia"],
    ["readiness-situation.read", "Engenharia"],
    ["owner-resources.read", "Recursos"],
    ["ticket-situation.read", "Condução"],
    ["run-situation.read", "Execução"],
  ],
  workHistory: [["run-history.read", "Execução"]],
  images: [
    ["image-list.list", "Recursos"],
    ["resource-failures.list", "Recursos"],
  ],
  definition: [["definition-status.status", "Definição"]],
  definitionHistory: [["definition-status.history", "Definição"]],
  configuration: [["configuration-view.view", "Administração"]],
  configurationHistory: [["configuration-view.revisions", "Administração"]],
  quota: [["provider-usage.view", "Administração"]],
} as const satisfies Record<keyof Views, readonly (readonly [keyof typeof failing, string])[]>;
const names = Object.keys(own) as (keyof Views)[];
const readings = names.flatMap((name) =>
  own[name].map(([reading, context]) => ({ name, reading, context })),
);
async function ask(views: Views, name: keyof Views): Promise<Listed> {
  if (name === "definitionHistory") return await views[name]({ limit: 50 });
  if (name === "tickets") return await views[name]({ source: null });
  if (name === "works") return await views[name]({ ended: false, limit: 50 });
  if (name !== "ticket" && name !== "work" && name !== "workHistory") return await views[name]();
  const answer = await (name === "ticket"
    ? views[name]({ ticket: "acme/app#41" })
    : views[name]({ unit: sampleUnit }));
  if (answer.kind !== "read") throw new Error(answer.text);
  return answer;
}

viewsContractTests("stand-in", async () => {
  const showing = (view: View) => () => {
    const views = viewsStandIn();
    for (const name of names) views.shown[name] = view;
    return views;
  };
  return {
    whole: showing({ complete: true, blocks: [note("one")] }),
    broken: showing({ complete: false, blocks: [unavailable()] }),
    unknown: () => Object.assign(viewsStandIn(), { unknown: "nothing" }),
  };
});

viewsContractTests("real", async () => {
  const { views } = installation();
  // Only one of the readings of each view does not answer.
  const broken = names.map((name) => [name, () => ask(views(failing[own[name][0][0]]), name)]);
  const empty = installation();
  empty.ticketSituation.tickets = [];
  empty.workSituation.kept.clear();
  empty.runHistory.kept.clear();
  return {
    whole: () => views(),
    broken: () => Object.fromEntries(broken) as Views,
    unknown: () => empty.views(),
  };
});

describe("a reading that does not answer is told in its place, and never seems to be empty", () => {
  const inLog = (name: string) => ({ code: "reading-failed", function: name, error: cause });
  const inUtc = (blocks: readonly Block[]) =>
    JSON.parse(
      JSON.stringify(blocks).replaceAll(/(\S{10}) (\d\d:\d\d) -03:00/g, (_, day, time) => {
        const instant = new Date(`${day}T${time}-03:00`).toISOString();
        return `${instant.slice(0, 10)} ${instant.slice(11, 16)} UTC`;
      }),
    ) as Block[];
  const start = {
    Release: "0.1.0",
    Controlador: "rodando desde 2026-12-25 22:12 -03:00",
  };
  const slots = { Vagas: "0 de 1" };
  /** With something unread, nobody knows that nothing waits. */
  const unsure = (blocks: readonly Block[]) => {
    const nothing = JSON.stringify(nothingWaits);
    return blocks.filter((block) => JSON.stringify(block) !== nothing);
  };

  // Neither «Nada parou.» nor «Nenhuma Imagem.»: something may be in what did not answer.
  test.for(readings.filter(({ name }) => name !== "status" && name !== "work"))(
    "$name, without $reading",
    async ({ name, reading, context }) => {
      const { logged, views } = installation();
      const { view } = await ask(views(failing[reading]), name);
      expect(view).toEqual({ complete: false, blocks: [unavailable(context)] });
      expect(logged).toEqual([inLog(reading)]);
    },
  );

  const whole = {
    start: facts(null, { ...start, ...slots }),
    rest: {
      Configuração: "revisão 2",
      Definição: `acme/factory-definition@${c1}, desde 2026-12-26 07:00 -03:00`,
    },
  };
  const { Configuração, Definição } = whole.rest;
  /** What `status` still shows. */
  const shown: Partial<Record<keyof typeof failing, readonly Block[]>> = {
    "configuration-view.view": [facts("Instalação", { Definição })],
    "definition-status.status": [facts("Instalação", { Configuração })],
  };
  test.for(readings.filter(({ name }) => name === "status"))(
    "status, without $reading",
    async ({ reading, context }) => {
      const { logged, views } = installation();
      const { view } = await views(failing[reading]).status();
      const rest = shown[reading] ?? [facts("Instalação", whole.rest)];
      const begin = reading === "slot-occupation.read" ? facts(null, start) : whole.start;
      const blocks = [begin, ...rest, unavailable(context)];
      expect(view).toEqual({ complete: false, blocks });
      // There are three lists of Works.
      const times = reading === "work-situation.list" ? 3 : 1;
      expect(logged).toEqual(Array.from({ length: times }, () => inLog(reading)));
    },
  );

  /** In the status, what waits for a person is at the end, and with it who did not answer. */
  const warned = (name: keyof Views, blocks: readonly Block[]) =>
    name === "status" ? [...blocks, unavailable()] : [unavailable(), ...blocks];

  test.for(names)("%s, without the time zone, in UTC", async (name) => {
    const { logged, views } = installation();
    const { view: whole } = await ask(views(), name);
    const { view } = await ask(views(failing["time-zone.current"]), name);
    expect(view).toEqual({
      complete: false,
      blocks: warned(name, unsure(inUtc(whole.blocks))),
    });
    expect(logged).toEqual([inLog("time-zone.current")]);
  });

  test.for(names)("%s, without who the Installation is, as if the Controller ran", async (name) => {
    const { installationView, logged, views } = installation();
    const { view: whole } = await ask(views(), name);
    installationView.controller = { state: "stopped", end: null, at: null };
    const { view } = await ask(views(failing["installation-view.view"]), name);
    const rest = name === "status" ? [facts(null, slots), ...whole.blocks.slice(1)] : whole.blocks;
    expect(view).toEqual({ complete: false, blocks: warned(name, unsure(rest)) });
    expect(logged).toEqual([inLog("installation-view.view")]);
  });

  test("without anything, it warns once of each context", async () => {
    const { logged, views } = installation();
    const { view } = await views(Object.assign({}, ...Object.values(failing))).status();
    const contexts = [
      "Administração",
      "Definição",
      "Recursos",
      "Execução",
      "Engenharia",
      "Condução",
    ];
    const blocks = contexts.map(unavailable);
    expect(view).toEqual({ complete: false, blocks });
    const ofStatus = own.status.map(([reading]) => reading);
    const lists = ["work-situation.list", "work-situation.list"];
    const all = ["installation-view.view", "time-zone.current", ...ofStatus, ...lists];
    expect(logged).toEqual(all.map(inLog));
  });
});

test("before the first Configuration, the instants are in UTC", async () => {
  const { timeZone, views } = installation();
  timeZone.values = null;
  const { view } = await views().status();
  expect(view.complete).toBe(true);
  expect(view.blocks[0]).toEqual(
    facts(null, {
      Release: "0.1.0",
      Controlador: "rodando desde 2026-12-26 01:12 UTC",
      Vagas: "0 de 1",
    }),
  );
});

test("a defect in the view goes to who asked for it", async () => {
  const { timeZone, views } = installation();
  timeZone.values = { timeZone: "Brasilia" };
  await expect(views().status()).rejects.toThrow("time zone");
});
