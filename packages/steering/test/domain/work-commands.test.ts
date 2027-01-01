import { isDeepStrictEqual } from "node:util";
import { expect, test } from "vitest";
import type { Answer, Reply, WorkAct } from "../../src/domain/commands/given.ts";
import { alreadyOver, answerIn, obeyed } from "../../src/domain/work/commands.ts";
import { environmentReleased } from "../../src/domain/work/events.ts";
import { ended, mergeSeen } from "../../src/domain/work/outcome.ts";
import { shownAs } from "../../src/domain/work/status.ts";
import {
  canceled,
  controlled,
  interrupted,
  runAsked,
  type Standing,
  type Work,
} from "../../src/domain/work/work.ts";
import { openTicket } from "../open-unit.ts";
import { asked, finished, newWork } from "../runs.ts";

const before = "2026-12-26T10:00:00.000Z";
const now = "2026-12-26T10:01:00.000Z";
const ticket = openTicket();

const accepted = (text: string): Reply => ({ kind: "accepted", text });
const refused = (code: string, text: string): Reply => ({
  kind: "refused",
  code,
  text,
  next: null,
});
const answers = {
  interrupt: accepted(
    "O Trabalho w1 foi interrompido. Para continuar: `factory ticket 'acme/a#41' resume`.",
  ),
  interruptAgain: refused("already-interrupted", "O Trabalho w1 já está interrompido."),
  resumeNothing: refused("not-interrupted", "O Trabalho w1 não está interrompido."),
  limit: accepted("O limite total de tempo do Trabalho w1 foi de 240 para 300 minutos."),
  canceling: refused("already-canceling", "O Trabalho w1 já está sendo cancelado."),
  canceled: refused(
    "work-ended",
    "O Trabalho w1 já terminou, cancelado. O comentário de cancelamento, no Ticket, diz como recomeçar.",
  ),
  gone: refused("work-ended", "O Trabalho w1 já terminou, cancelado."),
  delivered: refused(
    "work-ended",
    "O Trabalho w1 já foi entregue. Para uma demanda nova, abra outro Ticket.",
  ),
};
const resumed = (rest: string) => accepted(`A interrupção do Trabalho w1 acabou. ${rest}.`);

const waiting = newWork("github:1:41");
const running = runAsked(waiting, asked("r1"));
const reviewed: Work = { ...finished(running), isAttended: true };
const closed: Standing = {
  withdrawal: { code: "ticket-closed", text: "one" },
  deliveredElsewhere: null,
  isKnown: true,
};
const checking = controlled(running, closed, before);
const ending = canceled(running, { code: "label-removed", text: "one" });
const endedBy = (code: string) => ended(canceled(waiting, { code, text: "one" }), before);
const merge = { pullRequest: 7, branch: null };
const all = (answer: Answer) => [answer, answer, answer, answer] as const;
const stopped = (rest: string) =>
  [answers.interruptAgain, resumed(rest), "pending", answers.limit] as const;
const going = [answers.interrupt, answers.resumeNothing, "pending", answers.limit] as const;

const acts: readonly WorkAct[] = [
  { type: "interrupt" },
  { type: "resume" },
  { type: "cancel" },
  { type: "limit", limit: { limit: "minutes", value: 300 } },
];
/** With the answers to interrupt, resume, cancel, and fix a limit. */
const situations: Readonly<Record<string, readonly [Work, readonly Answer[]]>> = {
  "in the queue": [waiting, going],
  "with its agent at work": [running, going],
  "waiting for a review": [reviewed, going],
  "with its ticket closed, and the pull request still to be read": [checking, going],
  "interrupted in the queue": [interrupted(waiting, before), stopped("Estado: na fila")],
  "interrupted, and its agent did not stop yet": [
    interrupted(running, before),
    stopped("Estado: em execução"),
  ],
  "interrupted, and its agent gave the slot back": [
    environmentReleased(
      interrupted(running, before),
      { run: "r1", number: 1 },
      asked("r1").allocation,
    ),
    stopped("Estado: na fila"),
  ],
  "interrupted while it waited for a review": [
    interrupted(reviewed, before),
    stopped("Estado: espera a revisão do PR"),
  ],
  "interrupted, with its ticket closed": [
    interrupted(checking, before),
    stopped("Ainda impede o Trabalho: a Factory confere se o PR já foi integrado"),
  ],
  "interrupted, with a ticket that nobody can read": [
    interrupted(
      controlled(waiting, { ...closed, withdrawal: null, isKnown: false }, before),
      before,
    ),
    stopped("Ainda impede o Trabalho: a Factory não consegue ler o Ticket"),
  ],
  "being canceled": [ending, all(answers.canceling)],
  "canceled, and its ticket is still to hear it": [
    endedBy("label-removed"),
    all(answers.canceling),
  ],
  "merged, and its agent did not stop yet": [
    mergeSeen(running, merge, before),
    all(answers.delivered),
  ],
  "delivered after it was canceled": [
    mergeSeen(endedBy("label-removed"), merge, before),
    all(answers.delivered),
  ],
};

const obey = (work: Work, act: WorkAct) =>
  obeyed(
    work,
    { id: "1-c1", act },
    { ticket, now, settle: (next) => shownAs(next, [], now), newId: () => "1-new" },
  );

test.for(Object.entries(situations))("a Work %s answers to each act", ([, [work, expected]]) => {
  expect(acts.map((act) => answerIn(obey(work, act), "1-c1"))).toEqual(expected);
});

test.for(Object.entries(situations))(
  "a Work %s changes only with what it accepts",
  ([, [work, expected]]) => {
    for (const [index, act] of acts.entries()) {
      const { commands, ...next } = obey(work, act);
      const { commands: none, ...same } = shownAs(work, [], now);
      expect([none.length, commands.length]).toEqual([0, 1]);
      const isRefused = (expected[index] as Reply).kind === "refused";
      expect(isDeepStrictEqual(next, same)).toBe(isRefused);
    }
  },
);

test.for<[string, Work, hasComment: boolean, Answer]>([
  ["canceled", endedBy("label-removed"), true, answers.canceled],
  ["canceled, and the comment is not there", endedBy("label-removed"), false, answers.gone],
  ["canceled by leaving the source", endedBy("out-of-source"), true, answers.gone],
  ["delivered", mergeSeen(endedBy("label-removed"), merge, before), true, answers.delivered],
])("a ticket whose last Work was %s takes nothing more", ([, work, hasComment, answer]) => {
  expect(alreadyOver(work, hasComment)).toEqual(answer);
});

test("each limit is said with its unit", () => {
  const limit = (name: "minutes" | "cost", value: number) =>
    obey(waiting, { type: "limit", limit: { limit: name, value } });
  const textOf = (work: Work) => (answerIn(work, "1-c1") as Reply).text;
  expect(textOf(limit("minutes", 1))).toBe(
    "O limite total de tempo do Trabalho w1 foi de 240 para 1 minuto.",
  );
  expect(textOf(limit("cost", 12_500_000))).toBe(
    "O limite total de custo do Trabalho w1 foi de US$ 30,00 para US$ 12,50.",
  );
  const act = { type: "limit", limit: { limit: "cost", value: 12_500_000 } } as const;
  // The other one stays.
  expect(obey(limit("minutes", 300), act).limits).toEqual({
    minutes: 300,
    costMicroUsd: 12_500_000,
  });
});

test("to fix a limit resumes nothing", () => {
  const next = obey(interrupted(running, before), acts[3]!);
  expect(next).toMatchObject({
    restrictions: [{ code: "interrupted" }],
    currentRun: { level: "interrupted", reserve: { minutes: 300, version: 2 } },
  });
});
