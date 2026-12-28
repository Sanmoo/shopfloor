import { describe, expect, test } from "vitest";
import { viewsContractTests, viewsStandIn } from "../api-test/views.ts";
import type { Block, View } from "../src/api/types.ts";
import type { Views } from "../src/api/views.ts";
import { cause, facts, failing, installation, note, unavailable } from "./queries.ts";

/** What each view reads, besides what all of them do. */
const own = {
  status: "configuration-view.view",
  configuration: "configuration-view.view",
  configurationHistory: "configuration-view.revisions",
  quota: "provider-usage.view",
} as const satisfies Record<keyof Views, string>;
const names = Object.keys(own) as (keyof Views)[];

viewsContractTests("stand-in", async () => {
  const showing = (view: View) => () => {
    const views = viewsStandIn();
    for (const name of names) views.shown[name] = view;
    return views;
  };
  return {
    whole: showing({ complete: true, blocks: [note("one")] }),
    broken: showing({ complete: false, blocks: [unavailable] }),
  };
});

viewsContractTests("real", async () => {
  const { views } = installation();
  const { providerUsage } = failing["provider-usage.view"];
  const { configurationView } = failing["configuration-view.view"];
  return { whole: () => views(), broken: () => views({ providerUsage, configurationView }) };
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

  test.for(names)("%s, without its own", async (name) => {
    const { logged, views } = installation();
    const { view } = await views(failing[own[name]])[name]();
    const blocks = name === "status" ? [start, unavailable] : [unavailable];
    expect(view).toEqual({ complete: false, blocks });
    expect(logged).toEqual([inLog(own[name])]);
  });

  test.for(names)("%s, without the time zone, in UTC", async (name) => {
    const { logged, views } = installation();
    const { view: whole } = await views()[name]();
    const { view } = await views(failing["time-zone.current"])[name]();
    expect(view).toEqual({ complete: false, blocks: [unavailable, ...inUtc(whole.blocks)] });
    expect(logged).toEqual([inLog("time-zone.current")]);
  });

  test.for(names)("%s, without who the Installation is, as if the Controller ran", async (name) => {
    const { installationView, logged, views } = installation();
    const { view: whole } = await views()[name]();
    installationView.controller = { state: "stopped", end: null, at: null };
    const { view } = await views(failing["installation-view.view"])[name]();
    const rest = whole.blocks.slice(name === "status" ? 1 : 0);
    expect(view).toEqual({ complete: false, blocks: [unavailable, ...rest] });
    expect(logged).toEqual([inLog("installation-view.view")]);
  });

  test("without anything, it warns once", async () => {
    const { logged, views } = installation();
    const { view } = await views(Object.assign({}, ...Object.values(failing))).status();
    expect(view).toEqual({ complete: false, blocks: [unavailable] });
    expect(logged).toEqual(["installation-view.view", "time-zone.current", own.status].map(inLog));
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
