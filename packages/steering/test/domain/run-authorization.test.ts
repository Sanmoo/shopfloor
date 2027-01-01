import { expect, test } from "vitest";
import { answerTo } from "../../src/domain/work/authorization.ts";
import { ended } from "../../src/domain/work/status.ts";
import {
  canceled,
  interrupted,
  mergeSeen,
  runAsked,
  runOver,
  type Standing,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, newWork, over } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const cause = { code: "label-removed", text: "a label `go` foi retirada" };
const authorized: Standing = { withdrawal: null, isDeliveredElsewhere: false, isKnown: true };
const everything: Standing = { withdrawal: cause, isDeliveredElsewhere: true, isKnown: false };

const free = runAsked(newWork("github:1:7"), asked("r1"));
const checking = mergeSeen(free, "undetermined", now);
const interruptedToo = interrupted(checking, now);
const ending = canceled(interruptedToo, cause);
const last = ended(runOver(ending, "r1", over), now);
const no = (code: string, text: string) => ({ kind: "no", reason: { code, text } });

type Row = readonly [string, run: string, Work, Standing | null, answer: object];
// Whatever is below in the table holds too, in each row that comes first.
test.for<Row>([
  ["it ended", "r2", last, everything, no("work-ended", "o Trabalho terminou")],
  ["it is ending", "r2", ending, everything, no("work-ending", "o Trabalho está sendo encerrado")],
  [
    "another run",
    "r2",
    interruptedToo,
    everything,
    no("run-replaced", "outra execução tomou o lugar desta"),
  ],
  [
    "no run",
    "r1",
    runOver(interruptedToo, "r1", over),
    everything,
    no("run-replaced", "outra execução tomou o lugar desta"),
  ],
  [
    "a withdrawal",
    "r1",
    interruptedToo,
    everything,
    no("ticket-withdrawn", "o Ticket não autoriza mais este Trabalho"),
  ],
  [
    "another cycle delivered",
    "r1",
    interruptedToo,
    { ...everything, withdrawal: null },
    no("delivered-elsewhere", "outro Trabalho deste Ticket já foi entregue"),
  ],
  [
    "no reading of the ticket",
    "r1",
    interruptedToo,
    { ...authorized, isKnown: false },
    { kind: "inconclusive" },
  ],
  ["a damaged ticket", "r1", free, null, { kind: "inconclusive" }],
  [
    "a person",
    "r1",
    interruptedToo,
    authorized,
    no("interrupted", "uma pessoa interrompeu o Trabalho"),
  ],
  [
    "a merge",
    "r1",
    checking,
    authorized,
    no("checking-integration", "a Factory confere se o PR já foi integrado"),
  ],
  [
    "only the recorded level",
    "r1",
    mergeSeen(free, { pullRequest: 7, branch: "release/2.x" }, now),
    authorized,
    no("held", "o Trabalho está suspenso"),
  ],
  ["nothing", "r1", free, authorized, { kind: "yes" }],
])("what is answered to a run: %s", ([, run, work, standing, answer]) => {
  expect(answerTo(run, work, standing)).toEqual(answer);
});

test("what is certain of the Work is still said when nobody can read the ticket", () => {
  expect([last, ending, free].map((work) => answerTo("r2", work, null))).toMatchObject([
    { reason: { code: "work-ended" } },
    { reason: { code: "work-ending" } },
    { reason: { code: "run-replaced" } },
  ]);
});
