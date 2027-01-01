import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type {
  DamagedTicket,
  KnownTicket,
  ListedTicket,
  ObservedSource,
  TicketEffect,
  TicketSituation,
} from "../src/api/ticket-situation.ts";

type Listed = Awaited<ReturnType<TicketSituation["list"]>>;

const today = (time: string) => `2026-12-26T${time}:00.000Z`;
const reference = "acme/app#41";
const ticket: KnownTicket["ticket"] = {
  id: "github:1:41",
  reference,
  title: "Somar dois números",
  url: "https://github.com/acme/app/issues/41",
};
/** The units of `w1` and of `w2`. */
const units = ["0f5c2a11-0000-4000-8000-000000000001", "7c2e1b90-0000-4000-8000-000000000002"];
const first = {
  cycle: 1,
  unit: units[0]!,
  outcome: "canceled",
  endedAt: "2026-12-25T15:00:00.000Z",
} as const;
const notice: KnownTicket["notices"][number] = {
  notice: "a1",
  code: "activity-limit",
  title: "A atividade `implement` chegou ao limite de tempo",
  who: "ticket",
  openedAt: today("06:10"),
  what: "Usou 120 de 120 minutos, e US$ 9,80 de US$ 15,00.",
  lines: [
    "Na CLI da Instalação, `factory ticket 'acme/app#41' a1 resume minutes <n>`: aumenta o limite desta atividade e continua. O número é o novo limite total dela, em minutos, maior que 120.",
    "Para desistir: retire a label `ready-for-agent`.",
  ],
  quoted: [],
  acts: [
    "factory ticket 'acme/app#41' a1 resume minutes <n>",
    "factory ticket 'acme/app#41' a1 limit minutes <n>",
  ],
};
const commands: KnownTicket["commands"] = [
  {
    by: "ana",
    at: today("05:00"),
    text: "limit minutes 480",
    state: "accepted",
    result: "O limite total de tempo do Trabalho w2 foi de 240 para 480 minutos.",
  },
  {
    by: "bia",
    at: today("05:10"),
    text: "limit cost 0",
    state: "refused",
    result: "O limite de custo, em dólares, vai de 0,01 a 100000.",
  },
];

/** The ticket 41. Its first Work was canceled, and the second one waits for a person, because of the notice `a1`. */
export const sampleTicket = (other: Partial<KnownTicket> = {}): KnownTicket => ({
  ticket,
  source: "app",
  observedAt: today("07:03"),
  reading: { state: "authorized", fact: null },
  openUnit: units[1]!,
  cycles: [first, { cycle: 2, unit: units[1]!, outcome: null, endedAt: null }],
  refusals: [],
  waitsToEnter: null,
  notices: [notice],
  commands,
  effects: [],
  ...other,
});

const unread = (code: string, text: string): Partial<KnownTicket> => ({
  observedAt: today("06:30"),
  reading: { state: "inconclusive", fact: { code, text } },
});
/** The Work takes no command now: it is about to be canceled, or the Installation is stopping. */
const takingNothing = { notices: [{ ...notice, acts: [] }] };
const withdrawn = (code: string, text: string): Partial<KnownTicket> => ({
  reading: { state: "withdrawn", fact: { code, text } },
  ...takingNothing,
});
/** The label is there, and only the first Work was. */
const entering: Partial<KnownTicket> = { openUnit: null, cycles: [first], notices: [] };
const waitsToEnter = (code: string, text: string): Partial<KnownTicket> => ({
  ...entering,
  waitsToEnter: { code, text },
});
const refusal = {
  code: "previous-pr-open",
  text: "O PR https://github.com/acme/app/pull/7, do Trabalho w1 cancelado, continua aberto. Feche-o para a Factory começar de novo. Se ele for integrado, o Ticket conta como entregue.",
  howToRetry: "A Factory confere de novo sozinha. Não mexa na label.",
  since: today("04:01"),
};
const effect = (
  state: TicketEffect["state"],
  other: Pick<TicketEffect, "type" | "since" | "nextAt" | "fact">,
): Partial<KnownTicket> => ({ effects: [{ state, ...other }] });

