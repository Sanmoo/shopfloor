import { recordsClosureContractTests } from "@factory/administration/api-test/records-closure";
import { expect, test } from "vitest";
import { given } from "../../src/domain/ticket/commands.ts";
import { type Effect, type Intention, newEffect } from "../../src/domain/ticket/effect.ts";
import { unitEnded } from "../../src/domain/ticket/ticket.ts";
import { ended } from "../../src/domain/work/outcome.ts";
import { canceled, type Work } from "../../src/domain/work/work.ts";
import { finishedRun, notices, recordingFor, today, workOf } from "./recording.ts";

const removed = { code: "label-removed", text: "" };
const over = (work: Work): Work => ended(canceled(finishedRun(work), removed), today("07:00"));
const paid = (work: Work): Work => ({ ...work, debts: { ...work.debts, queue: [] } });

recordsClosureContractTests("real", async (t) => {
  const { ticket, tickets, work, works, damage, restart } = await recordingFor(t);
  const id = "github:1:41";
  const begin = async () => {
    ticket(41, "", { unit: "w1" });
    work("w1", workOf(id, 1));
  };
  const end = async () => {
    works.update("w1", (one) => paid(over(one)));
    tickets.update(id, unitEnded);
  };
  return {
    // It is asked with the Controller stopped.
    open: async () => (await restart("cli")).recordsClosure,
    begin,
    end,
    leaveUnpublished: null,
    async cannotRead() {
      await begin();
      await end();
      damage("tickets", id);
    },
  };
});

