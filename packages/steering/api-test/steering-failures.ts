import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SteeringFailures } from "../src/api/steering-failures.ts";
import type { Fact, TicketRef } from "../src/api/types.ts";
import type { WorkStep } from "../src/api/work-situation.ts";

type Listed = Omit<Awaited<ReturnType<SteeringFailures["list"]>>, "kind">;

const today = (time: string) => `2026-12-26T${time}:00.000Z`;
const ticket: TicketRef = {
  id: "github:1:41",
  reference: "acme/app#41",
  title: "Somar dois números",
  url: "https://github.com/acme/app/issues/41",
};
const first = "0f5c2a11-0000-4000-8000-000000000001";
const second = "7c2e1b90-0000-4000-8000-000000000002";
/** Engineering throws whenever somebody asks for the Change of `w2`. */
const broken = {
  object: `work/${second}`,
  operation: "evaluate",
  times: 1,
  firstAt: today("06:10"),
  nextAt: today("07:04"),
  message: "Error: broken",
  exhausted: false,
};
const stepOf = (step: WorkStep, fact: Fact) => [
  { ticket, unit: second, step, since: today("06:10"), fact },
];
const noticeOf = (state: "exhausted" | "failed", fact: Fact) => [
  { ticket, type: "notice", state, since: today("06:10"), nextAt: null, fact } as const,
];

/** What is listed in each moment of the ticket 41, whose `w1` was canceled, and whose `w2` goes on. What is not here is empty. */
export const failureMoments = {
  "nothing stopped": {},
  "something broke once": { failures: [broken] },
  // It is in both: the defect is of the Factory, and the Work does not go on because of it.
  "something broke five times, and a Work waits for it": {
    failures: [{ ...broken, times: 5 }],
    steps: stepOf("read-change", {
      code: "internal-failure",
      text: "um defeito da Factory impede ler a Mudança",
    }),
  },
  "a step failed four times": {},
  "a step failed five times": {
    steps: stepOf("register-unit", {
      code: "refused",
      text: "registrar o Trabalho foi recusado: name-taken",
    }),
  },
  "a step stopped": {
    steps: stepOf("slot", {
      code: "conflict",
      text: "pedir a Vaga parou: a identidade já foi usada com outro conteúdo",
    }),
  },
  "an effect may be there, and the Factory still looks for it": {},
  "an effect stopped without an answer": {
    effects: noticeOf("exhausted", {
      code: "exhausted",
      text: "as consultas acabaram sem resposta",
    }),
  },
  "GitHub refused an effect": {
    effects: noticeOf("failed", {
      code: "refused",
      text: "o GitHub recusou: Resource not accessible by integration",
    }),
  },
  "the ticket is damaged": {
    unreadable: [{ what: "o Ticket `acme/app#41`", id: ticket.id, units: [first, second] }],
  },
  "its first Work is damaged": {
    unreadable: [{ what: "o Trabalho w1 de `acme/app#41`", id: first, units: [first] }],
  },
  "what the agents of its first Work, which is over, read is damaged": {},
  "what the agents of its second Work read is damaged": {
    unreadable: [
      { what: "as leituras do Trabalho w2 de `acme/app#41`", id: second, units: [second] },
    ],
  },
} as const satisfies Record<string, Partial<Listed>>;
export type FailureMoment = keyof typeof failureMoments;

export type SteeringFailuresSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SteeringFailures>;
  /** The ticket 41 and its Works come to be as in that moment. */
  reach: (moment: FailureMoment) => Promise<void>;
};

const nothing: Listed = { failures: [], steps: [], effects: [], unreadable: [] };

const listsAt =
  (moment: FailureMoment) =>
  async ({ open, reach }: SteeringFailuresSetup) => {
    await reach(moment);
    const answer = await (await open()).list();
    assert.deepEqual(answer, { kind: "read", ...nothing, ...failureMoments[moment] });
    assert.deepEqual(await (await open()).list(), answer);
    return answer;
  };

export const steeringFailuresContractTests = contractTests<SteeringFailures, SteeringFailuresSetup>(
  "steering-failures",
  "provided",
  {
    list: {
      read: Object.fromEntries(
        (Object.keys(failureMoments) as FailureMoment[]).map((name) => [name, listsAt(name)]),
      ),
    },
  },
);

/** `kept`: what it lists from now on. */
export function steeringFailuresStandIn(): SteeringFailures & { kept: Listed } {
  return {
    kept: nothing,
    async list() {
      return { kind: "read", ...this.kept };
    },
  };
}
