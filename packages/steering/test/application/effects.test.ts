import { expect, test } from "vitest";
import type { Intention } from "../../src/domain/ticket/effect.ts";
import { nextEffectAt } from "../../src/domain/ticket/effects.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import type { Fate, Issue } from "../doubles/github.ts";
import { at, idOf, installation, label, minute } from "./installation.ts";

const second = 1000;
const unit = "unit of 41";
const claim = { type: "claim", cycle: 1, unit, readAt: at("10:00:00"), label } as const;
const cancellation = {
  type: "cancellation",
  cycle: 1,
  unit,
  cause: { code: "label-removed" },
  label,
  nextLabel: label,
  isTicketClosed: false,
  pullRequest: null,
  code: "none",
  isAtRisk: false,
  superseded: [],
} as const;
const removal = { type: "admission-label", label } as const;
const close = { type: "close" } as const;
const person = { __typename: "User", login: "maria" };

/** The ticket 41, which has an open unit and owes these effects at 10:00. */
async function owing(...intentions: readonly Intention[]) {
  const place = installation({ "acme/a": label });
  const { world, create, admit, clock, kept, tracker } = place;
  const issue = world.open(world.create("acme/a", 1), 41, label, "bug");
  await create().look();
  const id = admit(issue);
  create().owe(id, ...intentions);
  tracker.asked.length = 0;
  return {
    ...place,
    issue,
    id,
    ticket: () => kept.tickets.get(id)!,
    change: (changes: Partial<Ticket>) =>
      void kept.tickets.set(id, { ...kept.tickets.get(id)!, ...changes }),
    /** What the loop does in the next seconds, over the same records and in the same process. */
    pass: async (seconds: number, process = create()) => {
      const end = clock.now().add({ seconds });
      for (;;) {
        await process.send();
        const left = clock.now().until(end).total("milliseconds");
        if (left === 0) return;
        const next = nextEffectAt(kept.tickets.get(id)!);
        const wait = next === null ? left : clock.now().until(next).total("milliseconds");
        await clock.advance(Math.min(left, Math.max(second, wait)));
      }
    },
    times: () => tracker.written.map(({ at: instant }) => instant.slice(11, 19)),
  };
}

type Place = Awaited<ReturnType<typeof owing>>;
const publicationsIn = ({ comments }: Issue) =>
  comments.filter(({ body }) => body.startsWith("<!-- factory:")).length;

test("each one is written once, in the order of the decision, and only a reading confirms it", async () => {
  const place = await owing(close, cancellation, removal, claim);
  const { issue, ticket, tracker, times } = place;
  await place.pass(0);
  expect(tracker.written.map(({ what }) => what)).toEqual([
    `<!-- factory:claim:marker000001 w1 ${unit} -->`,
    "remove-label",
    `<!-- factory:cancellation:marker000003 w1 ${unit} -->`,
    "close",
  ]);
  expect(times()).toEqual(Array(4).fill("10:00:00"));
  expect(issue).toMatchObject({ labels: ["bug"], isOpen: false });
  expect(ticket().effects).toEqual([]);
  expect(ticket().publications).toEqual(["marker000001", "marker000003"]);
  const ofComment = ["verification", "comments from null", "comments from null"];
  const ofOther = ["verification", "reconciliation"];
  expect(tracker.asked.map(({ what }) => what)).toEqual([
    ...ofComment,
    ...ofOther,
    // From the last comment that was read, which is the claim.
    "verification",
    "comments from null",
    "comments from 2026-12-26T10:00:00Z",
    ...ofOther,
  ]);
});

/** What may happen while a step reads the ticket. */
const facts: readonly [string, (place: Place) => void, waitSeconds: number, isOver: boolean][] = [
  ["the Installation begins to stop", (p) => (p.operatingCondition.isStopping = true), 60, false],
  [
    "a cycle records another observation",
    (p) => p.change({ observations: p.ticket().observations + 1 }),
    1,
    false,
  ],
  ["the Work ends", (p) => p.change({ open: null }), 1, true],
  [
    "the ticket goes to another repository",
    (p) =>
      p.change({
        observations: p.ticket().observations + 1,
        observation: { kind: "observed", sentAt: at("10:00:00"), item: { kind: "gone" } },
      }),
    1,
    true,
  ],
  ["another act ends the effect", (p) => p.change({ effects: [] }), 1, true],
];