test("one item for each thing that is missing, and who solves it", async (t) => {
  const { ticket, tickets, records, work, damage, module } = await recordingFor(t);
  const wait = "Inicie o Controlador e espere.";
  const repair = "Siga «Registro estragado», no guia de instalação.";
  const unitOf = (
    number: number,
    change: (work: Work) => Work,
    withdrawn: string | null = null,
  ) => {
    const unit = `unit ${number}`;
    const withdrawal = withdrawn === null ? null : { code: withdrawn, text: "" };
    const id = ticket(number, "", { unit, withdrawal });
    work(unit, change(workOf(id, number)));
    return { id, unit };
  };
  // It only asks to enter.
  ticket(40, "", null);
  unitOf(41, (one) => one);
  ticket(42, "", { unit: "not born", cycle: 2 });
  unitOf(43, (one) => canceled(one, removed));
  // The ticket is still to hear how it ended.
  unitOf(44, over);
  const delivered = unitOf(45, (one) => paid(over(one)));
  const loose = ticket(46, "", null);
  damage("works", unitOf(47, (one) => one).unit);
  damage("tickets", unitOf(48, (one) => one).id);
  damage("tickets", unitOf(49, (one) => paid(over(one))).id);

  const owe = (number: number, intention: Intention, change: Partial<Effect> = {}) => ({
    ...newEffect(`e${number}`, intention, { now: today("06:00"), readFrom: null }),
    ...change,
  });
  const label = { type: "admission-label", label: "ready-for-agent" } as const;
  tickets.update(delivered.id, (one) => ({
    ...unitEnded(one),
    // Nobody observes it any more.
    asksToEnter: false,
    effects: [
      owe(1, { type: "cancellation", cycle: 1 } as Intention),
      // It stopped without an answer: nobody knows whether it is there.
      owe(2, label, { nextAt: null }),
      // GitHub said no, and it is over.
      owe(3, { type: "close" }, { nextAt: null, refusal: "no" }),
      // Somebody asked for another try.
      owe(4, { type: "close" }, { refusal: "no" }),
    ],
  }));
  const asks = { kind: "read", act: { type: "cancel" } } as const;
  tickets.update(loose, (one) => ({
    ...given(one, { id: "1", by: "ana", at: today("07:00"), text: "cancel", asks }),
    // Its Work ended: the next step only ends it.
    effects: [owe(5, { type: "claim", cycle: 1, unit: "before" } as Intention)],
  }));
  const open = ticket(50, "", { unit: "unit 50" });
  work("unit 50", workOf(open, 50));
  tickets.update(open, (one) => ({
    ...one,
    notices: { last: 1, open: [notices.limit, { ...notices.elsewhere, id: "other" }], closed: [] },
    effects: [
      owe(6, { type: "claim", cycle: 1, unit: "unit 50" } as Intention),
      { ...owe(7, { type: "notice" }), id: notices.limit.id },
      { ...owe(8, { type: "notice" }), id: "other" },
    ],
  }));
  // Nobody decided yet what follows from it. To cancel the first one again would be refused.
  unitOf(51, (one) => one, "label-removed");
  unitOf(52, (one) => one, "ticket-closed");

  const ofWork = (number: number, cycle = 1) => `Trabalho w${cycle} de acme/app#${number}`;
  const goesOn = (number: number, cycle = 1) => ({
    subject: ofWork(number, cycle),
    cause: "Não terminou.",
    action: `Cancele: \`factory ticket 'acme/app#${number}' cancel\`.`,
  });
  const unconfirmed = (subject: string, number: number) => ({
    subject: `${subject} em acme/app#${number}`,
    cause: "O GitHub ainda não confirmou.",
    action: `${wait} Se parou: \`factory ticket 'acme/app#${number}' check\`.`,
  });
  const damaged = (subject: string) => ({
    subject,
    cause: "O registro não pode ser lido.",
    action: repair,
  });
  expect(await module().recordsClosure.check()).toEqual({
    kind: "pending",
    items: [
      goesOn(41),
      goesOn(42, 2),
      { subject: ofWork(43), cause: "Não terminou.", action: wait },
      { subject: ofWork(44), cause: "Falta avisar os outros módulos.", action: wait },
      unconfirmed("Comentário de cancelamento de w1", 45),
      unconfirmed("Retirada da label `ready-for-agent`", 45),
      unconfirmed("Fechamento do Ticket", 45),
      {
        subject: "Comando `cancel` em acme/app#46",
        cause: "Ainda não foi decidido.",
        action: wait,
      },
      // No command reaches it: its ticket cannot be read.
      { subject: ofWork(48), cause: "Não terminou.", action: repair },
      goesOn(50),
      unconfirmed("Reivindicação de w1", 50),
      unconfirmed("Comentário do Aviso a1", 50),
      unconfirmed("Comentário de um Aviso", 50),
      { subject: ofWork(51), cause: "Não terminou.", action: wait },
      goesOn(52),
      damaged(ofWork(47)),
      damaged("Ticket acme/app#48"),
      damaged("Ticket acme/app#49"),
    ],
  });

  // The repository leaves the Definition: what stopped there is over, and what is still tried is not.
  const left = async () => {
    const { effects } = await module().steeringFailures.list();
    const answer = await module().recordsClosure.check();
    const items = answer.kind === "pending" ? answer.items : [];
    return [effects.length, items.filter(({ subject }) => subject.endsWith("#45")).length];
  };
  expect(await left()).toEqual([2, 3]);
  records.saveCycle(records.cycle(), []);
  expect(await left()).toEqual([0, 2]);
});

test("with nothing else missing, each damaged record says which one it is", async (t) => {
  const { ticket, work, damage, module } = await recordingFor(t);
  const id = ticket(41, "", null, { cycles: 2 });
  work("w1", paid(over(workOf(id, 1))));
  work("w2", paid(over(workOf(id, 2, 2))));
  damage("works", "w2");
  damage("tickets", ticket(42, "", null));
  const which = ["acme/app#41 (w2)", "acme/app#42"].map(
    (name) => `O registro de ${name} não pode ser lido.`,
  );
  const repair = "Siga «Registro estragado», no guia de instalação.";
  expect(await module().recordsClosure.check()).toEqual({
    kind: "inconclusive",
    reason: [...which, repair].join(" "),
  });
});
