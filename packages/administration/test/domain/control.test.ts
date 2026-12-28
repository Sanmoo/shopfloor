import { expect, test } from "vitest";
import type { Act } from "../../src/api/operating-condition.ts";
import {
  askToStop,
  isChange,
  isWithheld,
  startAt,
  type Control,
} from "../../src/domain/control.ts";

const never: Control = { stop: "running", startedAt: null, epoch: 1 };
const started: Control = { ...never, startedAt: "2026-12-24T10:00:00.000Z" };
const now = "2026-12-24T22:00:00.000Z";

test.each([
  ["running, and never started", never, "stopping", true],
  ["running", started, "stopping", true],
  ["stopping", { ...started, stop: "stopping" }, "stopping", false],
  ["confirmed", { ...started, stop: "confirmed" }, "confirmed", false],
] as const)("the signal of the host, while %s", (_name, control, stop, change) => {
  const after = askToStop(control);

  expect(after).toEqual({ ...control, stop });
  expect(isChange(control, after)).toBe(change);
});

test.each([
  ["running, and never started", never, false],
  ["running", started, false],
  ["stopping", { ...started, stop: "stopping" }, true],
  ["confirmed", { ...started, stop: "confirmed" }, true],
] as const)("the start of the Controller, after %s", (_name, control, change) => {
  const after = startAt(control, now);

  expect(after).toEqual({ stop: "running", startedAt: now, epoch: 1 });
  expect(isChange(control, after)).toBe(change);
});

test.each<[act: Act, inStop: boolean]>([
  ["observe", true],
  ["accept", true],
  ["finish", true],
  ["start", true],
  ["effect", true],
  ["notify", true],
  ["cease", false],
  ["preserve", false],
  ["reconcile", true],
  ["clean", true],
  ["apply-definition", true],
])("a stop withholds `%s`: %s", (act, inStop) => {
  expect(isWithheld(act, "running")).toBe(false);
  expect(isWithheld(act, "stopping")).toBe(inStop);
  expect(isWithheld(act, "confirmed")).toBe(inStop);
});
