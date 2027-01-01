import { sampleTicket } from "@factory/steering/api-test/ticket-situation";
import { expect, test } from "vitest";
import { NoAnswer } from "../src/module.ts";
import { installation } from "./cli.ts";

type Commands = ReturnType<typeof installation>["ticketCommands"];
type Given = Parameters<Commands["give"]>[0];

const id = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";
const ticket = "acme/app#41";

/** The ticket is known. `given`: what Steering received. */
function place(answerTo: Commands["answerTo"] = () => ({ kind: "accepted", text: "Feito." })) {
  const { ticketCommands, run } = installation();
  Object.assign(ticketCommands, { answerTo });
  ticketCommands.tickets.set(ticket, "known");
  const given: Given[] = [];
  const give = async (request: Given) => {
    given.push(request);
    return await ticketCommands.give(request);
  };
  return { ticketCommands, given, run, contracts: { ticketCommands: { give } } };
}

test.for([
  {
    name: "accepted",
    answer: { kind: "accepted", text: "Limite: 60 minutos.\nEstado: na fila." },
    code: 0,
    out: "Limite: 60 minutos.\nEstado: na fila.\n",
  },
  {
    name: "refused",
    answer: { kind: "refused", code: "unknown-ref", text: "Não há a9.", next: null },
    code: 2,
    out: "Não há a9.\n",
  },
  {
    name: "refused, with the line that goes on from there",
    answer: {
      kind: "refused",
      code: "no-balance",
      text: "Falta saldo.",
      next: "factory ticket 'acme/app#41' a1 resume minutes <n>",
    },
    code: 2,
    out: "Falta saldo.\n\n  factory ticket 'acme/app#41' a1 resume minutes <n>\n",
  },
  {
    name: "pending",
    answer: { kind: "pending", text: "`cancel` espera o agente parar." },
    code: 0,
    out: "`cancel` espera o agente parar.\n\nO comando está registrado e continua. Veja o resultado: `factory ticket 'acme/app#41'`.\n",
  },
  {
    name: "malformed",
    answer: {
      kind: "malformed",
      forms: [
        "factory ticket 'acme/app#41' cancel — encerra",
        "factory ticket 'acme/app#41' aN resume — continua",
      ],
    },
    code: 2,
    out: "`cancel` não é um comando. Nada foi registrado. Este Ticket aceita:\n\n  factory ticket 'acme/app#41' cancel — encerra\n  factory ticket 'acme/app#41' aN resume — continua\n",
  },
  {
    name: "unknown-ticket",
    answer: { kind: "unknown-ticket" },
    code: 2,
    out: "Esta Instalação não conhece o Ticket acme/app#41.\n",
  },
  {
    name: "unreadable",
    answer: { kind: "unreadable" },
    code: 2,
    out: "O registro do Ticket acme/app#41 está estragado. Nada mudou. Os Trabalhos dele estão em `factory problem`.\n",
  },
  {
    name: "not-now",
    answer: { kind: "not-now" },
    code: 3,
    out: "O Controlador está parando e não aceita isto agora. Nada mudou.\n",
  },
  {
    name: "stale-epoch",
    answer: { kind: "stale-epoch" },
    code: 2,
    out: `A identidade ${id} é de antes da última restauração. Nada mudou. Confira a situação e, se ainda quiser, repita sem \`--id\`.\n`,
  },
] as const)("$name: the text of Steering and the code", async ({ answer, code, out }) => {
  const { run } = place();
  const contracts = { ticketCommands: { give: async () => answer } };
  const said = await run(`factory ticket --id ${id} ${ticket} cancel`, { contracts });
  const old = `\nEsta é a resposta do comando ${id}, que pode ser de antes. Para dar um comando novo, repita sem \`--id\`.\n`;
  const end = answer.kind === "stale-epoch" ? "" : old;
  expect(said).toEqual({ kind: "done", code, out: out + end, err: "" });
});

