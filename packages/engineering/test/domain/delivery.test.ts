import { expect, test } from "vitest";
import type { Loss, Occurrence, Point, SandboxCode } from "../../src/domain/change.ts";
import {
  begun,
  deliveryTo,
  filling,
  prepared,
  type StartedChange,
} from "../../src/domain/delivery.ts";

const change: StartedChange = {
  asked: { definition: "acme/factory-definition@1", target: "app", ticketSlug: "42", footer: "" },
  repository: "acme/app",
  base: "main",
  branch: "factory/42-9f3a1c2e",
  openPullRequestAs: "draft",
  environment: { from: "target" },
  identity: { number: 777, node: "R_777" },
  startCommit: "a1",
  versions: [],
  loose: [],
  occurrences: [],
  sandboxes: [],
  left: [],
  looks: [],
  episodes: [],
  debts: [],
  overRuns: [],
  endedAt: null,
};
const builder = { run: "r1", position: "0" };
const reviewer = { run: "r1", position: "1" };
const point = (commit: string, other: Partial<Point> = {}): Point => ({
  commit,
  isEmergency: false,
  refusal: null,
  ...other,
});
const open = (points: readonly Point[], other: Partial<Occurrence> = {}): Occurrence => ({
  ...builder,
  isOpen: true,
  mayModify: true,
  entry: "a1",
  points,
  losses: [],
  ...other,
});
const named = (...names: readonly string[]) => ({ total: names.length, names });
const loss = (other: Partial<Loss>): Loss => ({
  commits: [],
  sandbox: "S0",
  at: "2026-12-26T10:00:00.000Z",
  isDiscarded: false,
  isDataMissing: false,
  hasStash: false,
  nested: named(),
  ...other,
});
const inS1 = (commit: string, texts: readonly string[] = []): SandboxCode => ({
  kind: "prepared",
  isAccepted: false,
  sandbox: "S1",
  ...builder,
  commit,
  recovery: texts.map((text) => ({ code: "restored", text })),
});
const promotedAt = "2026-12-26T10:00:00.000Z";
const versions = [
  { tip: "v1", promotedAt },
  { tip: "v2", promotedAt },
];
const back = (commit: string) => `Your earlier work on this task is back, at commit ${commit}.`;

test.for<{
  when: string;
  has: Partial<StartedChange>;
  to?: { run: string; position: string; sandbox?: string };
  commit: string;
  isThere?: boolean;
  isOfAnother?: boolean;
  told?: readonly string[];
}>([
  { when: "nothing was done", has: {}, commit: "a1" },
  { when: "there are versions", has: { versions }, commit: "v2" },
  {
    when: "there is progress",
    has: { occurrences: [open([point("c1"), point("c2")])] },
    commit: "c2",
    told: [back("c2")],
  },
  {
    when: "there is progress above a version",
    has: { versions, occurrences: [open([point("c1")], { entry: "v2" })] },
    commit: "c1",
    told: [back("c1")],
  },
  {
    when: "the last point is where the occurrence began",
    has: { versions, occurrences: [open([point("c1"), point("v2")], { entry: "v2" })] },
    commit: "v2",
  },
  {
    when: "the progress is of another occurrence",
    has: { occurrences: [open([point("c1")])] },
    to: reviewer,
    commit: "a1",
  },
  {
    when: "the progress is of another run",
    has: { occurrences: [open([point("c1")])] },
    to: { ...builder, run: "r2" },
    commit: "a1",
  },
  {
    when: "the last point is an emergency",
    has: { occurrences: [open([point("c1"), point("e1", { isEmergency: true })])] },
    commit: "e1",
    told: [
      back("e1"),
      "The factory made the commit e1 with work you had not committed. Redo its content in commits of your own before you finish.",
    ],
  },
  {
    when: "a point was refused after a good one",
    has: { occurrences: [open([point("c2"), point("x1", { refusal: "unrelated-history" })])] },
    commit: "c2",
    told: [
      back("c2"),
      "These commits were refused, and they are not here: x1. The code is at commit c2. Their history does not start from the code you received.",
    ],
  },
  {
    when: "a point was refused, and none is good",
    has: {
      versions,
      occurrences: [open([point("x1", { refusal: "unrelated-history" })], { entry: "v2" })],
    },
    commit: "v2",
    told: [
      "These commits were refused, and they are not here: x1. The code is at commit v2. Their history does not start from the code you received.",
    ],
  },
  {
    when: "the activity may only read, and its commits were refused",
    has: {
      occurrences: [
        open(
          [
            point("x1", { refusal: "content-changed" }),
            point("x2", { refusal: "content-changed" }),
            point("x1", { refusal: "content-changed" }),
          ],
          { mayModify: false },
        ),
      ],
    },
    commit: "a1",
    told: [
      "These commits were refused, and they are not here: x1, x2. The code is at commit a1. This task may only read the code.",
    ],
  },
  {
    when: "something was lost",
    has: {
      occurrences: [
        open([], {
          losses: [
            loss({ hasStash: true, nested: named("libs/`x`\n"), isDataMissing: true }),
            loss({
              commits: [{ commit: "0123456789", subject: "x" }],
              nested: { total: 3, names: ["tmp", "libs/`x`\n"] },
            }),
          ],
        }),
      ],
    },
    commit: "a1",
    told: [
      "Your stash was not saved.",
      "The Git repository in `libs/x `, `tmp` and 1 more, inside the code, was not saved.",
      "These commits were lost: 0123456.",
      "Some of your earlier work was lost, and it is not known what.",
    ],
  },
  {
    when: "there is loose work, more than anybody reads",
    has: { loose: Array.from({ length: 22 }, (_, index) => `l${index}`) },
    commit: "a1",
    told: [
      `There is earlier work outside your branch, in ${Array.from({ length: 20 }, (_, index) => `refs/factory/loose/l${index}`).join(", ")} and 2 more. Use it if it helps.`,
    ],
  },
  {
    when: "the sandbox already has it, and there is a newer point",
    has: { occurrences: [open([point("c1")])], sandboxes: [inS1("a1", ["what was told"])] },
    commit: "a1",
    isThere: true,
    told: ["what was told"],
  },
  {
    when: "the sandbox was prepared for the occurrence before",
    has: { versions, loose: ["l1"], sandboxes: [inS1("a1", ["what was told"])] },
    to: reviewer,
    commit: "v2",
    isThere: true,
    isOfAnother: true,
  },
  {
    when: "another sandbox has it",
    has: { occurrences: [open([point("c1")])], sandboxes: [inS1("a1")] },
    to: { ...builder, sandbox: "S2" },
    commit: "c1",
    told: [back("c1")],
  },
  {
    when: "nobody knows whether the code arrived in the sandbox",
    has: { sandboxes: [{ kind: "filling", sandbox: "S1", command: "k1" }] },
    commit: "a1",
  },
])(
  "the commit to deliver, when $when",
  ({ has, to, commit, isThere = false, isOfAnother = false, told = [] }) => {
    const delivery = deliveryTo({ ...change, ...has }, { sandbox: "S1", ...(to ?? builder) });
    expect(delivery).toMatchObject({ commit, isThere, isOfAnother });
    expect(delivery.recovery.map(({ text }) => text)).toEqual(told);
  },
);

