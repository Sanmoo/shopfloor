import { recordsClosureContractTests } from "@factory/administration/api-test/records-closure";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { assert, expect, test } from "vitest";
import { confirmed } from "../../src/domain/events.ts";
import { finished } from "../finished.ts";
import { invocation, working } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor, startedExecutionFor } from "./execution.ts";

recordsClosureContractTests("real", async (t) => {
  const execution = await executionFor(t);
  const { definitionContent, module, restart, runs, recorded, damage } = execution;
  definitionContent.keep(sampleDefinition());
  const begin = async () => {
    await module().workRuns.implement(requestOf("r1", "u1"));
  };
  return {
    // It is asked with the Controller stopped.
    open: async () => (await restart()).recordsClosure,
    begin,
    async end() {
      module().start();
      await module().runControl.setLevel({ run: "r1", version: 1, level: "ended" });
      await recorded(() => {
        const { outcome, owed } = runs.find("r1")!;
        assert.equal(outcome, "ended");
        assert.isEmpty(owed);
      });
    },
    leaveUnpublished: null,
    async cannotRead() {
      await begin();
      damage("r1");
    },
  };
});

test("one item for each thing that is missing, and nothing about what was over before its record was damaged", async (t) => {
  const { module, runs, damage } = await startedExecutionFor(t);
  const { recordsClosure, safeStop } = module();
  const at = "2026-12-30T10:00:00.000Z";
  runs.update("r1", (run) => working(run));
  runs.update("r2", (run) => confirmed(finished(run, "concluded"), "engineering", 1));
  runs.create("r3", { ...runs.find("r2")!, request: requestOf("r3", "u3") });
  damage("r3");
  runs.create("r4", { ...runs.find("r1")!, request: requestOf("r4", "u4"), owed: [] });
  // Its process is gone, and only its accesses and its conversation are missing.
  runs.update("r4", (run) => ({ ...run, invocations: [invocation({ goneAt: at })] }));
  const agent = {
    subject: "Invocação i1",
    cause: "O processo do agente ainda não terminou.",
    action: "A Factory continua conferindo. Se demorar, encerre o processo na máquina.",
  };
  const open = (run: string) => ({
    subject: `Execução do processo ${run}`,
    cause: "Ainda não terminou.",
    action: "Inicie o Controlador e encerre o Trabalho.",
  });
  expect(await recordsClosure.check()).toEqual({
    kind: "pending",
    items: [
      open("r1"),
      agent,
      {
        subject: "Execução do processo r2",
        cause: "Falta avisar Condução.",
        action: "Inicie o Controlador.",
      },
      open("r4"),
      {
        subject: "Execução do processo r3",
        cause: "O registro da Execução do processo r3 não pode ser lido.",
        action: "Siga «Registro estragado», no guia de instalação.",
      },
    ],
  });

  for (const run of ["r1", "r4"])
    runs.update(run, (current) => ({
      ...finished({ ...current, invocations: [] }, "ended"),
      owed: [],
    }));
  runs.update("r2", (run) => confirmed(run, "steering", 1));
  damage("r2");
  expect(await safeStop.check()).toEqual({ kind: "confirmed" });
  expect(await recordsClosure.check()).toEqual({
    kind: "inconclusive",
    reason:
      "O registro da Execução do processo r3 não pode ser lido. Siga «Registro estragado», no guia de instalação.",
  });
});
