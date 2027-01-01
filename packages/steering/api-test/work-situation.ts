import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type {
  DamagedWork,
  KnownWork,
  WorkSituation,
  WorkStatusCode,
  WorkSummary,
} from "../src/api/work-situation.ts";
import type { OpenNotice, TicketRef } from "../src/api/types.ts";

type State = Parameters<WorkSituation["list"]>[0]["state"];

const today = (time: string) => `2026-12-26T${time}:00.000Z`;
/** The one of `sampleWork()`: `w2` of the ticket 41. */
export const sampleUnit = "7c2e1b90-0000-4000-8000-000000000002";
const ticket: TicketRef = {
  id: "github:1:41",
  reference: "acme/app#41",
  title: "Somar dois números",
  url: "https://github.com/acme/app/issues/41",
};
const line = (text: string) => `factory ticket 'acme/app#41' ${text}`;
const limits = [line("limit minutes <n>"), line("limit cost <n>")];
const ofNotice = [line("a1 resume minutes <n>"), line("a1 limit minutes <n>")];
/** What a Work that goes on takes. */
const goingOn = [line("interrupt"), line("cancel"), ...limits];
const statusOf = (code: WorkStatusCode, text: string, time: string): KnownWork["status"] => ({
  code,
  text,
  since: today(time),
});

/** `w2` of the ticket 41: it has a run, which stopped at the limit of its activity. The notice `a1` of the ticket says so. */
export const sampleWork = (other: Partial<KnownWork> = {}): KnownWork => ({
  ticket,
  cycle: 2,
  status: statusOf("waits-person", "parado, espera uma pessoa", "06:10"),
  outcome: null,
  currentRun: "3e9d5a02-0000-4000-8000-000000000001",
  restrictions: [],
  queue: null,
  limits: { minutes: 480, costMicroUsd: 40_000_000 },
  spent: { seconds: 7200, costMicroUsd: 9_800_000, unknownMessages: 1 },
  balance: { minutes: 360, costMicroUsd: 30_200_000 },
  steps: [],
  strayIntegration: null,
  discards: [],
  acts: [...ofNotice, ...goingOn],
  ...other,
});

const restrictions = {
  interrupted: {
    code: "interrupted",
    text: "uma pessoa interrompeu o Trabalho",
    since: today("06:30"),
  },
  unread: {
    code: "authorization-inconclusive",
    text: "a Factory não consegue ler o Ticket",
    since: today("06:30"),
  },
  checking: {
    code: "checking-integration",
    text: "a Factory confere se o PR já foi integrado",
    since: today("06:30"),
  },
} as const;
const interrupted = statusOf("interrupted", "interrompido", "06:30");
const waitsReading = statusOf("waits-reading", "espera uma leitura do Ticket ou do PR", "06:30");
const waitsReview = (text: string): Partial<KnownWork> => ({
  status: statusOf("waits-review", text, "06:10"),
  currentRun: null,
  acts: goingOn,
});
/** It has to begin a run, and it cannot yet. */
const queued = (
  position: number | null,
  code: string,
  text: string,
  other: Partial<KnownWork> = {},
): Partial<KnownWork> => ({
  status: statusOf("queued", "na fila", "06:10"),
  currentRun: null,
  acts: goingOn,
  queue: { position, waitsFor: { code, text } },
  ...other,
});
const over = { currentRun: null, acts: [] };