test.for(facts)(
  "nothing is sent when, during the reading, %s",
  async ([, act, waitSeconds, isOver]) => {
    const place = await owing(claim);
    const { tracker, ticket } = place;
    const [effect] = ticket().effects;
    tracker.wait = async () => act(place);
    const process = place.create();
    expect(await process.send()).toEqual([waitSeconds]);
    expect(tracker.written).toEqual([]);
    // The wait took no step.
    expect(ticket().effects).toEqual(isOver && ticket().effects.length === 0 ? [] : [effect]);

    tracker.wait = async () => {};
    place.operatingCondition.isStopping = false;
    await process.send();
    expect(ticket().effects).toEqual([]);
    expect(tracker.written).toHaveLength(isOver ? 0 : 1);
  },
);

test.for(facts)("after the last question it no longer matters that %s", async ([, act]) => {
  const place = await owing(claim);
  const { tracker, issue } = place;
  tracker.beforeWriting = () => act(place);
  await place.create().send();
  expect(tracker.written).toHaveLength(1);
  expect(publicationsIn(issue)).toBe(1);
});

test("in a stop nothing is even read, and a limit takes no step, before or after the last question", async () => {
  const place = await owing(claim);
  const { tracker, ticket, operatingCondition } = place;
  const { send } = place.create();
  const [effect] = ticket().effects;
  operatingCondition.isStopping = true;
  expect(await send()).toEqual([60]);
  expect(tracker.asked).toEqual([]);
  operatingCondition.isStopping = false;

  tracker.refuse = () => ({ kind: "limited", until: at("10:20:00") });
  expect(await send()).toEqual([1200]);
  tracker.refuse = ([what]) =>
    what === "comments" ? { kind: "limited", until: at("10:00:00") } : null;
  expect(await send()).toEqual([1]);
  tracker.refuse = () => null;
  tracker.fates.push("held", "limited");
  expect(await send()).toEqual([1200]);
  expect(await send()).toEqual([1200]);
  expect(ticket().effects).toEqual([effect]);
  expect(tracker.written).toEqual([]);
  await send();
  expect(tracker.written).toHaveLength(1);
});

const effects = [
  ["a comment", claim],
  ["the label", removal],
  ["the closing", close],
] as const;
/** From 10:00:00 on. */
const sentAt = {
  "not-sent": { claim: "10:00:10", other: "10:00:10" },
  lost: { claim: "10:00:00", other: "10:00:00" },
  vanished: { claim: "10:01:00", other: "10:00:10" },
} as const;

test.for(
  effects.flatMap(([name, intention]) =>
    (["not-sent", "lost", "vanished"] as const).map((fate) => [name, fate, intention] as const),
  ),
)("%s, when the first sending is %s", async ([, fate, intention]) => {
  const place = await owing(intention);
  const { tracker, ticket, issue, times } = place;
  tracker.fates.push(fate);
  await place.pass(5 * 60);
  expect(times()).toEqual([sentAt[fate][intention === claim ? "claim" : "other"]]);
  expect(ticket().effects).toEqual([]);
  expect(publicationsIn(issue)).toBe(intention === claim ? 1 : 0);
});

test.for(effects)(
  "a refusal of %s ends the calendar, and only who asks for it gets one more step",
  async ([, intention]) => {
    const place = await owing(intention);
    const { tracker, ticket, times, id } = place;
    tracker.fates.push("refused", "refused");
    await place.pass(0);
    const refusal = { refusal: "Resource not accessible", sending: null, nextAt: null, steps: 31 };
    expect(ticket().effects).toMatchObject([refusal]);
    await place.pass(40 * 60);
    expect(tracker.fates).toHaveLength(1);
    for (const steps of [32, null]) {
      place.create().tryAgain(id);
      await place.pass(60);
      expect(ticket().effects).toMatchObject(steps === null ? [] : [{ ...refusal, steps }]);
    }
    expect(times()).toHaveLength(1);
  },
);

test("the 30 checks keep their intervals across a restart, and then it stops", async () => {
  const place = await owing(claim);
  const { tracker, ticket } = place;
  tracker.fates.push(...Array<Fate>(40).fill("not-sent"));
  await place.pass(3600);
  await place.pass(24 * 3600);
  const minutes = tracker.asked
    .filter(({ what }) => what === "verification")
    .map(({ at: instant }) => (Date.parse(instant) - Date.parse(at("10:00:00"))) / minute);
  const halfHours = Array.from({ length: 25 }, (_, index) => 10 + 30 * (index + 1));
  expect(minutes).toEqual([0, 1 / 6, 0.5, 1, 5, 10, ...halfHours]);
  expect(ticket().effects).toMatchObject([{ steps: 31, nextAt: null, sending: null }]);
});

