import { textOf } from "@factory/shared/clock";
import { expect, test } from "vitest";
import type { Issue } from "../doubles/github.ts";
import { at, idOf, installation, label, minute } from "./installation.ts";

const member = {
  __typename: "User",
  login: "ana",
  association: "MEMBER",
  permission: "write",
} as const;

/** The ticket 41, with two pages of comments, which asks to enter after the first cycle. */
async function asking() {
  const place = installation({ "acme/a": label });
  const issue = place.world.open(place.world.create("acme/a", 1), 41, label);
  for (let index = 0; index < 150; index += 1)
    place.world.comment(issue, member, "Hi", at(`09:${10 + Math.floor(index / 60)}:00`));
  await place.create().look();
  place.tracker.asked.length = 0;
  return { ...place, issue, id: idOf(issue), ticket: () => place.ticketOf(issue)! };
}
type Place = Awaited<ReturnType<typeof asking>>;

/** Calls `act` at the moment `index`: before and after each reading of GitHub, after each question, and with the file already written. */
function actAt(place: Place, index: number, act: () => unknown): () => number {
  const { tracker, operatingCondition, definitionBinding } = place;
  let moment = 0;
  let isActing = false;
  const reach = async () => {
    if (isActing) return;
    isActing = true;
    if (moment === index) await act();
    moment += 1;
    isActing = false;
  };
  const readIssue = tracker.readIssue.bind(tracker);
  const readComments = tracker.readComments.bind(tracker);
  const readAccess = tracker.readAccess.bind(tracker);
  Object.assign(tracker, {
    async readIssue(request: Parameters<typeof readIssue>[0]) {
      await reach();
      const answer = await readIssue(request);
      await reach();
      return answer;
    },
    async readComments(request: Parameters<typeof readComments>[0]) {
      await reach();
      const answer = await readComments(request);
      await reach();
      return answer;
    },
    async readAccess(request: Parameters<typeof readAccess>[0]) {
      await reach();
      const answer = await readAccess(request);
      await reach();
      return answer;
    },
  });
  const check = operatingCondition.check.bind(operatingCondition);
  operatingCondition.check = async (request) => {
    const answer = await check(request);
    if (request.act === "accept") await reach();
    return answer;
  };
  const whileApplied = definitionBinding.whileApplied.bind(definitionBinding);
  definitionBinding.whileApplied = async (work) => {
    await reach();
    return whileApplied(work);
  };
  return () => moment;
}

/** The two questions, the four readings, and the applied version. */
const moments = 11;
const everyMoment = Array.from({ length: moments }, (_, index) => index);

test("an entry has as many moments as the changes below", async () => {
  const place = await asking();
  const count = actAt(place, -1, () => {});
  await place.create().enter();
  expect(count()).toBe(moments);
  expect(place.ticket().open).not.toBeNull();
});

/** The act happens at that moment of the entry, and then the next cycle comes. */
async function entryWith(index: number, act: (place: Place) => unknown) {
  const place = await asking();
  actAt(place, index, () => act(place));
  const process = place.create();
  await process.enter();
  const first = place.ticket();
  await place.clock.advance(minute);
  await process.look();
  await process.enter();
  await process.follow();
  const { open } = place.ticket();
  return { ...place, ...process, first, open, text: open && place.files.get(open.request.digest)! };
}

test.for(everyMoment)(
  "another version is applied at the moment %i: the ticket enters later, only with it",
  async (index) => {
    const { first, open, kept, authorization, id } = await entryWith(index, ({ apply }) =>
      apply("2", { "acme/a": label }),
    );
    expect(first.open).toBeNull();
    expect(kept.units).toEqual([open!.unit]);
    expect(open!.binding).toMatchObject({
      definition: `acme/factory-definition@${"2".repeat(40)}`,
      commit: "2".repeat(40),
    });
    expect(authorization(id).state).toBe("authorized");
  },
);

test.for(everyMoment)(
  "somebody comments at the moment %i: it is in the request only if it was there when the issue was read",
  async (index) => {
    const { first, open, text, kept } = await entryWith(index, async ({ world, clock, issue }) => {
      world.comment(issue, member, "Written later", textOf(clock.now()));
      await clock.advance(1000);
    });
    expect(first.open).toEqual(open && { ...open, unit: kept.units[0] });
    // The issue is read between the moments 1 and 2.
    expect(text!.includes("Written later")).toBe(index < 2);
  },
);

/** What a cycle records, and what is told of the ticket after it. */
const recorded: Readonly<Record<string, [(issue: Issue) => unknown, codes: string[] | undefined]>> =
  {
    // Who does not ask to enter has nothing to be told.
    "that the label is gone": [(issue) => (issue.labels = []), undefined],
    "sub-issues": [(issue) => (issue.subIssues = 1), ["has-sub-issues"]],
  };
test.for(Object.keys(recorded).flatMap((name) => everyMoment.map((index) => ({ name, index }))))(
  "a cycle records $name at the moment $index: the ticket does not enter",
  async ({ name, index }) => {
    const [change, codes] = recorded[name]!;
    const { first, open, kept, ticket } = await entryWith(index, async (place) => {
      change(place.issue);
      await place.clock.advance(minute);
      await place.create().look();
    });
    const told = [first, ticket()].map(({ evaluation }) =>
      evaluation?.refusals.map((refusal) => refusal.code),
    );
    expect(told).toEqual([codes, codes]);
    expect(open).toBeNull();
    expect(kept.units).toEqual([]);
  },
);

/** What is durable in an entry: the file and the record. */
const writesOfEntry = 2;
test("an entry has as many writes as the falls below", async () => {
  const { create, writes } = await asking();
  writes.done = 0;
  await create().enter();
  expect(writes.done).toBe(writesOfEntry);
});

test.for(Array.from({ length: writesOfEntry + 1 }, (_, last) => last))(
  "a fall after %i writes of an entry leaves one unit, one claim and no file too many",
  async (last) => {
    const place = await asking();
    const { create, writes, ticket, files, kept, issue, tracker, clock } = place;
    writes.done = 0;
    writes.last = last;
    // The plan of a process that fell throws too.
    await expect(create().enter()).rejects.toThrow("the process fell");

    writes.last = Number.POSITIVE_INFINITY;
    const process = create();
    // Somebody writes while the Factory is down.
    issue.body = "Another text";
    await process.recover();
    await process.enter();
    await process.send();
    await clock.advance(minute);
    await process.look();
    expect(await process.enter()).toEqual([]);
    const { open, cycles, effects, publications } = ticket();
    expect({ cycles, effects, units: kept.units }).toEqual({
      cycles: 1,
      effects: [],
      units: [open!.unit],
    });
    expect(publications).toHaveLength(1);
    expect(tracker.written).toHaveLength(1);
    await create().recover();
    expect([...files.keys()]).toEqual([open!.request.digest]);
    expect(files.get(open!.request.digest)!.includes("Another text")).toBe(last < 2);
  },
);

test("with a record that nobody can read, a start removes no file", async () => {
  const { create, files, kept, id } = await asking();
  await create().enter();
  files.set("orphan", "Text");
  kept.damaged.add(id);
  await create().recover();
  expect(files.size).toBe(2);
  kept.damaged.clear();
  await create().recover();
  expect(files.size).toBe(1);
  expect(files.has("orphan")).toBe(false);
});
