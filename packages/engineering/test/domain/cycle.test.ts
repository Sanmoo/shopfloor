import { expect, test } from "vitest";
import {
  afterFirst,
  type Asked,
  begun,
  ceilingOf,
  concluded,
  type Cycle,
  divided,
  type Followed,
  nextCycle,
  noCycle,
  type Reading,
  requestsFor,
} from "../../src/domain/cycle.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const ten = at("10:00:00");
const one = (repository: string, number = 1): Followed => ({
  unit: `${repository}-${number}`,
  node: `PR_${repository}_${number}`,
  repository,
});
const many = (count: number, repositories: number) =>
  Array.from({ length: count }, (_, index) => one(`r${index % repositories}`, index));
const nodesOf = (groups: readonly (readonly Followed[])[]) =>
  groups.map((group) => group.map(({ node }) => node));

const since = { ...noCycle, startedAt: ten };
const until = (retryAt: string, failures = 1) => ({ failures, retryAt });
test.for<[what: string, Cycle, cadence: number, now: string, next: string | null]>([
  ["the first one", noCycle, 60, ten, null],
  ["the cadence did not go by", since, 60, at("10:00:59"), at("10:01:00")],
  ["it did", since, 60, at("10:01:00"), null],
  ["the team asks for another cadence", since, 900, at("10:01:00"), at("10:15:00")],
  [
    "nothing came in the last one",
    { ...since, trouble: until(at("10:08:00")) },
    60,
    at("10:07:00"),
    at("10:08:00"),
  ],
  [
    "the time to wait is shorter than the cadence",
    { ...since, trouble: until(at("10:01:00")) },
    900,
    at("10:02:00"),
    at("10:15:00"),
  ],
  [
    "the clock went back before the last one",
    { ...since, trouble: until(at("10:08:00")) },
    60,
    at("09:59:59"),
    null,
  ],
])("when the next one starts: %s", ([, cycle, cadence, now, next]) => {
  expect(nextCycle(cycle, cadence, now)).toBe(next);
});

test("a cycle that begins does not wait for an instant of before, and knows what failed", () => {
  const apart = { a: until(at("10:30:00")) };
  const division = until(at("10:20:00"), 3);
  const before = { startedAt: ten, trouble: until(at("10:08:00"), 4), apart, division };
  expect(begun(before, at("10:08:00"))).toEqual({
    startedAt: at("10:08:00"),
    trouble: until(at("10:08:00"), 4),
    apart,
    division,
  });
  expect(begun(before, at("09:00:00"))).toEqual({
    startedAt: at("09:00:00"),
    trouble: until(at("09:00:00"), 4),
    apart: { a: until(at("09:00:00")) },
    division: until(at("09:00:00"), 3),
  });
  expect(begun(noCycle, ten)).toEqual({ ...noCycle, startedAt: ten });
});

test.for([
  [0, []],
  [1, [1]],
  [25, [25]],
  [26, [25, 1]],
  [50, [25, 25]],
  [500, Array(20).fill(25)],
])("%s pull requests go in requests of %j", ([count, sizes]) => {
  const all = many(count as number, 7);
  const requests = requestsFor(all, {}, ten);
  expect(requests.map(({ length }) => length)).toEqual(sizes);
  expect(requests.flat()).toEqual(all);
});

test("what goes apart has a request of its own, when its time comes", () => {
  const all = [one("a"), one("b"), one("b", 2), one("c", 1), one("c", 2)];
  const apart = { b: until(at("10:02:00")), PR_c_2: until(at("10:04:00")) };
  const together = ["PR_a_1", "PR_c_1"];
  const ofB = ["PR_b_1", "PR_b_2"];
  const requestsAt = (now: string) => nodesOf(requestsFor(all, apart, now));
  expect(requestsAt(at("10:01:00"))).toEqual([together]);
  expect(requestsAt(at("10:02:00"))).toEqual([together, ofB]);
  expect(requestsAt(at("10:04:00"))).toEqual([together, ofB, ["PR_c_2"]]);
});

test("a request is divided by the repositories or, with only one, by the pull requests", () => {
  const [a, b, c] = [one("a"), one("b"), one("b", 2)];
  expect(divided([a, b, c])).toEqual([[a], [b, c]]);
  expect(divided([b, c])).toEqual([[b], [c]]);
  expect(divided([a])).toEqual([]);
});

const [a, b, b2] = [one("a"), one("b"), one("b", 2)];
const all = [a, b, b2];
const read: Reading = { kind: "read" };
const failed: Reading = { kind: "failed", notBefore: null };
const notDone: Reading = { kind: "not-done", notBefore: null };
const limited: Reading = { kind: "limited", until: at("10:20:00") };
const answers = (...asked: readonly [readonly Followed[], Reading][]): Asked[] =>
  asked.map(([group, reading]) => ({ group, reading }));

