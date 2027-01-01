import { expect, test } from "vitest";
import { interrupted } from "../../src/domain/work/work.ts";
import { minute } from "./installation.ts";
import { asking, running } from "./working.ts";

/** The file, the entry and the Work. */
const writesToBirth = 3;
test("from the admission to the Work there are as many writes as the falls below", async () => {
  const { create, writes } = await asking();
  writes.done = 0;
  const { enter, control } = create();
  await enter();
  await control();
  expect(writes.done).toBe(writesToBirth);
});

test.for(Array.from({ length: writesToBirth + 1 }, (_, last) => last))(
  "a fall after %i writes, from the admission to the Work, leaves one Work",
  async (last) => {
    const { create, writes, ticket, kept, id } = await asking();
    writes.done = 0;
    writes.last = last;
    const before = create();
    await expect(before.enter().then(before.control)).rejects.toThrow("the process fell");
    writes.last = Number.POSITIVE_INFINITY;

    const { recover, enter, control } = create();
    await recover();
    await enter();
    const { unit } = ticket().open!;
    const birth = [[`ticket-debts/${id}`, "pay", unit]];
    expect(await control()).toEqual(last < writesToBirth ? birth : []);
    expect(await control()).toEqual([]);
    expect([...kept.works]).toEqual([
      [
        unit,
        {
          ticket: id,
          cycle: 1,
          sequence: 1,
          base: "main",
          request: ticket().open!.request.digest,
          limits: { minutes: 180, costMicroUsd: 20_000_000 },
          status: "active",
          endedAt: null,
          restrictions: [],
          closing: null,
          currentRun: null,
          runs: [],
          pullRequest: null,
          isPullRequestClosed: false,
          integration: null,
          isAttended: false,
          registration: "none",
          branch: null,
          debts: { last: 0, queue: [] },
          outcome: null,
          seeks: null,
          slot: null,
          start: null,
          failed: null,
          requestLostSince: null,
          silentSince: null,
          unreadSince: null,
          discards: [],
          commands: [],
          block: null,
          shown: { code: "queued", text: "na fila", since: "2026-12-26T10:00:00.000Z" },
        },
      ],
    ]);
  },
);

test("a ticket that lost the label before its Work was born: it is born, and ends", async () => {
  const { create, clock, issue, kept } = await asking();
  const process = create();
  await process.enter();
  issue.labels = [];
  await clock.advance(minute);
  await process.look();
  const done = await process.control();
  expect(done.map(([, name]) => name)).toEqual(["pay", "control"]);
  expect([...kept.works.values()][0]).toMatchObject({
    status: "ended",
    outcome: { cause: { code: "label-removed" } },
  });
});

test("a ticket that does not have the unit any more gives birth to nothing", async () => {
  const { process, id, kept } = await running();
  expect(() => process.giveBirth(id, "another")).toThrow(`the ticket ${id} cannot be read`);
  expect(kept.works.size).toBe(1);
});

test("a batch that fails suspends the Work, without a write in the ticket, and the next one frees it", async () => {
  const { process, tracker, clock, work, kept, unit } = await running();
  const before = [...kept.tickets.values()];
  tracker.refuse = () => ({ kind: "failed", notBefore: null });
  await clock.advance(minute);
  await process.look();
  expect(await process.control()).toEqual([
    [`work/${unit}`, "control", "active,authorization-inconclusive,,running,0"],
  ]);
  expect(work().currentRun).toMatchObject({ level: "suspended", version: 1 });

  tracker.refuse = () => null;
  await clock.advance(2 * minute);
  await process.look();
  expect(await process.control()).toEqual([[`work/${unit}`, "control", "active,,running,0"]]);
  expect(work()).toMatchObject({ restrictions: [], currentRun: { level: "free", version: 2 } });
  expect([...kept.tickets.values()]).toEqual(before);
});

test("the Work of a delivered ticket waits for its pull request to be read", async () => {
  const { process, kept, id, ticket, work, unit } = await running();
  kept.tickets.set(id, {
    ...ticket(),
    delivered: { cycle: 1, url: "https://github.com/acme/a/pull/7" },
  });
  await process.control();
  expect(work()).toMatchObject({
    status: "active",
    restrictions: [{ code: "checking-integration" }],
    currentRun: { level: "suspended" },
  });
  // A person who tells it to stop is not forgotten by what the ticket says.
  kept.works.set(unit, interrupted(work(), "2026-12-26T10:00:00.000Z"));
  await process.control();
  expect(await process.control()).toEqual([]);
  expect(work()).toMatchObject({
    currentRun: { level: "interrupted" },
    shown: { code: "interrupted" },
  });
});

test("a Work goes nowhere while its record or the one of its ticket is damaged, unless it is ending", async () => {
  const { process, kept, id, unit, issue, clock } = await running();
  kept.damaged.add(`work/${unit}`);
  await expect(process.control()).rejects.toThrow(`the Work ${unit} cannot be read`);
  // Also when it is damaged after the look that found it due.
  expect(() => process.controlNow(unit)).toThrow(`the Work ${unit} cannot be read`);
  kept.damaged.clear();
  kept.damaged.add(id);
  await expect(process.control()).rejects.toThrow(`the ticket ${id} of the Work ${unit}`);
  kept.damaged.clear();

  issue.labels = [];
  await clock.advance(minute);
  await process.look();
  expect(await process.control()).toHaveLength(1);
  // From then on the ticket has no say.
  kept.damaged.add(id);
  expect(await process.control()).toEqual([]);
});

test("sixty cycles without a change write nothing in the Work", async () => {
  const { process, clock, work } = await running();
  const before = work();
  for (let index = 0; index < 60; index += 1) {
    await clock.advance(minute);
    await process.look();
    expect(await process.control()).toEqual([]);
  }
  expect(work()).toBe(before);
});
