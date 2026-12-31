import { resourceChangesContractTests } from "@factory/resources/api-test/resource-changes";
import { w1 } from "./engineering.ts";
import { working } from "./working.ts";

resourceChangesContractTests("real", async (t) => {
  const place = await working(t);
  return {
    async open() {
      (await place.restart()).start();
      return place.module().resourceChanges;
    },
    owner: { type: "work", unit: w1 },
    cease: () => place.vanish("S1"),
    recorded: () => place.changeOf().occurrences.flatMap(({ losses }) => losses).length,
  };
});
