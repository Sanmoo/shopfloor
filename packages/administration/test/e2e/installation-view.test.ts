import { vi } from "vitest";
import {
  installationViewContractTests,
  installationViewStandIn,
} from "../../api-test/installation-view.ts";
import { administrationFor } from "./administration.ts";

const items = [{ subject: "Sandbox S3", cause: "não terminou", action: "espere" }];

installationViewContractTests("stand-in", async () => {
  const view = installationViewStandIn();
  const since = "2026-12-24T22:00:00.000Z";
  const states = {
    running: { state: "running", since: "2026-12-24T10:00:00.000Z" },
    stopping: {
      state: "stopping",
      since,
      waiting: [
        { participant: "execution", answer: "not-asked", items: [], reason: null },
        { participant: "resources", answer: "pending", items, reason: null },
      ],
    },
    confirmed: { state: "stopping", since, waiting: [] },
  } as const;
  const ends = {
    running: { state: "stopped", end: "crash", at: null },
    stopping: { state: "stopped", end: "crash", at: null },
    confirmed: { state: "stopped", end: "confirmed", at: "2026-12-24T22:05:00.000Z" },
  } as const;
  let end: (typeof ends)[keyof typeof ends] | undefined;
  return {
    async run(until) {
      view.controller = states[until];
      end = ends[until];
      return view;
    },
    async cli() {
      if (end) view.controller = end;
      return view;
    },
    close: async () => void (view.closedAt = "2026-12-24T23:00:00.000Z"),
  };
});

installationViewContractTests("real", async (t) => {
  const { clock, changes, stops, restart } = await administrationFor(t);
  return {
    async run(until) {
      const module = await restart();
      module.start();
      if (until === "running") return module.installationView;

      const telling = vi.spyOn(changes.execution, "changed").mockRejectedValue(new Error("broken"));
      stops.resources.answer = { kind: "pending", items };
      clock.set("2026-12-24T22:00:00.000Z");
      module.stopRequested();
      await clock.advance(2000);
      if (until === "stopping") return module.installationView;

      telling.mockRestore();
      stops.resources.answer = { kind: "confirmed" };
      // In one round Execution is told, and in the next one it is asked.
      clock.set("2026-12-24T22:04:56.000Z");
      await clock.advance(4000);
      return module.installationView;
    },
    cli: async () => (await restart("cli")).installationView,
    async close() {
      clock.set("2026-12-24T23:00:00.000Z");
      const { installationControl } = await restart("cli");
      await installationControl.closeRecords({ command: { id: "1-1", author: "ops" } });
    },
  };
});