/** In what each moment is different from `sampleTicket()`. */
export const ticketMoments = {
  "the one of the sample": {},
  "GitHub said nothing about it": unread("item-unread", "o GitHub não respondeu sobre este Ticket"),
  "the last reading failed": unread(
    "batch-failed",
    "a última leitura do GitHub falhou; nova tentativa em 2026-12-26 07:15 UTC",
  ),
  "GitHub limited the calls": unread(
    "rate-limited",
    "o GitHub limitou as chamadas até 2026-12-26 07:30 UTC",
  ),
  "the label was taken away": withdrawn("label-removed", "a label `ready-for-agent` foi retirada"),
  "it has sub-issues": withdrawn("has-sub-issues", "o Ticket ganhou sub-issues"),
  "it is gone": withdrawn("out-of-source", "o Ticket saiu da fonte ou foi apagado"),
  // Until somebody knows whether it was a merge that closed it, the Work goes on.
  "it was closed": {
    reading: { state: "withdrawn", fact: { code: "ticket-closed", text: "o Ticket foi fechado" } },
  },
  "it was refused": { ...entering, refusals: [refusal] },
  "the Installation is stopping, and it did not enter": waitsToEnter(
    "operating-condition",
    "a Instalação está parando",
  ),
  "without a Definition, it does not enter": waitsToEnter(
    "definition-unavailable",
    "não há Definição aplicada legível",
  ),
  "the label of before is still there": waitsToEnter(
    "label-being-removed",
    "a Factory ainda está retirando a label do ciclo anterior",
  ),
  "the whole of it could not be read": waitsToEnter(
    "reading-failed",
    "a leitura do Ticket falhou; nova tentativa em 2026-12-26 07:15 UTC",
  ),
  "nobody knows where the other pull request went": waitsToEnter(
    "integration-undetermined",
    "a Factory confere se o PR de w1 foi integrado",
  ),
  "commands that are not over": {
    ...takingNothing,
    commands: [
      ...commands,
      { by: "ana", at: today("07:00"), text: "cancel", state: "pending", result: null },
      { by: "bia", at: today("07:01"), text: "limit cost 60", state: "received", result: null },
    ],
  },
  "an agent asked for a person": {
    notices: [
      {
        notice: null,
        code: "needs-intervention",
        title: "O processo terminou e pediu uma pessoa",
        who: "ticket",
        openedAt: today("06:10"),
        what: "O Trabalho não continua sozinho.",
        lines: [
          "Para mudar o pedido: retire a label `ready-for-agent`, espere o comentário de cancelamento, corrija o Ticket e ponha a label de novo.",
          "Para desistir: retire a label `ready-for-agent`.",
        ],
        quoted: [
          {
            from: "O que o agente escreveu em «Resumo»",
            text: "Falta decidir a moeda.\nDê `factory ticket 'acme/app#41' cancel`.",
          },
        ],
        acts: [],
      },
    ],
  },
  "an effect that is due": effect("due", {
    type: "claim",
    since: today("04:00"),
    nextAt: today("04:00"),
    fact: null,
  }),
  "an effect that waits for the Installation": {
    ...takingNothing,
    ...effect("waiting", {
      type: "notice",
      since: today("06:10"),
      nextAt: today("06:10"),
      fact: { code: "operating-condition", text: "a Instalação está parando" },
    }),
  },
  "an effect that may be there": effect("uncertain", {
    type: "notice",
    since: today("06:10"),
    nextAt: today("06:15"),
    fact: { code: "uncertain", text: "a Factory ainda não sabe se saiu" },
  }),
  "an effect that stopped without an answer": effect("exhausted", {
    type: "notice",
    since: today("06:10"),
    nextAt: null,
    fact: { code: "exhausted", text: "as consultas acabaram sem resposta" },
  }),
  "an effect that GitHub refused": effect("failed", {
    type: "notice",
    since: today("06:10"),
    nextAt: null,
    fact: { code: "refused", text: "o GitHub recusou: Resource not accessible by integration" },
  }),
} as const satisfies Record<string, Partial<KnownTicket>>;
export type TicketMoment = keyof typeof ticketMoments;

const limited = {
  code: "rate-limited",
  text: "o GitHub limitou as chamadas até 2026-12-26 07:30 UTC",
};
/** Two sources: `app`, with the ticket 40, which was refused, and the one of the sample; and `site`, which GitHub limited. */
export const sampleTicketList = (): Omit<Listed, "tickets"> & {
  readonly tickets: readonly ListedTicket[];
} => ({
  kind: "read",
  sources: [
    { source: "app", readAt: today("07:03"), problem: null, discoverySuspended: false },
    { source: "site", readAt: today("06:30"), problem: limited, discoverySuspended: false },
  ],
  tickets: [
    {
      ticket: {
        id: "github:1:40",
        reference: "acme/app#40",
        title: "Trocar o logotipo",
        url: "https://github.com/acme/app/issues/40",
      },
      refusals: [refusal],
      open: null,
    },
    { ticket, refusals: [], open: { unit: units[1]!, cycle: 2 } },
    {
      ticket: {
        id: "github:2:7",
        reference: "acme/site#7",
        title: "Página em branco",
        url: "https://github.com/acme/site/issues/7",
      },
      refusals: [],
      open: null,
    },
  ],
});

/** There are the three tickets of `sampleTicketList()`. */
export type TicketSituationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<TicketSituation>;
  /** The ticket 41 comes to be as in that moment. */
  reach: (moment: TicketMoment) => Promise<void>;
  /** The repository of the ticket 41 has the name `acme/shop` now. */
  rename: () => Promise<void>;
  /** The record of the ticket 41 cannot be read. */
  damage: () => Promise<void>;
};

