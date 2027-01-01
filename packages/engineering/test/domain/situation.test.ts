import { expect, test } from "vitest";
import type { Change, Loss, Occurrence } from "../../src/domain/change.ts";
import { noPullRequest } from "../../src/domain/own-pull-request.ts";
import { changeNow } from "../../src/domain/situation.ts";

const at = "2026-12-26T10:00:00.000Z";
const c1 = { commit: "c1", subject: "make c1" };
const none = {
  commits: [],
  isDataMissing: false,
  hasStash: false,
  nested: { total: 0, names: [] },
};
const occurrence = {
  run: "r1",
  isOpen: false,
  mayModify: true,
  entry: "a1",
  points: [],
  losses: [],
};
const occurrenceWith = (position: string, other: Partial<Occurrence>): Occurrence => ({
  ...occurrence,
  position,
  ...other,
});
const situationOf = (other: Partial<Change>) =>
  changeNow(
    { versions: [], loose: [], occurrences: [], episodes: [], ...other } as Change,
    noPullRequest,
  );

const line = { at, lost: [], dataMissing: false };
const vanished = { code: "sandbox-vanished", text: "o ambiente sumiu" };
const discarded = { code: "discarded", text: "o time aceitou a perda" };
const stash = {
  ...line,
  cause: { code: "stash-lost", text: "o stash do Builder não foi guardado" },
};
const folder = {
  ...line,
  cause: {
    code: "nested-repository",
    text: "o repositório Git `web/`, dentro do código, não foi guardado",
  },
};

test.for<{ when: string; loss: Partial<Loss>; lines: readonly object[] }>([
  {
    when: "it is known what went with the sandbox",
    loss: { commits: [c1] },
    lines: [{ ...line, cause: vanished, lost: [c1] }],
  },
  {
    when: "nobody knows what went with it",
    loss: { isDataMissing: true },
    lines: [{ ...line, cause: vanished, dataMissing: true }],
  },
  {
    when: "a stash and a repository inside the code, and all the rest is kept",
    loss: { hasStash: true, nested: { total: 1, names: ["web/"] } },
    lines: [stash, folder],
  },
  {
    when: "the team gave all of it up",
    loss: {
      isDiscarded: true,
      commits: [c1],
      isDataMissing: true,
      hasStash: true,
      nested: { total: 1, names: ["web/"] },
    },
    lines: [{ ...line, cause: discarded, lost: [c1], dataMissing: true }, stash, folder],
  },
  {
    when: "the team gave it up, and all of it came in the end",
    loss: { isDiscarded: true },
    lines: [{ ...line, cause: discarded }],
  },
  { when: "all that went with the sandbox was found here", loss: {}, lines: [] },
])("one line for each cause of a loss: $when", ({ loss, lines }) => {
  const recorded = { ...none, sandbox: "S1", at, isDiscarded: false, ...loss };
  const occurrences = [occurrenceWith("0", { losses: [recorded] }), occurrenceWith("1", {})];
  expect(situationOf({ occurrences }).losses).toEqual(lines);
});

test("the names of the folders are of the agent: they come as code, in one line, and not all of them", () => {
  const textOf = (total: number, ...names: readonly string[]) => {
    const loss = { ...none, sandbox: "S1", at, isDiscarded: false, nested: { total, names } };
    const occurrences = [occurrenceWith("0", { losses: [loss] })];
    return situationOf({ occurrences }).losses.map(({ cause }) => cause.text);
  };
  expect(textOf(2, "a`\n@ana/", "b/")).toEqual([
    "os repositórios Git `a @ana/` e `b/`, dentro do código, não foram guardados",
  ]);
  const names = Array.from({ length: 20 }, (_, index) => `${index}/`);
  expect(textOf(25, ...names)).toEqual([
    "os repositórios Git `0/`, `1/`, `2/`, `3/`, `4/`, `5/`, `6/`, `7/`, `8/`, `9/` e mais 15, dentro do código, não foram guardados",
  ]);
});

test("all that is kept is told, once: what was refused and what stayed aside too", () => {
  const point = { isEmergency: false, refusal: null };
  const points = [
    { ...point, commit: "c1" },
    { ...point, commit: "e1", isEmergency: true },
  ];
  const refused = [{ ...point, commit: "x1", refusal: "content-changed" as const }];
  const occurrences = [occurrenceWith("0", { points }), occurrenceWith("1", { points: refused })];
  expect(situationOf({ occurrences, loose: ["d1", "e1"] }).points).toEqual([
    "c1",
    "e1",
    "x1",
    "d1",
  ]);
});

test("each version has its number, and what is at risk or was lost in each sandbox is told, also while an agent works there", () => {
  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const tried = { openedAt: at, cause, lastTriedAt: at };
  const kept = {
    ...none,
    ...tried,
    atRisk: [c1],
    isOpen: true,
    isActive: false,
    discardedBy: null,
    askedBy: null,
  };
  const lost = { ...none, at, isDiscarded: false, commits: [c1] };
  const change = situationOf({
    versions: [
      { tip: "c1", promotedAt: at },
      { tip: "c2", promotedAt: at },
    ],
    episodes: [
      { ...kept, id: "e1", sandbox: "S1" },
      { ...kept, id: "e2", sandbox: "S2", isOpen: false },
      { ...kept, id: "e3", sandbox: "S3", isActive: true },
    ],
    occurrences: [
      occurrenceWith("0", {
        losses: [
          { ...lost, sandbox: "S4" },
          { ...lost, sandbox: "S5" },
        ],
      }),
    ],
  });
  expect(change).toEqual({
    publishedVersion: null,
    pullRequest: null,
    versions: [
      { number: 1, tip: "c1", promotedAt: at },
      { number: 2, tip: "c2", promotedAt: at },
    ],
    points: [],
    episodes: [
      { episode: "e1", ...tried },
      { episode: "e3", ...tried },
    ],
    losses: [
      { ...line, cause: vanished, lost: [c1] },
      { ...line, cause: vanished, lost: [c1] },
    ],
  });
});
