import { installationChangesContractTests } from "@factory/administration/api-test/installation-changes";
import { memoryDatabase } from "@factory/shared/sqlite";
import { steps } from "../../src/adapters/records.ts";
import { createSteering } from "../../src/module.ts";

installationChangesContractTests("real", async (t) => {
  const memory = memoryDatabase(steps);
  const create = () =>
    createSteering({ directory: "", off: [] }, { openDatabase: () => memory.open() });
  let module = await create();
  t.onTestFinished(() => {
    module.close();
    memory.discard();
  });
  return {
    async open() {
      module.close();
      module = await create();
      return module.installationChanges;
    },
    owing: null,
  };
});
