import { liveBindingsContractTests } from "@factory/definition/api-test/live-bindings";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test, vi } from "vitest";
import { ticketsIn } from "../../src/adapters/records.ts";
import { unitEnded } from "../../src/domain/ticket/ticket.ts";
import { idOf, label } from "../application/installation.ts";
import { steeringFor } from "./steering.ts";

const versionOf = (digit: string) => `acme/factory-definition@${digit.repeat(40)}` as const;

liveBindingsContractTests("real", async (t) => {
  const { restart, bind } = await steeringFor(t);
  const ends = new Map<string, () => void>();
  return {
    open: async () => (await restart()).liveBindings,
    versions: [versionOf("1"), versionOf("2")],
    async bind(definition) {
      const { use, end } = bind(41 + ends.size, { definition });
      ends.set(use, end);
      return use;
    },
    // Neither changes the ticket: a unit is open until it ends.
    wait: async () => {},
    interrupt: async () => {},
    end: async (use) => ends.get(use)!(),
  };
});

test("a ticket that enters is protected from then on, also with a damaged record, until its unit ends", async (t) => {
  const place = await steeringFor(t);
  const { world, module, entry, cycle, database, clock, ticketOf, asked, restart } = place;
  const issue = world.open(world.create("Acme/A", 1), 41, label);
  const candidate = sampleDefinition({ version: versionOf("2"), agents: {} });
  place.definitionContent.keep(candidate);
  const validate = () =>
    module().candidateValidation.validate({
      candidate: candidate.version,
      offer: { profiles: {}, queues: {} },
      deadlineAt: "",
    });
  const live = () => module().liveBindings.current();
  const before = await live();
  expect(before.bindings).toEqual([]);
  expect(await validate()).toEqual({ kind: "compatible", findings: [] });

  entry.isOpen = true;
  module().start();
  await cycle();
  await vi.waitFor(() => expect(ticketOf(issue)!.open).not.toBeNull(), {
    interval: 1,
    timeout: 5_000,
  });
  await module().stop();
  asked();
  const bound = await live();
  const affected = ["acme/a#41 (w1)"];
  expect(bound.bindings).toEqual([{ version: versionOf("1"), uses: affected }]);
  expect(bound.revision).not.toBe(before.revision);
  const inUse = { code: "agent-in-use", affected };
  expect(await validate()).toMatchObject({ kind: "incompatible", findings: [inUse, inUse] });

  const { document } = database.read.one("SELECT document FROM tickets")!;
  const write = (text: unknown) =>
    database.transaction((db) => db.run("UPDATE tickets SET document = ?", String(text)));
  // Cut, and readable without the unit that it had.
  const lost = { ...(JSON.parse(String(document)) as object), open: null };
  for (const damaged of [String(document).slice(1), "{}", JSON.stringify(lost)]) {
    write(damaged);
    await restart();
    expect(await live()).toEqual(bound);
    expect(await validate()).toMatchObject({
      kind: "inconclusive",
      findings: [{ code: "not-read", affected }],
    });
  }

  write(document);
  ticketsIn(database, clock).update(idOf(issue), unitEnded);
  await restart();
  expect(await live()).toEqual({ ...bound, bindings: [] });
  expect(await validate()).toEqual({ kind: "compatible", findings: [] });
  // Neither of the two asks GitHub for anything.
  expect(asked()).toEqual([]);
  place.expectSound();
});