/** In what each moment is different from `sampleWork()`. */
export const workMoments = {
  "the one of the sample": {},
  "its agent works": {
    status: statusOf("running", "em execução", "04:10"),
    acts: goingOn,
  },
  "somebody interrupted it": {
    status: interrupted,
    restrictions: [restrictions.interrupted],
    acts: [line("resume"), line("cancel"), ...limits],
  },
  "GitHub does not answer": {
    status: waitsReading,
    restrictions: [restrictions.unread],
    acts: goingOn,
  },
  "it waits for the quota": {
    status: statusOf("waits-quota", "espera a cota do modelo até 2026-12-26 12:00 UTC", "06:10"),
    acts: goingOn,
  },
  "it waits for GitHub to confirm its publication": {
    status: statusOf("waits-checks", "espera o GitHub confirmar a publicação", "06:10"),
    acts: goingOn,
  },
  "it waits for the review": waitsReview("espera a revisão do PR"),
  "somebody closed its pull request": waitsReview(
    "o PR está fechado; reabra-o, ou cancele o Trabalho",
  ),
  "nobody reads its pull request any more": waitsReview(
    "o PR não é lido desde 2026-12-26 06:20 UTC",
  ),
  "nobody ever read its pull request": waitsReview("o PR ainda não foi lido"),
  "its pull request went to another branch": {
    status: statusOf("waits-person", "parado, espera uma pessoa", "06:10"),
    currentRun: null,
    strayIntegration: { pullRequest: 7, branch: "release" },
    acts: goingOn,
  },
  "it is being canceled": {
    status: statusOf("canceling", "cancelando", "07:00"),
    acts: [],
  },
  "it was canceled": {
    ...over,
    status: statusOf("canceled", "cancelado: a Factory não cuida mais deste Trabalho", "07:00"),
    outcome: {
      kind: "canceled",
      cause: { code: "label-removed", text: "a label `ready-for-agent` foi retirada" },
      at: today("07:00"),
    },
  },
  "it was delivered": {
    ...over,
    status: statusOf("delivered", "entregue", "07:03"),
    outcome: {
      kind: "delivered",
      cause: { code: "integrated", text: "o PR #7 foi integrado em `main`" },
      at: today("07:03"),
    },
  },
  "nobody asked for its slot yet": {
    ...queued(1, "", ""),
    queue: { position: 1, waitsFor: null },
  },
  "there is no free slot": queued(1, "slot", "não há Vaga livre"),
  "another one is before it": queued(2, "behind", "espera acme/app#44 w1, que está na frente"),
  "somebody interrupted it in the queue": queued(
    null,
    restrictions.interrupted.code,
    restrictions.interrupted.text,
    {
      status: interrupted,
      restrictions: [restrictions.interrupted],
      acts: [line("resume"), line("cancel"), ...limits],
    },
  ),
  "GitHub does not answer, and it is in the queue": queued(
    null,
    restrictions.unread.code,
    restrictions.unread.text,
    { status: waitsReading, restrictions: [restrictions.unread] },
  ),
  "somebody closed the ticket, and it is in the queue": queued(
    null,
    restrictions.checking.code,
    restrictions.checking.text,
    { status: waitsReading, restrictions: [restrictions.checking] },
  ),
  "a notice keeps it from beginning": queued(null, "notice-open", "a1 espera uma pessoa", {
    status: statusOf("waits-person", "parado, espera uma pessoa", "06:10"),
    acts: [line("a1 resume"), ...goingOn],
  }),
  "the run of before still stops": queued(
    null,
    "previous-ending",
    "a execução anterior ainda está parando",
  ),
  "a step on the way to its run failed": queued(
    null,
    "step-failed",
    "registrar o Trabalho falhou; nova tentativa em 2026-12-26 07:15 UTC",
    {
      steps: [
        {
          step: "register-unit",
          failures: 2,
          nextAt: today("07:15"),
          fact: { code: "refused", text: "registrar o Trabalho foi recusado: name-taken" },
        },
      ],
    },
  ),
  "a step on the way to its run stopped": queued(
    null,
    "step-failed",
    `pedir a Vaga parou, e só \`${line("check")}\` tenta de novo`,
    {
      steps: [
        {
          step: "slot",
          failures: 1,
          nextAt: null,
          fact: {
            code: "conflict",
            text: "pedir a Vaga parou: a identidade já foi usada com outro conteúdo",
          },
        },
      ],
    },
  ),
  "the Installation is stopping": queued(1, "operating-condition", "a Instalação está parando", {
    acts: [],
  }),
  "there is no Configuration": queued(
    1,
    "configuration-unavailable",
    "não há Configuração aplicada legível",
  ),
  "the Controller started, and read no ticket yet": queued(
    1,
    "tickets-unread",
    "a Factory ainda não leu os Tickets desde que partiu",
  ),
} as const satisfies Record<string, Partial<KnownWork>>;
export type WorkMoment = keyof typeof workMoments;

