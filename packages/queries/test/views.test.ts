import { describe, expect, test } from "vitest";
import { viewsContractTests, viewsStandIn } from "../api-test/views.ts";
import type { Block, Listed, View } from "../src/api/types.ts";
import type { Views } from "../src/api/views.ts";
import { c1, cause, facts, failing, installation, note, table, unavailable } from "./queries.ts";

/** What each view reads, besides what all of them do. `status` reads two contexts. */
const own = {
  definition: "definition-status.status",
  definitionHistory: "definition-status.history",
  configuration: "configuration-view.view",
  configurationHistory: "configuration-view.revisions",
  quota: "provider-usage.view",
} as const satisfies Record<Exclude<keyof Views, "status">, string>;
const ofOneContext = Object.keys(own) as (keyof typeof own)[];
const names = ["status", ...ofOneContext] as const;
const ask = (views: Views, name: keyof Views): Promise<Listed> =>
  name === "definitionHistory" ? views[name]({ limit: 50 }) : views[name]();

viewsContractTests("stand-in", async () => {
  const showing = (view: View) => () => {
    const views = viewsStandIn();
    for (const name of names) views.shown[name] = view;
    return views;
  };
  return {
    whole: showing({ complete: true, blocks: [note("one")] }),
    broken: showing({ complete: false, blocks: [unavailable()] }),
  };
});

viewsContractTests("real", async () => {
  const { views } = installation();
  const { providerUsage } = failing["provider-usage.view"];
  const { configurationView } = failing["configuration-view.view"];
  const withoutDefinition = views(failing["definition-status.status"]);
  return {
    whole: () => views(),
    // `status` reads both contexts: only one of them does not answer.
    broken: () => ({
      ...views({ providerUsage, configurationView }),
      definition: () => withoutDefinition.definition(),
      definitionHistory: (request) => withoutDefinition.definitionHistory(request),
    }),
  };
});

describe("a reading that does not answer is told in its place, and never seems to be empty", () => {
  const inLog = (name: string) => ({ code: "reading-failed", function: name, error: cause });
  const inUtc = (blocks: readonly Block[]) =>
    JSON.parse(
      JSON.stringify(blocks)
        .replaceAll("2026-12-25 22:12 -03:00", "2026-12-26 01:12 UTC")
        .replaceAll("2026-12-26 07:00 -03:00", "2026-12-26 10:00 UTC"),
    ) as Block[];
  const start = facts(null, {
    Release: "0.1.0",
    Controlador: "rodando desde 2026-12-25 22:12 -03:00",
  });

  test.for(ofOneContext)("%s, without its own", async (name) => {
    const { logged, views } = installation();
    const { view } = await ask(views(failing[own[name]]), name);
    const context = name.startsWith("definition") ? "Definição" : "Administração";
    expect(view).toEqual({ complete: false, blocks: [unavailable(context)] });
    expect(logged).toEqual([inLog(own[name])]);
  });

  test.for([
    {
      name: "definition-status.status",
      context: "Definição",
      rest: { Configuração: "revisão 2" },
    },
    {
      name: "configuration-view.view",
      context: "Administração",
      rest: { Definição: `acme/factory-definition@${c1}, desde 2026-12-26 07:00 -03:00` },
    },
  ] as const)("status, without $name", async ({ name, context, rest }) => {
    const { logged, views } = installation();
    const { view } = await views(failing[name]).status();
    // It does not say that nothing waits.
    const waiting = table("Espera uma pessoa", ["O quê", "Situação", "Desde"], []);
    const blocks = [start, waiting, unavailable(context), facts("Instalação", rest)];
    expect(view).toEqual({ complete: false, blocks });
    expect(logged).toEqual([inLog(name)]);
  });

  test.for(names)("%s, without the time zone, in UTC", async (name) => {
    const { logged, views } = installation();
    const { view: whole } = await ask(views(), name);
    const { view } = await ask(views(failing["time-zone.current"]), name);
    expect(view).toEqual({ complete: false, blocks: [unavailable(), ...inUtc(whole.blocks)] });
    expect(logged).toEqual([inLog("time-zone.current")]);
  });

  test.for(names)("%s, without who the Installation is, as if the Controller ran", async (name) => {
    const { installationView, logged, views } = installation();
    const { view: whole } = await ask(views(), name);
    installationView.controller = { state: "stopped", end: null, at: null };
    const { view } = await ask(views(failing["installation-view.view"]), name);
    const rest = whole.blocks.slice(name === "status" ? 1 : 0);
    expect(view).toEqual({ complete: false, blocks: [unavailable(), ...rest] });
    expect(logged).toEqual([inLog("installation-view.view")]);
  });

  test("without anything, it warns once of each context", async () => {
    const { logged, views } = installation();
    const { view } = await views(Object.assign({}, ...Object.values(failing))).status();
    const waiting = table("Espera uma pessoa", ["O quê", "Situação", "Desde"], []);
    const blocks = [unavailable(), waiting, unavailable("Definição")];
    expect(view).toEqual({ complete: false, blocks });
    const readings = [
      "installation-view.view",
      "time-zone.current",
      "configuration-view.view",
      "definition-status.status",
    ];
    expect(logged).toEqual(readings.map(inLog));
  });
});

test("before the first Configuration, the instants are in UTC", async () => {
  const { timeZone, views } = installation();
  timeZone.values = null;
  const { view } = await views().status();
  expect(view.complete).toBe(true);
  expect(view.blocks[0]).toEqual(
    facts(null, { Release: "0.1.0", Controlador: "rodando desde 2026-12-26 01:12 UTC" }),
  );
});

test("a defect in the view goes to who asked for it", async () => {
  const { timeZone, views } = installation();
  timeZone.values = { timeZone: "Brasilia" };
  await expect(views().status()).rejects.toThrow("time zone");
});