/** The last of the 30 checks sent it, and nobody knows whether it is there. */
async function exhausted() {
  const place = await owing(claim);
  const { tracker, clock, kept, id } = place;
  const [effect] = place.ticket().effects;
  const last = { ...effect!, steps: 30 };
  place.change({ effects: [last] });
  tracker.fates.push("vanished");
  await place.create().send();
  expect(kept.tickets.get(id)!.effects).toMatchObject([{ steps: 31, nextAt: null }]);
  const again = async () => {
    place.create().tryAgain(id);
    await place.create().send();
  };
  return { ...place, again, wait: (minutes: number) => clock.advance(minutes * minute) };
}

test("with the calendar over, one reading allows another comment, 10 minutes after the last sending", async () => {
  const { again, wait, times, ticket } = await exhausted();
  await wait(9);
  await again();
  expect(times()).toEqual([]);
  expect(ticket().effects).toMatchObject([{ steps: 32, nextAt: null }]);
  await wait(1);
  await again();
  expect(times()).toEqual(["10:10:00"]);
  expect(ticket().effects).toEqual([]);
});

test("two requests in a row, with the first answer lost, write one comment", async () => {
  const { again, wait, times, tracker, ticket } = await exhausted();
  await wait(10);
  tracker.fates.push("lost");
  tracker.hiddenFor = 1;
  await again();
  await again();
  expect(times()).toEqual(["10:10:00"]);
  await again();
  expect(times()).toHaveLength(1);
  expect(ticket().effects).toEqual([]);
});

test.for<[string, Fate, number]>([
  ["without an answer", "lost", 2],
  ["with an answer", "answered", 3],
])("a comment %s that only the third check shows is not repeated", async ([, fate, hiddenFor]) => {
  const place = await owing(claim);
  const { tracker, ticket, times } = place;
  tracker.fates.push(fate);
  tracker.hiddenFor = hiddenFor;
  await place.pass(59);
  expect(ticket().effects).toHaveLength(1);
  await place.pass(10 * 60);
  expect(times()).toEqual(["10:00:00"]);
  expect(ticket().effects).toEqual([]);
});

test("after another sending, the count of the readings without the comment starts over", async () => {
  const place = await owing(claim);
  const { tracker, times, ticket } = place;
  tracker.fates.push("vanished", "lost");
  tracker.hiddenFor = 2;
  await place.pass(3600);
  expect(times()).toEqual(["10:01:00"]);
  expect(ticket().effects).toEqual([]);
});

test("a reading that fails starts the count of the ones in a row over", async () => {
  const place = await owing(claim);
  const { tracker, times, ticket } = place;
  tracker.fates.push("vanished");
  const process = place.create();
  await place.pass(30, process);
  tracker.refuse = () => ({ kind: "failed", notBefore: at("10:20:00") });
  await place.pass(30, process);
  tracker.refuse = () => null;
  expect(ticket().effects).toMatchObject([{ sending: { absences: 0 }, nextAt: at("10:20:00") }]);
  // The three that count: at 10:20, 5 minutes later, and 30 minutes after that.
  await place.pass(60 * 60, process);
  expect(times()).toEqual(["10:55:00"]);
});

test.for<[string, Intention, (issue: Issue) => void, (issue: Issue) => unknown, unknown]>([
  ["deletes the comment", claim, (issue) => issue.comments.pop(), publicationsIn, 0],
  [
    "puts the label back",
    removal,
    (issue) => issue.labels.push(label),
    ({ labels }) => labels,
    ["bug", label],
  ],
  ["opens the issue again", close, (issue) => (issue.isOpen = true), (i) => i.isOpen, true],
])(
  "GitHub accepted it, and somebody %s before the reading: nobody undoes that",
  async ([, intention, act, look, left]) => {
    const place = await owing(intention);
    const { tracker, issue, times, ticket } = place;
    tracker.beforeWriting = () => {
      // The reading right after the sending finds what the person left.
      tracker.wait = async () => {};
      tracker.refuse = () => ({ kind: "failed", notBefore: null });
    };
    await place.create().send();
    act(issue);
    tracker.refuse = () => null;
    await place.pass(3600);
    expect(times()).toEqual(["10:00:00"]);
    expect(look(issue)).toEqual(left);
    expect(ticket().effects).toEqual([]);
  },
);

test("what was confirmed never comes back, and the issue is closed only once in its life", async () => {
  const place = await owing(close);
  const { issue, times, ticket, id } = place;
  await place.pass(0);
  issue.isOpen = true;
  place.create().owe(id, close);
  await place.pass(60);
  expect(times()).toHaveLength(1);
  expect(issue.isOpen).toBe(true);
  expect(ticket().effects).toEqual([]);
});

