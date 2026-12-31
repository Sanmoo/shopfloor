import { expect, test } from "vitest";
import type { Process, Step } from "../../src/domain/process.ts";
import { firstProgress, follow } from "../../src/domain/run.ts";
import { occurrence, publication, resultWith } from "../invocation.ts";

const at = "2026-12-30T10:00:00.000Z";
const processOf = (implement: readonly Step[]): Process => ({
  description: "Um processo.",
  limits: { minutes: 180, costMicroUsd: 20_000_000 },
  entries: { implement },
});

const field = { from: "result", step: "build", field: "title" } as const;
const publish = {
  kind: "publish",
  title: field,
  body: field,
  show: [],
  limits: { attempts: 3 },
} as const;

test("a process that only ends has its end in the first record", () => {
  const end: Step = { kind: "end", name: "done", outcome: "complete", show: [] };
  const choose: Step = { kind: "choose", name: "next", cases: [], otherwise: { steps: [end] } };
  expect(firstProgress(processOf([choose]), at)).toEqual({
    occurrences: [],
    decisions: [{ position: "0", case: "otherwise" }],
    end: { position: "0/otherwise/0", outcome: "complete", show: [] },
    stops: [],
  });
});

test("a publication has the limit of its attempts, and none of an agent", () => {
  expect(firstProgress(processOf([publish]), at).occurrences).toMatchObject([
    {
      step: "publish",
      limits: { attempts: 3, minutes: null, costMicroUsd: null },
      publication: { version: null },
    },
  ]);
});

test("two agents worked, and it publishes twice: the last version, and the end shows what was published last", () => {
  const end = { kind: "end", name: "done", outcome: "complete", show: [] } as const;
  const nothing = { due: [], decisions: [], end: null, withoutValue: null };
  const worked = [
    occurrence({ result: { ...resultWith(true), version: "c1" } }),
    occurrence({ position: "1", step: "review", result: resultWith(true) }),
  ];
  const known = { occurrences: worked, decisions: [], end: null, stops: [] };
  const due = follow(known, { ...nothing, due: [{ position: "2", step: publish }] }, at);
  expect(due.occurrences.at(-1)).toMatchObject({ position: "2", publication: { version: "c2" } });

  const show = [{ kind: "alerts", alerts: ["The last one."] }] as const;
  const published = [publication(), publication({ show })].map((each, index) =>
    occurrence({ position: `${index + 2}`, step: "publish", publication: each }),
  );
  const over = follow(
    { ...known, occurrences: [...worked, ...published] },
    { ...nothing, end: { position: "4", step: end } },
    at,
  );
  expect(over.end).toEqual({ position: "4", outcome: "complete", show });
});

test("a process without activity nor end is a defect: the run would wait forever", () => {
  expect(() => firstProgress(processOf([]), at)).toThrow("before its first activity");
});
