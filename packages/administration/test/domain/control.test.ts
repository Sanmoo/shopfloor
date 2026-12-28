import { expect, test } from "vitest";
import type { Act } from "../../src/api/operating-condition.ts";
import {
  askToStop,
  confirmStop,
  isChange,
  isWithheld,
  startAt,
  type Control,
} from "../../src/domain/control.ts";

const none = { stopChange: null, stoppingAt: null, confirmedAt: null };
const never: Control = { stop: "running", ...none, startedAt: null, epoch: 1 };
const started: Control = { ...never, startedAt: "2026-12-24T10:00:00.000Z" };
const stopping: Control = {
  ...started,
  stop: "stopping",
  stopChange: 7,
  stoppingAt: "2026-12-24T22:00:00.000Z",
};
const confirmed: Control = {
  ...stopping,
  stop: "confirmed",
  confirmedAt: "2026-12-24T22:00:16.000Z",
};
const now = "2026-12-24T23:00:00.000Z";

test.each([
  ["running, and never started", never],
  ["running", started],
])("who is asked to stop, while %s", (_name, control) => {
  const after = askToStop(control, 8, now);

  expect(after).toEqual({ ...control, stop: "stopping", stopChange: 8, stoppingAt: now });
  expect(isChange(control, after)).toBe(true);
});

test.each([
  ["stopping", stopping],
  ["confirmed", confirmed],
])("who is asked to stop again, while %s", (_name, control) => {
  const after = askToStop(control, 8, now);

  expect(after).toEqual(control);
  expect(isChange(control, after)).toBe(false);
});

test("every module confirms", () => {
  expect(confirmStop(stopping, "2026-12-24T22:00:16.000Z")).toEqual(confirmed);
});

test.each([
  ["running, and never started", never, false],
  ["running", started, false],
  ["stopping", stopping, true],
  ["confirmed", confirmed, true],
] as const)("the start of the Controller, after %s", (_name, control, change) => {
  const after = startAt(control, now);

  expect(after).toEqual({ stop: "running", ...none, startedAt: now, epoch: 1 });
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