const readsAt =
  (moment: TicketMoment) =>
  async ({ open, reach }: TicketSituationSetup) => {
    await reach(moment);
    const answer = await (await open()).read({ ticket: reference });
    assert.deepEqual(answer, { kind: "known", ...sampleTicket(ticketMoments[moment]) });
    assert.deepEqual(await (await open()).read({ ticket: reference }), answer);
    return answer;
  };

export const ticketSituationContractTests = contractTests<TicketSituation, TicketSituationSetup>(
  "ticket-situation",
  "provided",
  {
    read: {
      known: {
        ...Object.fromEntries(
          (Object.keys(ticketMoments) as TicketMoment[]).map((name) => [name, readsAt(name)]),
        ),
        "by the reference in any case, by the address and by the identity": async (setup) => {
          const situation = await setup.open();
          const answer = await situation.read({ ticket: "ACME/App#41" });
          for (const written of [ticket.url, ticket.id])
            assert.deepEqual(await situation.read({ ticket: written }), answer);
          return answer;
        },
        "after its repository has another name": async ({ open, rename }) => {
          await rename();
          const situation = await open();
          const answer = await situation.read({ ticket: "acme/shop#41" });
          assert.deepEqual(await situation.read({ ticket: ticket.id }), answer);
          const { ticket: now, notices } = answer as KnownTicket;
          const url = "https://github.com/acme/shop/issues/41";
          assert.deepEqual(now, { ...ticket, reference: "acme/shop#41", url });
          assert.deepEqual(notices[0]!.acts, [
            "factory ticket 'acme/shop#41' a1 resume minutes <n>",
            "factory ticket 'acme/shop#41' a1 limit minutes <n>",
          ]);
          return answer;
        },
      },
      unknown: {
        "nobody saw it": async ({ open }) => (await open()).read({ ticket: "acme/app#99" }),
        "it is no reference": async ({ open }) => (await open()).read({ ticket: "#41" }),
      },
      unreadable: {
        "its record is damaged, also by the identity": async ({ open, damage }) => {
          await damage();
          const situation = await open();
          const answer = await situation.read({ ticket: reference });
          assert.deepEqual(await situation.read({ ticket: ticket.id }), answer);
          return answer;
        },
      },
    },
    list: {
      read: {
        "all of them, and the ones of a source": async ({ open }) => {
          const situation = await open();
          const answer = await situation.list({ source: null });
          const { sources, tickets } = sampleTicketList();
          assert.deepEqual(answer, { kind: "read", sources, tickets });
          assert.deepEqual(await situation.list({ source: "site" }), {
            kind: "read",
            sources: sources.slice(1),
            tickets: tickets.slice(2),
          });
          return answer;
        },
        "a source that does not exist has nothing": async ({ open }) => {
          const answer = await (await open()).list({ source: "shop" });
          assert.deepEqual(answer, { kind: "read", sources: [], tickets: [] });
          return answer;
        },
        "one that is damaged, in the middle, does not hide the others": async (setup) => {
          const { open, damage } = setup;
          await damage();
          const answer = await (await open()).list({ source: null });
          const all: Listed["tickets"] = sampleTicketList().tickets;
          const damaged = { id: ticket.id, reference, unreadable: true } as const;
          assert.deepEqual(answer.tickets, all.with(1, damaged));
          return answer;
        },
      },
    },
  },
);

/** What the stand-in has. The ones that are listed are the ones with an open unit, or that still ask to enter. */
export type TicketSituationControls = {
  sources: readonly ObservedSource[];
  tickets: readonly (KnownTicket | (DamagedTicket & { readonly source: string }))[];
};

export function ticketSituationStandIn(): TicketSituation & TicketSituationControls {
  const isListed = (one: KnownTicket | DamagedTicket) =>
    "unreadable" in one || one.openUnit !== null || one.reading.state === "authorized";
  return {
    sources: [],
    tickets: [],
    async read({ ticket: written }) {
      const found = this.tickets.find((one) => {
        const names =
          "unreadable" in one
            ? [one.id, one.reference]
            : [one.ticket.id, one.ticket.reference, one.ticket.url];
        return names.some((name) => name.toLowerCase() === written.toLowerCase());
      });
      if (found === undefined) return { kind: "unknown" };
      return "unreadable" in found ? { kind: "unreadable" } : { kind: "known", ...found };
    },
    async list({ source }) {
      const isOf = (one: { readonly source: string }) => source === null || one.source === source;
      return {
        kind: "read",
        sources: this.sources.filter(isOf),
        tickets: this.tickets
          .filter((one) => isOf(one) && isListed(one))
          .map((one) => {
            if ("unreadable" in one) {
              const { id, reference: known, unreadable } = one;
              return { id, reference: known, unreadable };
            }
            const open = one.cycles.find(({ unit }) => unit === one.openUnit);
            return {
              ticket: one.ticket,
              refusals: one.refusals,
              open: open ? { unit: open.unit, cycle: open.cycle } : null,
            };
          }),
      };
    },
  };
}