test("what failed whole is divided, and if the next ones fail too, less and less often: until then it blames nobody", () => {
  const first = answers([all, failed], [[a], failed], [[b], read]);
  const [whole, ...known] = first;
  const parts = [[a], [b, b2]];
  const cycle = { ...noCycle, startedAt: ten };
  expect(afterFirst(cycle, first)).toEqual({ known, parts, division: until(at("10:01:00")) });
  const division = until(ten, 1);
  const again = { known, parts, division: until(at("10:02:00"), 2) };
  expect(afterFirst({ ...cycle, division }, first)).toEqual(again);

  const later = { ...cycle, division: until(at("10:00:01"), 4) };
  const unblamed = { ...whole, reading: notDone };
  const waits = { known: [...known, unblamed], parts: [], division: later.division };
  expect(afterFirst(later, first)).toEqual(waits);
  expect(afterFirst(later, known)).toEqual({ known, parts: [], division: null });
});

type Case = {
  readonly what: string;
  readonly before?: Partial<Cycle>;
  readonly asked: readonly Asked[];
  readonly after: Partial<Cycle>;
};
const known = { b: until(ten, 2) };
test.for<Case>([
  { what: "everything came", asked: answers([all, read]), after: {} },
  {
    what: "everything came, after failures",
    before: { trouble: until(ten, 3), apart: { b: until(ten), PR_a_1: until(ten) } },
    asked: answers([all, read]),
    after: {},
  },
  {
    what: "nothing came",
    asked: answers([[a], failed], [[b, b2], failed]),
    after: { trouble: until(at("10:01:00")) },
  },
  {
    what: "nothing came, once more: what was apart stays as it is",
    before: { trouble: until(ten, 3), apart: known },
    asked: answers([[a], notDone], [[b, b2], failed]),
    after: { trouble: until(at("10:08:00"), 4), apart: known },
  },
  {
    what: "nothing came, and GitHub asks for more time than the series",
    asked: answers([[a], { kind: "failed", notBefore: at("10:05:00") }]),
    after: { trouble: until(at("10:05:00")) },
  },
  {
    what: "nothing came, and the limit of use is over",
    asked: answers([[a], failed], [[b, b2], limited]),
    after: { trouble: until(at("10:20:00")) },
  },
  {
    what: "only the limit of use: it is not a failure",
    before: { trouble: until(ten, 3) },
    asked: answers([all, limited]),
    after: { trouble: until(at("10:20:00"), 3) },
  },
  {
    what: "two windows of the limit: the last one to open",
    asked: answers([[a], limited], [[b, b2], { kind: "limited", until: at("10:10:00") }]),
    after: { trouble: until(at("10:20:00"), 0) },
  },
  {
    what: "the limit of use was over in the middle",
    before: { trouble: until(ten, 3) },
    asked: answers([[a], read], [[b, b2], limited]),
    after: { trouble: until(at("10:20:00"), 0) },
  },
  {
    what: "the limit ends before the cadence",
    asked: answers([all, { kind: "limited", until: at("10:00:10") }]),
    after: { trouble: until(at("10:00:10"), 0) },
  },
  {
    what: "a repository fails, and the others do not",
    asked: answers([[a], read], [[b, b2], failed]),
    after: { apart: { b: until(at("10:01:00")) } },
  },
  {
    what: "the same one fails again",
    before: { apart: known },
    asked: answers([[a], read], [[b, b2], failed]),
    after: { apart: { b: until(at("10:04:00"), 3) } },
  },
  {
    what: "a pull request fails, and the others of the repository do not",
    asked: answers([[b], read], [[b2], failed]),
    after: { apart: { PR_b_2: until(at("10:01:00")) } },
  },
  {
    what: "one fails, and GitHub asks for more time than the series",
    asked: answers([[b], read], [[b2], { kind: "failed", notBefore: at("10:05:00") }]),
    after: { apart: { PR_b_2: until(at("10:05:00")) } },
  },
  {
    what: "the limit of use was over before the one that goes apart",
    before: { apart: known },
    asked: answers([[a], read], [[b, b2], limited]),
    after: { trouble: until(at("10:20:00"), 0), apart: known },
  },
  {
    what: "nothing even left for one of them",
    asked: answers([[a], read], [[b, b2], notDone]),
    after: {},
  },
  {
    what: "its time did not come",
    before: { apart: { b: until(at("10:30:00"), 5) } },
    asked: answers([[a], read]),
    after: { apart: { b: until(at("10:30:00"), 5) } },
  },
  {
    what: "nobody follows it any more",
    before: { apart: { gone: until(at("10:30:00"), 5) } },
    asked: answers([all, read]),
    after: {},
  },
])("how a cycle ends: $what", ({ before, asked, after }) => {
  const cycle = { ...noCycle, ...before, startedAt: ten };
  expect(concluded(cycle, all, asked)).toEqual({ ...noCycle, startedAt: ten, ...after });
});

test.for([
  [1, 1, 120],
  [3, 1, 120],
  [17, 6, 120],
  [18, 6, 240],
  [17, 7, 240],
  [50, 25, 240],
  [51, 25, null],
  [50, 26, null],
  [500, 50, null],
])("%s pull requests in %s repositories: %s points in an hour", ([count, repositories, points]) => {
  expect(ceilingOf(many(count!, repositories!))).toBe(points);
});
