import { assert, vi } from "vitest";
import { stopActsContractTests, stopActsStandIn } from "../../api-test/stop-acts.ts";
import { occurrenceAt } from "../../src/domain/cessation.ts";
import { finalOf } from "../../src/domain/finishing.ts";
import type { Run } from "../../src/domain/run.ts";
import { beginSaving, giveUpSaving } from "../../src/domain/saving.ts";
import { finished } from "../finished.ts";
import { invocation, occurrence, sandbox } from "../invocation.ts";
import { stopFor } from "../stops.ts";
import { startedExecutionFor } from "./execution.ts";

stopActsContractTests("stand-in", async () => {
  const acts = stopActsStandIn();
  for (const run of ["r1", "r2"]) acts.stopRun(run, []);
  return {
    open: async () => {
      acts.isStopping = false;
      return acts;
    },
    stop: async () => void (acts.isStopping = true),
    stopRun: async (run, causes) => acts.stopRun(run, causes),
    spend: async (run, spent) => void (acts.runs.get(run)!.spent = spent),
    limitsOf: async (run) => acts.runs.get(run)!.limits,
    stopsOf: async (run) =>
      [...acts.runs.get(run)!.stops].flatMap(([stop, causes]) =>
        causes.length > 0 ? [{ stop, causes }] : [],
      ),
    save: async (run) => acts.save(run),
    stopWithoutEpisode: async (run) => acts.stopRun(run, ["not-preserved"]),
    finish: async (run, outcome) => {
      const spent = { seconds: 60, costMicroUsd: 10_000, unknownMessages: 0 };
      acts.finals.set(run, { kind: "final", outcome, spent });
      return spent;
    },
    leave: async () => undefined,
  };
});

stopActsContractTests("real", async (t) => {
  const {
    runs,
    module,
    restart,
    stop,
    change: engineering,
    ...place
  } = await startedExecutionFor(t);
  const at = "2026-12-30T10:00:00.000Z";
  // The last agent of `r1` delivered, and nobody could look at what it left.
  const first = { unit: "u1", run: "r1", position: "0", attempt: 3 };
  await engineering.effectiveDeclaration({ ...first, request: 1 });
  await engineering.prepare({ ...first, sandbox: "sb1", mayModify: true });
  await place.sandboxes.offer("sb1");
  const over = invocation({
    turns: [{ from: at, to: at, markedAt: at }],
    end: { at, cause: "level" },
    goneAt: at,
    endedAt: at,
    commands: "stopped",
  });
  const change = (id: string, own: (run: Run) => Run) => runs.update(id, own);
  for (const id of ["r1", "r2"])
    change(id, (run) => ({
      ...run,
      allocation: "a1",
      sandbox: sandbox({ user: { position: "0", attempt: 3, mayModify: true } }),
      invocations: [over],
      occurrences: [
        occurrence({
          attempt: 3,
          delivery: { number: 1, output: {}, judgement: { kind: "not-preserved" } },
        }),
      ],
    }));
  const read = (id: string) => runs.find(id)!;
  let stops = 0;
  return {
    open: async () => (await restart()).stopActs,
    async stop() {
      await stop();
      await module().installationChanges.changed();
    },
    async stopRun(id, causes) {
      const stop = `p${++stops}`;
      change(id, (run) => stopFor(run, causes, { now: at, newId: () => stop }));
      return stop;
    },
    async spend(id, { minutes, costMicroUsd }) {
      const spent = { seconds: minutes * 60, costMicroUsd, unknownMessages: 0 };
      change(id, (run) => ({
        ...run,
        occurrences: [{ ...occurrenceAt(run, "0"), spent }],
      }));
    },
    async limitsOf(id) {
      const { attempts, minutes, costMicroUsd } = occurrenceAt(read(id), "0").limits;
      return { attempts, minutes: minutes!, costMicroUsd: costMicroUsd! };
    },
    stopsOf: async (id) =>
      read(id).stops.map(({ stop, causes }) => ({ stop, causes: causes.map(({ code }) => code) })),
    async save(id) {
      // With the loop, and the Installation still stopping.
      module().start();
      await place.advanceUntil(() => read(id).stops.length === 0);
    },
    async stopWithoutEpisode(id) {
      change(id, (run) =>
        giveUpSaving(beginSaving(run, true), { now: at, newId: () => "p-defect" }),
      );
      return "p-defect";
    },
    async finish(id, outcome) {
      change(id, (run) => finished(run, outcome));
      return finalOf(read(id))!.spent;
    },
    async leave(id) {
      const preserve = vi.spyOn(engineering, "preserve");
      const { unit } = read(id).request;
      module().start();
      await place.advanceUntil(() => read(id).sandbox === null);
      assert.isFalse(preserve.mock.calls.some(([request]) => request.unit === unit));
      assert.isNull(read(id).allocation);
      assert.isNull(read(id).retained);
    },
  };
});
