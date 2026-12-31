import { expect, test } from "vitest";
import type { Process, Step } from "../../src/domain/process.ts";
import { firstProgress } from "../../src/domain/run.ts";

const processOf = (implement: readonly Step[]): Process => ({
  description: "Um processo.",
  limits: { minutes: 180, costMicroUsd: 20_000_000 },
  entries: { implement },
});

test("a process that only ends has its end in the first record", () => {
  const end: Step = { kind: "end", name: "done", outcome: "complete", show: [] };
  const choose: Step = { kind: "choose", name: "next", cases: [], otherwise: { steps: [end] } };
  expect(firstProgress(processOf([choose]))).toEqual({
    occurrences: [],
    decisions: [{ position: "0", case: "otherwise" }],
    end: { position: "0/otherwise/0", outcome: "complete", show: [] },
    stops: [],
  });
});

test("a publication has the limit of its attempts, and none of an agent", () => {
  const field = { from: "result", step: "build", field: "title" } as const;
  const limits = { attempts: 3 };
  const publish: Step = { kind: "publish", title: field, body: field, show: [], limits };
  expect(firstProgress(processOf([publish])).occurrences).toMatchObject([
    { step: "publish", limits: { attempts: 3, minutes: null, costMicroUsd: null } },
  ]);
});

test("a process without activity nor end is a defect: the run would wait forever", () => {
  expect(() => firstProgress(processOf([]))).toThrow("before its first activity");
});