const notice: OpenNotice = {
  notice: "a1",
  code: "activity-limit",
  title: "A atividade `implement` chegou ao limite de tempo",
  who: "ticket",
  openedAt: today("06:10"),
  acts: ofNotice,
};
/** The one of `sampleWork()`, in a list. */
export const sampleWorkSummary = (other: Partial<WorkSummary> = {}): WorkSummary => {
  const { cycle, status, queue, outcome, spent } = sampleWork();
  return {
    unit: sampleUnit,
    ticket,
    cycle,
    status,
    queue,
    outcome,
    spent,
    pullRequest: null,
    notices: [notice],
    retainedSince: null,
    ...other,
  };
};

/** Of another ticket, without notices. */
const another = (number: number, title: string, other: Partial<WorkSummary>): WorkSummary =>
  sampleWorkSummary({
    unit: `5d0b7e1c-0000-4000-8000-0000000000${number}`,
    ticket: {
      id: `github:1:${number}`,
      reference: `acme/app#${number}`,
      title,
      url: `https://github.com/acme/app/issues/${number}`,
    },
    cycle: 1,
    notices: [],
    ...other,
  });
const canceledAt = (at: string): Partial<WorkSummary> => {
  const { status, outcome } = workMoments["it was canceled"];
  return { status: { ...status, since: at }, outcome: { ...outcome, at } };
};
const works = {
  first: another(44, "Trocar o logotipo", {
    status: statusOf("queued", "na fila", "04:00"),
    queue: { position: 1, waitsFor: { code: "slot", text: "não há Vaga livre" } },
    spent: { seconds: 0, costMicroUsd: 0, unknownMessages: 0 },
  }),
  sample: sampleWorkSummary(),
  interrupted: another(42, "Corrigir o preço", {
    status: statusOf("interrupted", "interrompido", "05:30"),
  }),
  reviewed: another(43, "Ordenar a lista", {
    status: statusOf("waits-review", "espera a revisão do PR", "06:00"),
    pullRequest: { number: 9, url: "https://github.com/acme/app/pull/9" },
  }),
  retained: another(45, "Apagar a conta", {
    ...canceledAt(today("05:00")),
    retainedSince: today("05:00"),
  }),
  canceled: sampleWorkSummary({
    unit: "0f5c2a11-0000-4000-8000-000000000001",
    cycle: 1,
    notices: [],
    ...canceledAt("2026-12-25T15:00:00.000Z"),
  }),
  delivered: another(39, "Mudar a senha", {
    status: { code: "delivered", text: "entregue", since: "2026-12-25T09:00:00.000Z" },
    outcome: {
      kind: "delivered",
      cause: { code: "integrated", text: "o PR #6 foi integrado em `main`" },
      at: "2026-12-25T09:00:00.000Z",
    },
    pullRequest: { number: 6, url: "https://github.com/acme/app/pull/6" },
  }),
};
/** What each list has, when nobody asks for fewer. */
export const sampleWorks: Readonly<Record<State, readonly WorkSummary[]>> = {
  active: [works.first, works.sample, works.interrupted, works.reviewed],
  ended: [works.retained, works.canceled, works.delivered],
  "needs-person": [works.retained, works.interrupted, works.reviewed, works.sample],
};

export type WorkSituationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<WorkSituation>;
  /** There is the Work of `sampleWork()`, as in that moment. */
  reach: (moment: WorkMoment) => Promise<void>;
  /** There are the Works of `sampleWorks`. */
  gather: () => Promise<void>;
  /** Somebody merged the pull request of the Work of `sampleWork()`, at 07:03, and the Factory knows it. */
  deliver: () => Promise<void>;
  /** The record of this Work cannot be read. */
  damage: (unit: string) => Promise<void>;
};

