import { readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ticketReadingContractTests } from "@factory/execution/api-test/ticket-reading";
import type { ToolAnswer } from "@factory/execution/api/types";
import { scenarios } from "@factory/shared/scenarios";
import { expect, test, type TestContext, vi } from "vitest";
import { at, label } from "../application/installation.ts";
import type { Issue } from "../doubles/github.ts";
import { steeringFor } from "./steering.ts";

const unavailable = "unavailable: the tracker could not be read now. Go on, and try again later.";
const member = {
  __typename: "User",
  login: "ana",
  association: "MEMBER",
  permission: "write",
} as const;

/** The unit of the ticket 41 is open. The issue 12 is another one of the source. */
async function begin(t: TestContext) {
  const place = await steeringFor(t);
  const { world, module, entry, cycle, clock, ticketOf, provider, deps } = place;
  const repository = world.create("acme/a", 1);
  const ticket = world.open(repository, 41, label);
  entry.isOpen = true;
  module().start();
  await cycle();
  const until = { interval: 1, timeout: 5_000 };
  await vi.waitFor(() => expect(ticket.comments).toHaveLength(1), until);
  // GitHub shows the claim, and the step that sent it ended.
  await clock.advance(10_000);
  await vi.waitFor(() => expect(ticketOf(ticket)!.effects).toEqual([]), until);
  const issue = world.open(repository, 12);
  const { unit } = ticketOf(ticket)!.open!;
  const activity = { unit, run: "r1", position: "0", attempt: 1 };
  const folder = join(deps.directory, "contents");
  let calls = 0;
  const read = (reference: string, offset = 0): Promise<ToolAnswer> => {
    const call = `i2/${(calls += 1)}`;
    return module().ticketReading.read({ ...activity, call, reference, offset });
  };
  return {
    ...place,
    repository,
    issue,
    activity,
    read,
    /** Every page. */
    async readAll(reference: string) {
      const pages: string[] = [];
      for (let offset: number | undefined = 0; offset !== undefined;) {
        const { text } = await read(reference, offset);
        pages.push(text);
        const next = /call readTracker again with offset (\d+)]$/.exec(text);
        offset = next ? Number(next[1]) : undefined;
      }
      return pages;
    },
    spent: () => provider.calls.filter(({ purpose }) => purpose === "agent-read").length,
    files: () => readdir(folder),
    folder,
    leaveFile: () => writeFile(join(folder, "f".repeat(64)), "Left behind"),
    before: [] as readonly string[],
    spentBefore: 0,
    kept: "",
    answer: undefined as Promise<ToolAnswer> | undefined,
  };
}

ticketReadingContractTests("real", async (t) => {
  const { issue, activity, restart, provider, clock, spent } = await begin(t);
  return {
    open: async () => (await restart()).ticketReading,
    activity,
    write: async (text) => {
      issue.body = text;
      return "#12";
    },
    silence: async () => {
      const late = { kind: "late", ms: 60 * 60_000 } as const;
      provider.trouble(late, { module: "steering", times: Number.POSITIVE_INFINITY });
    },
    pass: (seconds) => clock.advance(seconds * 1000),
    spent: async () => spent(),
  };
});

test("a request that cannot be read, or that somebody changed, is said as such", async (t) => {
  const { read, files, folder, database, logged, spent } = await begin(t);
  const nothing = { kind: "tool-error", text: unavailable };
  const [digest] = await files();
  await writeFile(join(folder, digest!), "Another");
  expect(await read("#41")).toEqual(nothing);
  await rm(join(folder, digest!));
  expect(await read("#41")).toEqual(nothing);
  const codes = logged.map(({ code }) => code);
  expect(codes).toEqual(["content-altered", "content-not-read"]);

  const { document } = database.read.one("SELECT document FROM tickets")!;
  // Cut, and readable without the unit that it had.
  for (const damaged of [String(document).slice(1), "{}", '{"open":null}']) {
    database.transaction((db) => db.run("UPDATE tickets SET document = ?", damaged));
    expect(await read("#12")).toEqual(nothing);
  }
  expect(spent()).toBe(0);
});

type Place = Awaited<ReturnType<typeof begin>>;
const issueOf = ({ world, repository }: Place, reference: string): Issue => {
  const number = Number(reference.slice(1));
  const known = world.issues.find((one) => one.repository === repository && one.number === number);
  return known ?? world.open(repository, number);
};
function damage({ database }: Place, document: string): void {
  database.transaction((db) => db.run("UPDATE tracker_readings SET document = ?", document));
}

async function readFirst(place: Place, reference: string) {
  place.before = await place.readAll(reference);
  place.spentBefore = place.spent();
}

