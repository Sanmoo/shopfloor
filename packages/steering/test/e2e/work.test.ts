import { scenarios } from "@factory/shared/scenarios";
import { failures } from "@factory/shared/work-loop";
import { expect, type TestContext } from "vitest";
import { idOf, label } from "../application/installation.ts";
import { runningFor } from "./running.ts";

async function begin(t: TestContext) {
  const place = await runningFor(t, 41, 42);
  const { issues, requestOf, database, module } = place;
  const requests = new Map(issues.map((issue) => [`#${issue.number}`, requestOf(issue)]));
  const requestFor = (reference: string) => requests.get(reference)!;
  /** To both contracts, which say the same. */
  async function ask(reference: string) {
    const answer = await module().advanceAuthorization.check(requestFor(reference));
    const other = await module().workAuthorization.forRunEffect(requestFor(reference));
    const said = answer.kind === "no" ? answer.reason.text : undefined;
    expect(other).toEqual(said === undefined ? answer : { kind: "no", reason: said });
    return said ?? answer.kind;
  }
  return {
    ...place,
    issueOf: (reference: string) => issues.find(({ number }) => `#${number}` === reference)!,
    unitFor: (reference: string) => requestFor(reference).unit,
    ask,
    ticketRows: () => database.read.all("SELECT * FROM tickets ORDER BY id"),
    ticketsBefore: [] as readonly unknown[],
    documentBefore: "",
  };
}
type World = Awaited<ReturnType<typeof begin>>;

type Table = "tickets" | "works";
const read = ({ database }: World, table: Table, id: string) =>
  String(database.read.one(`SELECT document FROM ${table} WHERE id = ?`, id)!["document"]);
const write = ({ database }: World, table: Table, id: string, document: string) =>
  database.transaction((db) =>
    db.run(`UPDATE ${table} SET document = ? WHERE id = ?`, document, id),
  );

/** Readable without what it had, and cut. */
async function damage(place: World, table: Table, id: string, reference: string) {
  place.documentBefore = read(place, table, id);
  for (const damaged of ["{}", place.documentBefore.slice(1)]) {
    write(place, table, id, damaged);
    expect(await place.ask(reference)).toBe("inconclusive");
  }
}

scenarios(import.meta.filename, begin, {
  "que os Trabalhos dos Tickets {code} e {code} têm, cada um, uma execução corrente": async (
    { ask },
    one,
    other,
  ) => {
    expect([await ask(one), await ask(other)]).toEqual(["yes", "yes"]);
  },
  "alguém tira a label de {code}": ({ issueOf }, reference) => {
    issueOf(reference).labels = [];
  },
  "alguém põe a label de volta em {code}": ({ issueOf }, reference) => {
    issueOf(reference).labels = [label];
  },
  "o Controlador lê o Ticket, e cai antes de mudar o Trabalho": async (place) => {
    const { database, pass, restart } = place;
    const fall = "BEFORE UPDATE ON works BEGIN SELECT RAISE(ABORT, 'fall'); END";
    database.transaction((db) => db.run(`CREATE TRIGGER fall ${fall}`));
    await pass(() =>
      expect(failures(database).map(({ operation }) => operation)).toContain("control"),
    );
    database.transaction((db) => db.run("DROP TRIGGER fall"));
    await restart();
  },
  "o Controlador parte de novo": async ({ restart, pass }) => {
    await restart();
    await pass();
  },
  "a execução de {code} não pode seguir: {code}": async ({ ask }, reference, reason) => {
    expect(await ask(reference)).toBe(reason);
  },
  "a execução de {code} pode seguir": async ({ ask }, reference) => {
    expect(await ask(reference)).toBe("yes");
  },
  "ninguém sabe se a execução de {code} pode seguir": async ({ ask }, reference) => {
    expect(await ask(reference)).toBe("inconclusive");
  },
  "o GitHub não responde a um ciclo": async (place) => {
    place.ticketsBefore = place.ticketRows();
    await place.doubt();
  },
  "o registro dos Tickets continua como estava": ({ ticketRows, ticketsBefore }) => {
    expect(ticketRows()).toEqual(ticketsBefore);
  },
  "o GitHub volta a responder": ({ pass }) => pass(),
  "o registro do Trabalho de {code} se estraga": (place, reference) =>
    damage(place, "works", place.unitFor(reference), reference),
  "o registro do Ticket {code} se estraga": (place, reference) =>
    damage(place, "tickets", idOf(place.issueOf(reference)), reference),
  "só o Trabalho de {code} aparece com defeito": ({ database, unitFor }, reference) => {
    const broken = failures(database).map(({ object, operation }) => [object, operation]);
    expect(broken).toEqual([[`work/${unitFor(reference)}`, "plan"]]);
  },
  "o registro do Trabalho de {code} volta a ser o que era": (place, reference) => {
    write(place, "works", place.unitFor(reference), place.documentBefore);
  },
  "o registro do Ticket {code} volta a ser o que era": (place, reference) => {
    write(place, "tickets", idOf(place.issueOf(reference)), place.documentBefore);
  },
  "nenhum Trabalho aparece com defeito": ({ expectSound }) => expectSound(),
});