const readsAt =
  (moment: WorkMoment) =>
  async ({ open, reach }: WorkSituationSetup) => {
    await reach(moment);
    const answer = await (await open()).read({ unit: sampleUnit });
    assert.deepEqual(answer, { kind: "known", ...sampleWork(workMoments[moment]) });
    assert.deepEqual(await (await open()).read({ unit: sampleUnit }), answer);
    return answer;
  };

const lists =
  (state: State) =>
  async ({ open, gather }: WorkSituationSetup) => {
    await gather();
    const situation = await open();
    const answer = await situation.list({ state, limit: null });
    const all = sampleWorks[state];
    assert.deepEqual(answer, { kind: "read", works: all });
    assert.deepEqual(await situation.list({ state, limit: all.length }), answer);
    const fewer = await situation.list({ state, limit: all.length - 1 });
    assert.deepEqual(fewer.works, all.slice(0, -1));
    return answer;
  };

export const workSituationContractTests = contractTests<WorkSituation, WorkSituationSetup>(
  "work-situation",
  "provided",
  {
    read: {
      known: {
        ...Object.fromEntries(
          (Object.keys(workMoments) as WorkMoment[]).map((name) => [name, readsAt(name)]),
        ),
        "it was canceled, and then somebody merged its pull request": async (setup) => {
          const { open, reach, deliver } = setup;
          await reach("it was canceled");
          await deliver();
          const answer = await (await open()).read({ unit: sampleUnit });
          const delivered = sampleWork(workMoments["it was delivered"]);
          assert.deepEqual(answer, { kind: "known", ...delivered });
          return answer;
        },
      },
      unknown: {
        "nobody admitted it": async ({ open }) =>
          (await open()).read({ unit: "00000000-0000-4000-8000-000000000000" }),
      },
      unreadable: {
        "its record is damaged": async ({ open, reach, damage }) => {
          await reach("the one of the sample");
          await damage(sampleUnit);
          return await (await open()).read({ unit: sampleUnit });
        },
      },
    },
    list: {
      read: {
        "the active ones, in the order of the queue": lists("active"),
        "the ended ones, the last one first": lists("ended"),
        "the ones that need a person, one for each reason, the oldest first": lists("needs-person"),
        "one that is damaged, in the middle, does not hide the others": async (setup) => {
          const { open, gather, damage } = setup;
          await gather();
          await damage(sampleUnit);
          const answer = await (await open()).list({ state: "active", limit: null });
          const all: readonly (WorkSummary | DamagedWork)[] = sampleWorks.active;
          const damaged = { unit: sampleUnit, unreadable: true } as const;
          assert.deepEqual(answer.works, all.with(1, damaged));
          return answer;
        },
        "nobody was admitted yet": async ({ open }) => {
          const answer = await (await open()).list({ state: "active", limit: null });
          assert.deepEqual(answer, { kind: "read", works: [] });
          return answer;
        },
      },
    },
  },
);

/** `kept`: what each unit answers. `lists`: the whole of each one. */
export type WorkSituationControls = {
  readonly kept: Map<string, KnownWork | "unreadable">;
  readonly lists: Record<State, readonly (WorkSummary | DamagedWork)[]>;
};

export function workSituationStandIn(): WorkSituation & WorkSituationControls {
  const kept = new Map<string, KnownWork | "unreadable">();
  return {
    kept,
    lists: { active: [], ended: [], "needs-person": [] },
    async read({ unit }) {
      const found = kept.get(unit);
      if (found === undefined) return { kind: "unknown" };
      return found === "unreadable" ? { kind: found } : { kind: "known", ...found };
    },
    async list({ state, limit }) {
      return { kind: "read", works: this.lists[state].slice(0, limit ?? undefined) };
    },
  };
}
