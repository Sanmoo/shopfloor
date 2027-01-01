import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { idOf } from "../application/installation.ts";
import { drivingFor } from "./driving.ts";

async function begin(t: TestContext) {
  const place = await drivingFor(t);
  const { database, module, issueOf, workOf } = place;
  const before = { table: "", id: "", document: "" };
  const write = (text: string) =>
    database.transaction((db) =>
      db.run(`UPDATE ${before.table} SET document = ? WHERE id = ?`, text, before.id),
    );
  return {
    ...place,
    /** Readable without what it had: it is damaged too. */
    damage: (what: string, reference: string) => {
      const isWork = what === "Trabalho";
      before.table = isWork ? "works" : "tickets";
      before.id = isWork ? workOf(reference).unit : idOf(issueOf(reference));
      const row = database.read.one(`SELECT document FROM ${before.table} WHERE id = ?`, before.id);
      before.document = String(row!["document"]);
      write("{}");
    },
    recover: () => write(before.document),
    /** The run of each ticket, as Execution asks for it. */
    runs: new Map<string, { readonly unit: string; readonly run: string }>(),
    list: () => module().steeringFailures.list(),
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** To both contracts, which say the same. */
async function mayGoOn({ module, runs }: World, reference: string) {
  const run = runs.get(reference)!;
  const { kind } = await module().advanceAuthorization.check(run);
  expect((await module().workAuthorization.forRunEffect(run)).kind).toBe(kind);
  return kind;
}
async function beAtWork(place: World, reference: string) {
  await place.until(() => place.isAtWork(reference));
  const { unit, run } = place.head(reference);
  place.runs.set(reference, { unit, run });
}

scenarios(import.meta.filename, begin, {
  "que o agente do Ticket {code} está em curso": async (place, reference) => {
    await place.putLabel(reference);
    await beAtWork(place, reference);
  },
  "o registro do {word} de {code} se estraga, e passa meia hora": async (
    { damage, clock, cycle },
    what,
    reference,
  ) => {
    damage(what, reference);
    await clock.advance(30 * 60_000);
    await cycle();
  },
  "a Factory mostra que não consegue ler {code}": async ({ list }, what) => {
    const { unreadable } = await list();
    expect(unreadable.map((one) => one.what.replaceAll("`", ""))).toEqual([what]);
  },
  "mostra um defeito que já se repetiu mais de cinco vezes": async ({ list, workOf }) => {
    const { failures, unreadable } = await list();
    const { unit } = workOf("#41");
    expect(unreadable[0]!.units).toEqual([unit]);
    expect(failures).toMatchObject([
      { object: `work/${unit}`, operation: "plan", exhausted: true },
    ]);
  },
  "o agente de {code} não ouve que pode seguir, e nenhum comando é aceito em {code}": async (
    place,
    reference,
    ticket,
  ) => {
    expect(await mayGoOn(place, reference)).toBe("inconclusive");
    expect(await place.give(ticket, "cancel")).toEqual({ kind: "unreadable" });
  },
  "alguém põe a label no Ticket {code}": ({ putLabel }, reference) => putLabel(reference),
  "a Factory assume {code}, e o agente dele começa": async (place, reference) => {
    await beAtWork(place, reference);
    expect(await mayGoOn(place, reference)).toBe("yes");
    expect(place.saidIn(reference)).toHaveLength(1);
  },
  "os registros não podem ser encerrados, por causa de {code}": async ({ module }, what) => {
    const answer = await module().recordsClosure.check();
    expect(answer.kind === "pending" && answer.items).toContainEqual({
      subject: what.replace(/^o /, ""),
      cause: "O registro não pode ser lido.",
      action: "Siga «Registro estragado», no guia de instalação.",
    });
  },
  "o registro volta a ser o que era, e passam quinze minutos": async ({ recover, clock }) => {
    recover();
    await clock.advance(15 * 60_000);
  },
  "nada aparece quebrado, e o agente de {code} pode seguir": async (place, reference) => {
    await place.expectWhole();
    expect(await mayGoOn(place, reference)).toBe("yes");
  },
});
