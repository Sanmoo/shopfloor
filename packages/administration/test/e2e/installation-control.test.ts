import {
  installationControlContractTests,
  installationControlStandIn,
} from "../../api-test/installation-control.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

installationControlContractTests("stand-in", async () => {
  const control = installationControlStandIn();
  return {
    async open(mode) {
      Object.assign(control, { mode, isStopping: false });
      return control;
    },
    stoppingSince: async () => (control.isStopping ? "2026-12-24T22:00:00.000Z" : null),
    later: () => {},
    useElsewhere: async ({ id }) => void control.elsewhere.add(id),
  };
});

installationControlContractTests("real", async (t) => {
  const { clock, module, write, restart } = await administrationFor(t);
  return {
    open: async (mode) => (await restart(mode)).installationControl,
    async stoppingSince() {
      const { kind } = await module().operatingCondition.check({ act: "start" });
      const { controller } = await module().installationView.view();
      return kind === "withheld" && controller.state === "stopping" ? controller.since : null;
    },
    later: () => clock.set("2026-12-24T23:00:00.000Z"),
    async useElsewhere(command) {
      await write(example);
      await module().configurationApplication.apply({ command });
    },
  };
});