test.for([
  {
    args: ["acme/app#41", "a2", "resume", "minutes", "60"],
    text: "a2 resume minutes 60",
  },
  {
    args: ["https://github.com/acme/app/issues/41", "a2", "resume", "minutes", "60"],
    text: "a2 resume minutes 60",
  },
  { args: ["acme/app#41", "a2 resume\nminutes 60"], text: "a2 resume\nminutes 60" },
  { args: ["acme/app#41", "--", "-x", "y"], text: "-x y" },
])("$args: what is after the reference goes as it was typed", async ({ args, text }) => {
  const { given, run, contracts } = place();
  const said = await run(["ticket", ...args], { contracts });
  expect(said).toMatchObject({ code: 0, out: "Feito.\n" });
  const identity = said.err.replace("Identidade do comando: ", "").trimEnd();
  const command = { id: identity, author: "ops" };
  expect(given).toEqual([{ command, ticket: args[0], text }]);
});

test("a lost answer: the identity was already there, and the line that the CLI wrote gives it once more", async () => {
  const { given, run, contracts } = place();
  const lost = {
    give: async (request: Given) => {
      await contracts.ticketCommands.give(request);
      throw new NoAnswer("dropped");
    },
  };
  const first = await run(["ticket", ticket, "a2", "resume"], {
    contracts: { ticketCommands: lost },
  });
  expect(first).toMatchObject({ code: 4, out: "" });
  const identity = given[0]!.command.id;
  expect(first.err).toBe(
    `Identidade do comando: ${identity}\nA CLI não sabe se o comando valeu: a conexão caiu. Para repetir sem duplicar o efeito:\n\n  factory ticket --id ${identity} 'acme/app#41' 'a2 resume'\n`,
  );
  // As the shell reads that line.
  const again = ["ticket", "--id", identity, ticket, "a2 resume"];
  expect(await run(again, { contracts })).toMatchObject({ code: 0, err: "" });
  expect(given[1]).toEqual(given[0]);

  const other = await run(`factory ticket --id ${identity} ${ticket} cancel`, { contracts });
  expect(other).toEqual({
    kind: "done",
    code: 2,
    out: `A identidade ${identity} já foi usada com outro comando. Nada mudou. Para dar um comando novo, repita sem \`--id\`.\n`,
    err: "",
  });
});

test("what is lost is shown first, and only the second line, with the code of the list, accepts it", async () => {
  const next = "factory ticket acme/app#41 a3 discard 7f3a9c";
  const list = "Isto se perde:\n- 1c0e9d2 conserta o preço";
  const { run } = place((text) =>
    text === "a3 discard 7f3a9c"
      ? { kind: "accepted", text: "a3 resolvido." }
      : { kind: "refused", code: "discard-to-confirm", text: list, next },
  );
  const shown = { code: 2, out: `${list}\n\n  ${next}\n` };
  expect(await run(`factory ticket ${ticket} a3 discard`)).toMatchObject(shown);
  expect(await run(next)).toMatchObject({ code: 0, out: "a3 resolvido.\n" });
  expect(await run(`factory ticket ${ticket} a3 discard`)).toMatchObject(shown);
});

test("every line that a notice gives to copy is a command, as the shell reads it", async () => {
  const { given, run, contracts } = place();
  const copied = sampleTicket().notices.flatMap(({ lines, acts }) => [
    ...acts,
    ...[...lines.join("\n").matchAll(/`(factory [^`]+)`/g)].map(([, line]) => line!),
  ]);
  for (const line of copied) {
    const typed = line.replaceAll("'", "").replace("<n>", "300");
    expect(await run(typed, { contracts })).toMatchObject({ code: 0 });
  }
  const more = { ticket, text: "a1 resume minutes 300" };
  expect(given.map(({ ticket, text }) => ({ ticket, text }))).toEqual([
    more,
    { ticket, text: "a1 limit minutes 300" },
    more,
  ]);
});