test("what a person already did is not done again", async () => {
  const place = await owing(removal, close);
  const { issue, tracker, ticket } = place;
  issue.labels = ["bug"];
  issue.isOpen = false;
  await place.pass(0);
  expect(tracker.written).toEqual([]);
  expect(ticket().effects).toEqual([]);
});

test("one that waits or is uncertain does not hold the others", async () => {
  const place = await owing(claim, removal, close);
  const { tracker, ticket, issue } = place;
  tracker.fates.push("vanished", "limited");
  expect(await place.create().send()).toEqual([null, 1200, null]);
  expect(issue.isOpen).toBe(false);
  expect(ticket().effects.map(({ intention }) => intention.type)).toEqual([
    "claim",
    "admission-label",
  ]);
});

test.for<[string, (place: Place) => void, left: number]>([
  ["was transferred", ({ issue }) => (issue.fate = "transferred"), 0],
  [
    "is in another repository",
    ({ issue, world }) => Object.assign(issue, { repository: world.create("acme/b", 2) }),
    0,
  ],
  ["was deleted", ({ issue }) => (issue.fate = "deleted"), 0],
  [
    "is known to be out of the source",
    (place) => {
      const { observation } = place.ticket();
      const item = { ...observation.item, isInSource: false } as Ticket["observation"]["item"];
      place.change({ observation: { ...observation, item } });
    },
    0,
  ],
  // Nobody knows yet.
  ["does not come, although it is there", ({ issue }) => (issue.answer = "lost"), 2],
  [
    "does not come, while another repository has the old name",
    ({ issue, world }) => {
      issue.answer = "lost";
      world.rename(issue.repository, "acme/new");
      world.open(world.create("acme/a", 2), 41).fate = "deleted";
    },
    2,
  ],
  ["comes in another form", ({ issue }) => (issue.answer = "strange"), 2],
  ["is in a repository without access", ({ issue }) => (issue.repository.isVisible = false), 2],
])("nothing is written in a ticket that %s", async ([, act, left]) => {
  const place = await owing(claim, removal);
  const { tracker, ticket } = place;
  act(place);
  await place.pass(0);
  expect(tracker.written).toEqual([]);
  expect(ticket().effects).toHaveLength(left);
});

test("a ticket that leaves right after the sending owes nothing more", async () => {
  const place = await owing(removal, close);
  const { tracker, issue, ticket } = place;
  // It is written first.
  tracker.beforeWriting = () => queueMicrotask(() => (issue.fate = "transferred"));
  await place.create().send();
  expect(tracker.written).toHaveLength(1);
  expect(ticket().effects).toEqual([]);
});

test("a claim that was still uncertain when the Work ended is not sent again", async () => {
  const place = await owing(claim);
  const { tracker, ticket, times } = place;
  tracker.fates.push("vanished");
  await place.pass(0);
  place.change({ open: null });
  await place.pass(3600);
  expect(times()).toEqual([]);
  expect(ticket().effects).toEqual([]);
});

test.for<[string, (place: Place) => void]>([
  ["the Work ended", (place) => place.change({ open: null })],
  [
    "the ticket left the source",
    (place) => {
      const observation = { ...place.ticket().observation, item: { kind: "gone" } as const };
      place.change({ observation });
    },
  ],
])("what stopped does not stay there when %s", async ([, act]) => {
  const place = await owing(claim);
  const { tracker, ticket } = place;
  tracker.fates.push("refused");
  await place.pass(60);
  expect(ticket().effects).toHaveLength(1);
  tracker.asked.length = 0;
  act(place);
  await place.pass(0);
  expect(ticket().effects).toEqual([]);
  expect(tracker.asked).toEqual([]);
});

test("one more step is only for what stopped", async () => {
  const place = await owing(removal, close);
  const { tracker, ticket, id } = place;
  tracker.fates.push("refused", "not-sent");
  await place.create().send();
  place.create().tryAgain(id);
  expect(ticket().effects.map(({ nextAt }) => nextAt)).toEqual([at("10:00:00"), at("10:00:10")]);
});

test("a stop in the middle of a step takes none", async () => {
  const place = await owing(claim);
  const { tracker, ticket } = place;
  const [effect] = ticket().effects;
  const during: ((stop: () => void) => void)[] = [
    (stop) => (tracker.wait = async () => stop()),
    (stop) => {
      tracker.wait = async () => {};
      tracker.beforeWriting = stop;
      tracker.fates.push("not-sent");
    },
  ];
  for (const act of during) {
    const { stopping, send } = place.create();
    act(() => stopping.abort());
    expect(await send()).toEqual([null]);
    expect(ticket().effects).toEqual([effect]);
  }
});

