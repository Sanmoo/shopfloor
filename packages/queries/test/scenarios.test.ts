import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleUnit } from "@factory/steering/api-test/work-situation";
import { expect, test } from "vitest";
import { facts, installation, stopped } from "./queries.ts";

test("another time zone: the next view uses it, and what another context wrote stays", async () => {
  const { installationView, timeZone, views } = installation();
  const reason = "sem resposta até 2026-12-26 10:00 UTC";
  installationView.controller = {
    state: "stopping",
    since: "2026-12-26T10:00:00.000Z",
    waiting: [{ participant: "resources", answer: "inconclusive", items: [], reason }],
  };
  const shown = async () => (await views().status()).view.blocks;
  const startAt = (instant: string) =>
    facts(null, { Release: "0.1.0", Controlador: `parando desde ${instant}`, Vagas: "0 de 1" });

  const before = await shown();
  timeZone.values = { timeZone: "UTC" };
  const after = await shown();
  expect(before[0]).toEqual(startAt("2026-12-26 07:00 -03:00"));
  expect(after[0]).toEqual(startAt("2026-12-26 10:00 UTC"));
  expect(JSON.stringify(after[1])).toContain(reason);
  // The last one says since when the Definition is applied.
  expect(after.slice(1, -1)).toEqual(before.slice(1, -1));
});

test("the Controller is stopped: the pull request goes with when it was read", async () => {
  const { changeSituation, installationView, views } = installation();
  changeSituation.kept.set(sampleUnit, sampleChange({ readAt: "2026-12-26T11:59:00.000Z" }));
  installationView.controller = {
    state: "stopped",
    end: "confirmed",
    at: "2026-12-26T12:00:00.000Z",
  };
  const answer = await views().work({ unit: sampleUnit });
  if (answer.kind !== "read") throw new Error(answer.text);
  const [first, start] = answer.view.blocks;
  expect(first).toEqual(stopped);
  const read = "#7, aberto, lido em 2026-12-26 08:59 -03:00";
  expect(JSON.stringify(start)).toContain(`"PR","value":{"text":"${read}"`);
});