test("an occurrence keeps where it began, and what it may do, in every sandbox that it gets", () => {
  const delivery = { commit: "a1", recovery: [] };
  const first = prepared(change, { ...builder, sandbox: "S1", mayModify: true }, delivery);
  expect(first.occurrences).toEqual([open([])]);

  const again = { ...first, startCommit: "a1", versions };
  const second = prepared(again, { ...builder, sandbox: "S2", mayModify: true }, delivery);
  expect(second.occurrences).toEqual([open([])]);
  expect(second.sandboxes.map(({ sandbox }) => sandbox)).toEqual(["S1", "S2"]);

  const next = { ...second, startCommit: "a1" };
  const third = prepared(next, { ...reviewer, sandbox: "S1", mayModify: false }, delivery);
  expect(third.occurrences[0]).toEqual(open([], { isOpen: false }));
  expect(third.occurrences[1]).toEqual({ ...open([]), ...reviewer, mayModify: false, entry: "v2" });
  expect(third.sandboxes).toHaveLength(2);
});

test("when another occurrence begins, what the one before did, and is in no version, stays aside", () => {
  const to = { ...reviewer, sandbox: "S2", mayModify: true };
  const refused = point("x1", { refusal: "unrelated-history" });
  const next = (occurrence: Occurrence, other: Partial<StartedChange> = {}) =>
    begun({ ...change, versions, occurrences: [occurrence], ...other }, to);

  const left = next(open([point("v2"), point("c1"), refused]), { loose: ["l1"] });
  expect(left.loose).toEqual(["l1", "c1"]);
  expect(left.occurrences).toEqual([open([point("v2"), point("c1"), refused], { isOpen: false })]);
  expect(next(open([point("v2")])).loose).toEqual([]);
  expect(next(open([])).loose).toEqual([]);

  // Only once, and the same occurrence goes on.
  expect(begun(left, to)).toEqual(left);
  const same = { ...change, occurrences: [open([point("c1")])] };
  expect(begun(same, builder)).toEqual(same);
  // It would begin again, from what is current by then.
  expect(deliveryTo(left, { ...builder, sandbox: "S3" })).toMatchObject({ commit: "v2" });
});

test("a unit never starts at two commits", () => {
  const code = { sandbox: "S1", command: "k1" };
  expect(() => filling(change, "a2", code)).toThrow("already starts at a1");
  expect(filling({ ...change, startCommit: null }, "a2", code).startCommit).toBe("a2");
});
