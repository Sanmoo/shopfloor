import { recordsClosureContractTests } from "@factory/administration/api-test/records-closure";
import { changesIn } from "../../src/adapters/records.ts";
import { engineeringFor, w1 } from "./engineering.ts";

recordsClosureContractTests("real", async (t) => {
  const { restart, module, register, damageChange, database, clock } = await engineeringFor(t);
  const end = async () => {
    await module().workUnits.end({ unit: w1, endedAt: "2026-12-26T12:00:00.000Z" });
  };
  return {
    open: async () => (await restart()).recordsClosure,
    begin: () => register(w1),
    end,
    async leaveUnpublished() {
      await register(w1);
      const versions = [{ tip: "c1", promotedAt: "2026-12-26T11:00:00.000Z" }];
      changesIn(database, clock).update(w1, (change) => ({ ...change, versions }));
      await end();
      return w1;
    },
    async cannotRead() {
      await register(w1);
      await end();
      damageChange(w1);
    },
  };
});