scenarios(import.meta.filename, begin, {
  "que o Trabalho do Ticket {code}, de {code}, está em andamento": async (
    place,
    reference,
    repository,
  ) => {
    const { page, open } = place.ticketOf(issueOf(place, reference))!;
    expect(page.reference).toBe(`${repository}${reference}`);
    expect(open).not.toBeNull();
  },
  "que {code} tem {int} comentários do time e um de uma pessoa de fora": async (
    place,
    reference,
    count,
  ) => {
    const issue = issueOf(place, reference);
    for (let index = 0; index < count; index += 1)
      place.world.comment(issue, member, `Said ${index}.`.padEnd(100, "."), at("09:00:00"));
    place.world.comment(issue, { __typename: "User", login: "eve" }, "Me too", at("09:01:00"));
  },
  "que o agente leu {code} inteiro, sem o comentário da pessoa de fora": async (
    place,
    reference,
  ) => {
    await readFirst(place, reference);
    // Three pages of comments, and two people.
    expect(place.spentBefore).toBe(5);
    expect(place.before).toHaveLength(2);
    const text = place.before.join("");
    expect(text).toContain("## Comments (250)");
    expect(text).toContain("Said 0.");
    expect(text).toContain("Said 249.");
    expect(text).not.toContain("eve");
    place.expectSound();
  },
  "que o agente leu {code}": readFirst,
  "que a Factory deixou um arquivo que ninguém cita": ({ leaveFile }) => leaveFile(),
  "que {code} foi transferido para outro repositório": async (place, reference) => {
    issueOf(place, reference).fate = "transferred";
  },
  "que {code} foi apagado": async (place, reference) => {
    issueOf(place, reference).fate = "deleted";
  },
  "que {code} é um pull request": async ({ issue }, reference) => {
    const number = Number(reference.slice(1));
    issue.pullRequests.push({ state: "OPEN", author: null, number });
  },
  "que {code} é outro repositório da mesma conta, com o próprio {code}": async (
    { world },
    name,
    reference,
  ) => {
    world.open(world.create(name, 2), Number(reference.slice(1))).body = "Of another repository";
  },
  "que o GitHub demora a responder": async ({ provider }) => {
    const late = { kind: "late", ms: 10_000 } as const;
    provider.trouble(late, { module: "steering", bucket: "graphql", times: 1 });
  },

  "alguém troca o texto de {code}": async (place, reference) => {
    const issue = issueOf(place, reference);
    issue.title = issue.body = "Another";
    issue.comments.length = 0;
  },
  "a Factory cai, e deixa um arquivo que ninguém cita": ({ leaveFile }) => leaveFile(),
  "o Controlador parte de novo": async ({ restart }) => {
    await restart();
  },
  "o registro das leituras se estraga": async (place) => {
    const { document } = place.database.read.one("SELECT document FROM tracker_readings")!;
    place.kept = String(document);
    // It can be read, and has nothing of what it had.
    damage(place, "{}");
    await place.restart();
    expect(await place.files()).toHaveLength(3);
    damage(place, place.kept.slice(1));
  },
  "o registro das leituras volta a ser o que era": async (place) => damage(place, place.kept),
  "o agente pede {code}, e a Instalação para": async (place, reference) => {
    place.answer = place.read(reference);
    await vi.waitFor(() => expect(place.spent()).toBe(1), { interval: 1, timeout: 5_000 });
    await place.module().stop();
  },

  "o agente lê em {code} o mesmo de antes, e o GitHub não recebe outra pergunta": async (
    place,
    reference,
  ) => {
    expect(await place.readAll(reference)).toEqual(place.before);
    expect(place.spent()).toBe(place.spentBefore);
  },
  "só restam o arquivo do Pedido e o da leitura": async ({ files }) => {
    expect(await files()).toHaveLength(2);
  },
  "nenhum arquivo foi apagado": async ({ files }) => {
    expect(await files()).toHaveLength(3);
  },
  "o agente ouve que {code} não pôde ser lido, e continua a ler {code}": async (
    { read, spent, spentBefore },
    item,
    ticket,
  ) => {
    expect(await read(item)).toEqual({ kind: "tool-error", text: unavailable });
    expect((await read(ticket)).text).toContain("Request version: R1");
    expect(spent()).toBe(spentBefore);
  },
  "o agente pede cada um destes, e ouve:": async ({ read, files }, rows) => {
    for (const [reference, text] of rows)
      expect(await read(reference!)).toEqual({ kind: "tool-error", text });
    expect(await files()).toHaveLength(1);
  },
  "o agente ouve na hora que a leitura não foi possível": async ({ answer }) => {
    expect(await answer).toEqual({ kind: "tool-error", text: unavailable });
  },
});
