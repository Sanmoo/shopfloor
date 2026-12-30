import { expect, test } from "vitest";
import { facts, installation } from "./queries.ts";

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
