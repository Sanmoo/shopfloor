import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  installationControlContractTests,
  installationControlStandIn,
} from "../../api-test/installation-control.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

const items = [{ subject: "Execução do processo E1", cause: "não terminou", action: "espere" }];
const reason = "o registro não pode ser lido";
/** What `execution` and `resources` answer. */
const modules = {
  pending: [
    { kind: "pending", items },
    { kind: "inconclusive", reason },
  ],
  unpublished: [
    { kind: "nothing-pending", unpublished: ["W2"] },
    { kind: "nothing-pending", unpublished: [] },
  ],
} as const;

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
    closedAt: async () => control.closedAt,
    leaveMark: async (closedAt) => void (control.closedAt = closedAt),
    leave(what) {
      const isPending = what === "pending";
      control.unpublished = isPending ? [] : ["W2"];
      control.waiting = isPending
        ? [
            { participant: "execution", answer: "pending", items, reason: null },
            { participant: "resources", answer: "inconclusive", items: [], reason },
          ]
        : [];
    },
  };
});

installationControlContractTests("real", async (t) => {
  const { root, clock, closures, module, write, restart } = await administrationFor(t);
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
    closedAt: async () => (await module().installationView.view()).closedAt,
    async leaveMark(closedAt) {
      const born = { format: 1, release: "0.1.0", createdAt: "2026-12-24T08:00:00.000Z" };
      await writeFile(join(root, "records", "state.json"), JSON.stringify({ ...born, closedAt }));
    },
    leave(what) {
      [closures.execution.answer, closures.resources.answer] = modules[what];
    },
  };
});