test("a clock that goes back does not hold an effect", async () => {
  const place = await owing(removal);
  const { ticket, issue } = place;
  const [effect] = ticket().effects;
  place.change({ effects: [{ ...effect!, steppedAt: at("13:00:00"), nextAt: at("13:30:00") }] });
  await place.pass(0);
  expect(issue.labels).toEqual(["bug"]);
});

test("a busy ticket is read in several steps, up to 3 readings in each, also if comments are deleted between them", async () => {
  const place = await owing(claim);
  const { tracker, issue, world, ticket, times } = place;
  const say = (index: number) =>
    world.comment(
      issue,
      person,
      `text ${index}`,
      at(`10:00:0${index % 10}`).replace("10:00", `09:${10 + Math.floor(index / 10)}`),
    );
  for (let index = 0; index < 350; index += 1) say(index);
  tracker.fates.push("lost");
  const process = place.create();
  const readings = async (seconds: number) => {
    tracker.asked.length = 0;
    await place.pass(seconds, process);
    return tracker.asked.length;
  };
  // The whole reading takes two steps before the sending, and two after it.
  expect(await readings(0)).toBe(3);
  expect(times()).toEqual([]);
  expect(await readings(10)).toBe(3);
  expect(times()).toEqual(["10:00:10"]);
  expect(await readings(20)).toBe(3);
  // With numbered pages, the comment of the Factory would now be in one that was already read.
  issue.comments.splice(0, 150);
  expect(await readings(30)).toBe(3);
  expect(ticket().effects).toEqual([]);
  expect(times()).toHaveLength(1);
});

test("a page that says nothing of the next one proves no absence", async () => {
  const place = await owing(claim);
  const { tracker, issue, world, ticket } = place;
  for (let index = 0; index < 150; index += 1)
    world.comment(issue, person, "at the same second", at("09:00:00"));
  await place.pass(3600);
  expect(tracker.written).toEqual([]);
  expect(ticket().effects).toMatchObject([{ sending: null, pass: null }]);
});

test("the comments that were read for one effect are not read again for the next", async () => {
  const place = await owing(claim);
  const { tracker, issue, world, ticket, id } = place;
  world.comment(issue, person, "Hi", at("09:00:00"));
  await place.pass(0);
  expect(ticket().commentsReadTo).toBe("2026-12-26T09:00:00Z");
  tracker.asked.length = 0;
  place.create().owe(id, cancellation);
  await place.pass(0);
  expect(tracker.asked[1]?.what).toBe("comments from 2026-12-26T09:00:00Z");
});

const everything = [claim, removal, cancellation, close] as const;
/** The writes in the records, and each thing asked of GitHub. */
const outcomes = { answered: 16, lost: 12, vanished: 12 } as const;
test.for(Object.entries(outcomes))(
  "with every first sending %s, there are as many points as the falls below: %i",
  async ([fate, points]) => {
    const { tracker, writes, create } = await owing(...everything);
    tracker.fates.push(...everything.map(() => fate as Fate));
    writes.done = 0;
    await create().send();
    expect(writes.done).toBe(points);
  },
);

test.for(
  Object.entries(outcomes).flatMap(([fate, points]) =>
    Array.from({ length: points + 1 }, (_, last) => [fate as Fate, last, points] as const),
  ),
)(
  "with every first sending %s, a fall at point %i of %i writes nothing twice",
  async ([fate, last]) => {
    const place = await owing(...everything);
    const { tracker, writes, issue, ticket } = place;
    tracker.fates.push(...everything.map(() => fate));
    writes.done = 0;
    writes.last = last;
    await place
      .create()
      .send()
      .catch(() => {});
    expect(writes.done).toBe(last);
    writes.last = Number.POSITIVE_INFINITY;
    await place.pass(10 * 60);
    expect(ticket().effects).toEqual([]);
    expect(publicationsIn(issue)).toBe(2);
    expect(issue).toMatchObject({ labels: ["bug"], isOpen: false });
  },
);

test("a ticket that cannot be read is told, and holds nobody", async () => {
  const place = await owing(claim);
  const { kept, id } = place;
  const { send } = place.create();
  kept.damaged.add(id);
  await expect(send()).rejects.toThrow(`the ticket ${idOf(place.issue)} cannot be read`);
});
