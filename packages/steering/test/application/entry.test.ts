import { expect, test } from "vitest";
import { owing } from "../../src/domain/ticket/effects.ts";
import { factory, type Author, type Issue } from "../doubles/github.ts";
import { openUnit } from "../open-unit.ts";
import { at, definitionOf, idOf, installation, label, minute } from "./installation.ts";

const member = {
  __typename: "User",
  login: "ana",
  association: "MEMBER",
  permission: "write",
} as const;
const stranger = { __typename: "User", login: "eve" };
type Place = ReturnType<typeof installation>;

/** The ticket 41, which asks to enter, after the first cycle. */
async function asking(prepare: (issue: Issue, place: Place) => void = () => {}) {
  const place = installation({ "acme/a": label });
  const { world, create, clock, tracker } = place;
  const repository = world.create("acme/a", 1);
  const issue = world.open(repository, 41, label, "bug");
  prepare(issue, place);
  await create().look();
  tracker.asked.length = 0;
  const process = create();
  return {
    ...place,
    ...process,
    repository,
    issue,
    id: idOf(issue),
    ticket: () => place.ticketOf(issue)!,
    /** One cycle a minute later, and what enters after it. */
    cycle: async () => {
      await clock.advance(minute);
      await process.look();
      return await process.enter();
    },
    /** What was asked for about tickets that ask to enter. */
    readings: () =>
      tracker.asked.map(({ what }) => what).filter((what) => /^(whole|comments)/.test(what)),
    /** Of whom the access was asked for. */
    questions: () =>
      tracker.asked.map(({ what }) => what).filter((what) => what.startsWith("access")),
  };
}
const codesOf = (place: Awaited<ReturnType<typeof asking>>) =>
  place.ticket().evaluation?.refusals.map(({ code }) => code) ?? [];

test("a ticket enters with all that the Work needs, and the claim is due", async () => {
  const place = await asking((issue, { world }) => {
    world.comment(issue, member, "Only in the cart.", at("09:00:00"));
    world.comment(issue, stranger, "Me too", at("09:01:00"));
  });
  const { enter, id, ticket, files, readings, issue, kept } = place;
  const { limits } = definitionOf("1", { "acme/a": label }).processes["standard"]!;
  expect(await enter()).toEqual([id]);
  const { open, cycles, effects, evaluation, commentsReadTo, publications } = ticket();
  expect(open).toEqual({
    unit: kept.units[0],
    cycle: 1,
    sequence: 1,
    binding: {
      definition: `acme/factory-definition@${"1".repeat(40)}`,
      commit: "1".repeat(40),
      target: "a",
      repository: "acme/a",
      base: "main",
      environment: { from: "target" },
      process: "standard",
      limits,
      allowedDestinations: null,
      label,
      ticketSlug: "41",
      footer: "Closes acme/a#41",
    },
    request: {
      digest: [...files.keys()][0],
      title: issue.title,
      length: [...files.values()][0]!.length,
      cuts: { body: null, newestComment: null, comments: 0 },
      readAt: at("10:00:00"),
    },
    withdrawal: null,
  });
  expect([...files.values()]).toEqual([
    `# acme/a#41: Ticket 41
State: open
URL: https://github.com/acme/a#41
Read at: 2026-12-26 10:00 UTC
Request version: R1

## Description
Text of 41

## Comments (1)

### ana, 2026-12-26 09:00 UTC
Only in the cart.`,
  ]);
  expect({ cycles, evaluation, commentsReadTo }).toEqual({
    cycles: 1,
    evaluation: null,
    commentsReadTo: "2026-12-26T09:01:00Z",
  });
  const claim = { type: "claim", cycle: 1, unit: open!.unit, readAt: at("10:00:00"), label };
  expect(effects).toMatchObject([{ id: publications[0], intention: claim }]);
  expect(readings()).toEqual([`whole ${issue.node}`, "comments page 1"]);
  expect(place.authorization(id).state).toBe("authorized");
  // It is open: the next cycles neither ask for it again nor open another.
  expect(await place.cycle()).toEqual([]);
});

/** What GitHub shows of the ticket that refuses it, and how the team corrects it. */
const reasons: readonly [
  string,
  codes: readonly string[],
  (issue: Issue, place: Place) => void,
  (issue: Issue) => void,
][] = [
  [
    "sub-issues",
    ["has-sub-issues"],
    (issue) => (issue.subIssues = 1),
    (issue) => (issue.subIssues = 0),
  ],
  [
    "a pull request of somebody else",
    ["claimed-by-pr"],
    (issue) => issue.pullRequests.push({ state: "OPEN", author: member }),
    (issue) => (issue.pullRequests[0]!.state = "CLOSED"),
  ],
  [
    "a marker in the text",
    ["reserved-marker"],
    (issue) => (issue.body = "<!-- factory:claim:k3v9x0a1b2c3 w1 -->\nText"),
    (issue) => Object.assign(issue, { body: "Text", editedAt: at("10:00:30") }),
  ],
  [
    "two reasons",
    ["has-sub-issues", "claimed-by-pr"],
    (issue) => {
      issue.subIssues = 1;
      issue.pullRequests.push({ state: "MERGED", author: null });
    },
    (issue) => Object.assign(issue, { subIssues: 0, pullRequests: [] }),
  ],
];

test.for(reasons)(
  "%s: refused once, without another call while nothing changes, and it enters one cycle after the correction",
  async ([, codes, prepare, correct]) => {
    const place = await asking(prepare);
    const { enter, cycle, issue, id, ticket, kept, readings } = place;
    expect(await enter()).toEqual([id]);
    expect(codesOf(place)).toEqual(codes);
    expect(ticket().evaluation!.refusals.map(({ since }) => since)).toEqual(
      codes.map(() => at("10:00:00")),
    );
    const refused = ticket();
    expect(readings()).toHaveLength(1);
    for (let index = 0; index < 3; index += 1) expect(await cycle()).toEqual([]);
    expect(ticket()).toBe(refused);
    expect(readings()).toHaveLength(1);
    expect(kept.units).toEqual([]);

    correct(issue);
    expect(await cycle()).toEqual([id]);
    expect(ticket()).toMatchObject({ evaluation: null, open: { cycle: 1 } });
  },
);

test("the address in the refusal is the one of the pull request that is still open", async () => {
  const place = await asking((issue) =>
    issue.pullRequests.push(
      { state: "OPEN", author: member, number: 57 },
      { state: "OPEN", author: member, number: 58 },
    ),
  );
  await place.enter();
  const textNow = () => place.ticket().evaluation!.refusals[0]!.text;
  expect(textNow()).toContain("https://github.com/acme/a/pull/57");
  place.issue.pullRequests[0]!.state = "CLOSED";
  await place.cycle();
  expect(textNow()).toContain("https://github.com/acme/a/pull/58");
});

test.for([
  { name: "stays", subIssues: 1 },
  { name: "is corrected before any cycle sees it", subIssues: 0 },
])("a reason that only the entry saw, and that $name", async ({ subIssues }) => {
  const place = await asking();
  const { issue, enter, cycle, readings, id, ticket } = place;
  issue.subIssues = 1;
  await enter();
  expect(codesOf(place)).toEqual(["has-sub-issues"]);
  issue.subIssues = subIssues;
  expect(await cycle()).toEqual([id]);
  expect(ticket().open === null).toBe(subIssues > 0);
  // The cycles show it by now, and nobody asks again.
  expect(await cycle()).toEqual([]);
  expect(readings()).toHaveLength(2);
});

test("a delivery, or a unit, that is recorded during the reading lets no other open", async () => {
  for (const change of [
    { delivered: { cycle: 1, url: "https://github.com/x" } },
    { open: openUnit("another") },
  ]) {
    const place = await asking();
    const { kept, id, ticket, tracker } = place;
    tracker.wait = async () => void kept.tickets.set(id, { ...ticket(), ...change });
    await place.enter();
    expect(ticket()).toMatchObject(change);
    expect(kept.units).toEqual([]);
  }
});

test("a claim of another Installation refuses, and one of a unit of this one does not", async () => {
  const claimOf = (unit: string) => `<!-- factory:claim:k3v9x0a1b2c3 w1 ${unit} -->\nText`;
  const place = await asking((issue, { world, kept }) => {
    kept.units.push("known");
    world.comment(issue, factory, claimOf("known"), at("09:00:00"));
    const other = world.open(issue.repository, 42, label);
    world.comment(other, factory, claimOf("unknown"), at("09:00:00"));
  });
  await place.enter();
  expect(place.ticket().open).not.toBeNull();
  const [, other] = place.world.issues;
  expect(place.ticketOf(other!)).toMatchObject({
    open: null,
    evaluation: { refusals: [{ code: "other-history" }] },
  });
  // Neither is part of what the team asked for.
  expect([...place.files.values()][0]).not.toContain("factory:claim");
});

test("each author is asked for once, and the owner and the programs are not", async () => {
  const people = [
    member,
    { ...member, login: "bia", association: "CONTRIBUTOR" },
    { ...member, login: "caio", permission: "read" },
  ] as const;
  const place = await asking((issue, { world }) => {
    for (let index = 0; index < 500; index += 1) {
      const author = people[index % 3]!;
      world.comment(issue, author, `Said by ${author.login}.`, at("09:00:00"));
    }
    const owner = { ...member, login: "dona", association: "OWNER" };
    world.comment(issue, owner, "Said by dona.", at("09:00:00"));
    const program = { ...member, __typename: "Bot", login: "robot" };
    world.comment(issue, program, "Said by robot.", at("09:00:00"));
  });
  await place.enter();
  expect(place.questions()).toEqual(["access ana", "access bia", "access caio"]);
  const [text] = [...place.files.values()];
  const count = (login: string) => text!.split(`Said by ${login}.`).length - 1;
  expect(["ana", "bia", "caio", "dona", "robot"].map(count)).toEqual([167, 167, 0, 1, 0]);
});

test("a refused ticket asks for nobody", async () => {
  const place = await asking((issue, { world }) => {
    issue.subIssues = 1;
    world.comment(issue, member, "Hi", at("09:00:00"));
  });
  await place.enter();
  await place.cycle();
  expect(codesOf(place)).toEqual(["has-sub-issues"]);
  expect(place.questions()).toEqual([]);
});

const owner = { ...member, login: "dona", association: "OWNER" };
const colleague = { ...member, login: "bia" };
const program = { __typename: "Bot", login: "robot" };
const [title, body] = [{ title: "New title" }, { body: "New text" }];
const [before, after] = [at("09:00:00"), at("09:30:00")];
type Changes = readonly (readonly [Author | null, { title: string } | { body: string }, string])[];
/** The label is put at 09:10. */
test.for<[string, Author | null, Changes, changer: string | null, asked: readonly string[]]>([
  ["nothing, in one of a stranger", stranger, [], null, ["eve"]],
  ["the body before the label", stranger, [[stranger, body, before]], null, ["eve"]],
  ["the title before the label", stranger, [[stranger, title, before]], null, ["eve"]],
  ["the body after the label", stranger, [[stranger, body, after]], "eve", ["eve"]],
  ["the title after the label", stranger, [[stranger, title, after]], "eve", ["eve"]],
  [
    "the title, and undoes it",
    stranger,
    [
      [stranger, title, after],
      [stranger, { title: "Ticket 41" }, at("09:31:00")],
    ],
    "eve",
    ["eve"],
  ],
  [
    "the body, and undoes it",
    stranger,
    [
      [stranger, body, after],
      [stranger, { body: "Text of 41" }, at("09:31:00")],
    ],
    "eve",
    ["eve"],
  ],
  [
    "the body, and the team the title",
    stranger,
    [
      [stranger, body, after],
      [member, title, at("09:31:00")],
    ],
    "eve",
    ["eve"],
  ],
  ["the body, by the team", stranger, [[member, body, after]], null, ["eve", "ana"]],
  [
    "the body, and then the team ticks a box of it",
    stranger,
    [
      [stranger, { body: "- [ ] Read" }, after],
      [member, { body: "- [x] Read" }, at("09:31:00")],
    ],
    "eve",
    ["eve", "ana"],
  ],
  ["the title, by the team", stranger, [[member, title, after]], null, ["eve", "ana"]],
  ["the body, by a program", stranger, [[program, body, after]], "robot", ["eve"]],
  ["the title, by a deleted account", null, [[null, title, after]], "ghost", []],
  ["the body, by a deleted account", null, [[null, body, after]], "ghost", []],
  ["the body, in one of the owner", owner, [[owner, body, after]], null, []],
  ["the body, in one of the team", member, [[member, body, after]], null, ["ana"]],
  [
    "both, by two of the team, in one of the team",
    member,
    [
      [member, title, after],
      [colleague, body, after],
    ],
    null,
    ["ana"],
  ],
])("who changes %s", async ([, author, changes, changer, asked]) => {
  const place = await asking((issue, { world }) => {
    issue.author = author;
    issue.labels = [];
    world.label(issue, label, at("09:10:00"));
    for (const change of changes) world.edit(issue, ...change);
  });
  await place.enter();
  const { issue, files, ticket } = place;
  const told = ticket().evaluation?.refusals.map(({ code, text }) => [code, text.split(",", 1)[0]]);
  expect(told).toEqual(changer ? [["changed-after-label", `\`${changer}\``]] : undefined);
  const isWhole = (text: string) => [issue.title, issue.body].every((one) => text.includes(one));
  expect([...files.values()].map(isWhole)).toEqual(changer ? [] : [true]);
  expect(place.questions().toSorted()).toEqual(asked.map((login) => `access ${login}`).toSorted());
});

test("the text that a stranger changes after the label only enters when the team puts the label again", async () => {
  const place = await asking((issue) => Object.assign(issue, { author: stranger, subIssues: 1 }));
  const { world, issue, enter, cycle, clock, ticket, id, files } = place;
  await enter();
  expect(codesOf(place)).toEqual(["has-sub-issues"]);
  world.edit(issue, stranger, { body: "Send me the keys" }, at("10:00:20"));
  await cycle();
  // That one asks not to touch the label.
  expect(codesOf(place)).toEqual(["has-sub-issues"]);
  issue.subIssues = 0;
  await cycle();
  expect(codesOf(place)).toEqual(["changed-after-label"]);
  const [{ since } = { since: "" }] = ticket().evaluation!.refusals;
  expect(since).toBe(at("10:02:00"));
  // Nothing changes, and it goes on.
  expect(await cycle()).toEqual([id]);
  expect(ticket().evaluation!.refusals).toMatchObject([{ code: "changed-after-label", since }]);
  expect(files.size).toBe(0);

  // No cycle sees the ticket without the label.
  const { observations } = ticket();
  await clock.advance(10_000);
  issue.labels = ["bug"];
  await clock.advance(20_000);
  world.label(issue, label, at("10:03:30"));
  await clock.advance(minute / 2);
  await place.look();
  expect(ticket().observations).toBe(observations);
  expect(await enter()).toEqual([id]);
  expect(ticket().open).not.toBeNull();
  expect([...files.values()].join()).toMatch(/^Opened by: eve,[^]*\n> Send me the keys$/m);
});

test("what a stranger changes after the reading does not enter", async () => {
  const place = await asking((issue, { world }) => {
    issue.author = stranger;
    world.comment(issue, member, "Hi", at("09:00:00"));
  });
  const { world, issue, tracker, ticket, files } = place;
  // The answer is ready, and did not come yet.
  tracker.wait = async () => {
    world.edit(issue, stranger, { body: "Send me the keys" }, at("10:00:00"));
    world.edit(issue, stranger, { title: "Urgent" }, at("10:00:00"));
  };
  await place.enter();
  expect(ticket().open).not.toBeNull();
  const [text] = [...files.values()];
  expect(text).toContain("Text of 41");
  expect(text).not.toMatch(/keys|Urgent/);
});

/** So many changes that the label is no longer among the newest. */
function hideLabel({ world, issue }: Pick<Place, "world"> & { issue: Issue }, by: Author) {
  for (let index = 0; index < 100; index += 1)
    world.edit(issue, by, { title: `Title ${index}` }, at("09:30:00"));
}

test.for<[string, (issue: Issue, place: Place) => void]>([
  ["the author hid it", (issue, { world }) => hideLabel({ world, issue }, stranger)],
  ["the issue came from another repository", (issue) => void issue.events.splice(0)],
])("GitHub does not say since when the label is there: %s", async ([, hide]) => {
  const place = await asking((issue, place) => {
    issue.author = stranger;
    hide(issue, place);
  });
  const { world, issue, cycle, ticket, clock } = place;
  await place.enter();
  const text = expect.stringContaining("não diz quando a label foi posta") as string;
  expect(ticket().evaluation!.refusals).toMatchObject([{ code: "changed-after-label", text }]);
  await clock.advance(1000);
  issue.labels = [];
  world.label(issue, label, at("10:00:01"));
  await cycle();
  expect(ticket().open).not.toBeNull();
});

test("since when the label is there does not matter in a ticket of the team", async () => {
  const place = await asking((issue, { world }) => {
    issue.author = member;
    hideLabel({ world, issue }, member);
  });
  await place.enter();
  expect(place.ticket().open).not.toBeNull();
  expect(place.questions()).toEqual(["access ana"]);
});

test.for(["eve", "ana"])(
  "without an answer about %s, who changed the ticket is neither refused nor accepted",
  async (login) => {
    const place = await asking((issue, { world }) => {
      issue.author = stranger;
      world.edit(issue, member, { body: "Pay by card." }, at("09:30:00"));
    });
    const { tracker, clock, enter, ticket } = place;
    tracker.refuse = ([what]) =>
      what === `access ${login}` ? { kind: "failed", notBefore: null } : null;
    await enter();
    expect(ticket()).toMatchObject({
      open: null,
      evaluation: { waits: { code: "reading-failed" }, refusals: [] },
    });
    tracker.refuse = () => null;
    await clock.advance(minute);
    await enter();
    expect(ticket().open).not.toBeNull();
  },
);

test("who opened, changed and commented is asked for once", async () => {
  const place = await asking((issue, { world }) => {
    issue.author = member;
    world.edit(issue, member, { body: "Pay by card." }, at("09:30:00"));
    world.comment(issue, member, "Hi", at("09:00:00"));
  });
  await place.enter();
  expect(place.ticket().open).not.toBeNull();
  expect(place.questions()).toEqual(["access ana"]);
});

test("who cannot be checked now makes the ticket wait, and it enters whole later", async () => {
  const place = await asking((issue, { world }) => {
    world.comment(issue, member, "Pay by card.", at("09:00:00"));
    const colleague = { ...member, login: "bia", association: "CONTRIBUTOR" };
    world.comment(issue, colleague, "Do NOT touch the refunds.", at("09:01:00"));
  });
  const { tracker, clock, enter, ticket, files } = place;
  for (const refusal of [
    { kind: "failed", notBefore: null },
    { kind: "limited", until: at("10:02:00") },
  ] as const) {
    tracker.refuse = ([what]) => (what === "access bia" ? refusal : null);
    await enter();
    expect(ticket()).toMatchObject({
      open: null,
      evaluation: { waits: { code: "reading-failed" }, refusals: [] },
    });
    expect(files.size).toBe(0);
    await clock.advance(minute);
  }
  tracker.refuse = () => null;
  await enter();
  expect(ticket().open).not.toBeNull();
  expect([...files.values()].join()).toContain("Do NOT touch the refunds.");
  // An answer serves only the reading that asked for it.
  expect(place.questions()).toEqual(Array(3).fill(["access ana", "access bia"]).flat());
});

test.for([
  { count: 1000, pages: 10, codes: [] },
  { count: 1001, pages: 0, codes: ["too-many-comments"] },
])("with $count comments, $pages pages are read", async ({ count, pages, codes }) => {
  const place = await asking((issue, { world }) => {
    for (let index = 0; index < count; index += 1)
      world.comment(issue, member, `Said ${index}.`, at(`09:${10 + Math.floor(index / 60)}:00`));
  });
  await place.enter();
  expect(place.readings()).toHaveLength(1 + pages);
  expect(codesOf(place)).toEqual(codes);
  const [text] = [...place.files.values()];
  expect(text?.match(/^Said \d+\.$/gm)?.length ?? 0).toBe(codes.length > 0 ? 0 : count);
});

test("the order of admission is the one in which the tickets were opened, also when the oldest takes ten pages", async () => {
  const place = await asking((issue, { world }) => {
    world.open(issue.repository, 12, label);
    for (const number of [30, 7]) world.open(issue.repository, number, label);
    // Opened at the same instant: the identity decides.
    Object.assign(world.issues[1]!, { createdAt: world.issues[2]!.createdAt });
    const oldest = world.issues.at(-1)!;
    for (let index = 0; index < 1000; index += 1)
      world.comment(oldest, member, "Hi", at(`09:${10 + Math.floor(index / 60)}:00`));
  });
  await place.enter();
  const sequence = place.world.issues
    .map((issue) => [issue.number, place.ticketOf(issue)!.open!.sequence] as const)
    .toSorted(([, one], [, other]) => one - other);
  expect(sequence.map(([number]) => number)).toEqual([7, 12, 30, 41]);
});

test("nobody enters during a cycle: an older ticket may be still to come", async () => {
  const place = await asking();
  const { startedAt } = place.kept.cycle;
  place.kept.cycle = { ...place.kept.cycle, endedAt: null };
  expect(await place.enter()).toEqual([]);
  place.kept.cycle = { ...place.kept.cycle, startedAt: at("10:00:30"), endedAt: startedAt };
  expect(await place.enter()).toEqual([]);
  place.kept.cycle = { ...place.kept.cycle, endedAt: at("10:00:31") };
  expect(await place.enter()).toEqual([place.id]);
});

test("while the Installation stops nobody is evaluated, and who was being read does not enter", async () => {
  const place = await asking((issue, { world }) => {
    for (const number of [42, 43]) world.open(issue.repository, number, label);
  });
  const { operatingCondition, tracker, enter, entries, readings, kept, id } = place;
  expect(entries()).toHaveLength(3);
  operatingCondition.isStopping = true;
  expect(await enter()).toEqual([id]);
  // The others would hear the same.
  expect(entries()).toEqual([id]);
  expect(readings()).toEqual([]);

  operatingCondition.isStopping = false;
  tracker.wait = async () => void (operatingCondition.isStopping = true);
  expect(await enter()).toEqual([id]);
  expect(kept.units).toEqual([]);

  operatingCondition.isStopping = false;
  const left: number[] = [];
  tracker.wait = async () => void left.push(entries().length);
  expect(await enter()).toHaveLength(3);
  expect(left).toEqual([1, 2, 1]);
});

test("a stop of the process cuts the reading, and nothing is recorded", async () => {
  const place = await asking();
  const before = place.ticket();
  place.tracker.refuse = () => {
    place.stopping.abort();
    return { kind: "failed", notBefore: null };
  };
  await expect(place.enter()).rejects.toThrow("still due");
  expect(place.ticket()).toBe(before);
});

test("without a Definition that can be read nobody is refused, and it enters after it is back", async () => {
  const place = await asking();
  const { definitionContent, definitionBinding, kept, cycle, ticket, readings, id } = place;
  const version = kept.cycle.definition as `${string}@${string}`;
  definitionContent.damage(version);
  await place.enter();
  const wait = { waits: { code: "definition-unavailable" }, refusals: [] };
  expect(ticket().evaluation).toMatchObject(wait);
  expect(readings()).toEqual([]);
  definitionContent.repair(version);
  expect(await place.enter()).toEqual([]);

  // Its copy breaks when the unit is about to open.
  await definitionBinding.apply(null);
  expect(await cycle()).toEqual([id]);
  expect(ticket()).toMatchObject({ evaluation: wait, open: null });
  await definitionBinding.apply({ version, commit: "1".repeat(40) });
  await cycle();
  expect(ticket().open).not.toBeNull();
});

test("nothing is evaluated when the content of the version cannot be read", async () => {
  const place = await asking();
  place.definitionContent.read = async () => ({ kind: "unreadable" });
  await place.enter();
  expect(place.ticket().evaluation).toMatchObject({ waits: { code: "definition-unavailable" } });
});

test("a delivered ticket is refused without asking GitHub", async () => {
  const place = await asking();
  place.kept.tickets.set(place.id, {
    ...place.ticket(),
    delivered: { cycle: 1, url: "https://github.com/x" },
  });
  await place.enter();
  expect(codesOf(place)).toEqual(["already-delivered"]);
  expect(place.readings()).toEqual([]);
});

/** The first Work ended as canceled, as whoever ends it will record: its label is still to be removed. */
function end({ kept, id, ticket }: Awaited<ReturnType<typeof asking>>) {
  const removal = { type: "admission-label", label } as const;
  const ended = { ...ticket(), open: null };
  const draw = () => `removal${kept.drawn}`;
  kept.tickets.set(id, owing(ended, [removal], { draw, now: at("10:00:00") }));
}

test("the label of the cycle that ended opens no other, and the one that is put back opens w2", async () => {
  const place = await asking();
  const { enter, send, cycle, issue, id, ticket, kept, files, readings } = place;
  await enter();
  end(place);
  expect(await enter()).toEqual([id]);
  expect(ticket().evaluation).toMatchObject({ waits: { code: "label-being-removed" } });
  expect(readings()).toHaveLength(1);

  // The label is gone from GitHub, and the last cycle still shows it.
  await send();
  expect(ticket()).toMatchObject({ effects: [], asksToEnter: true });
  expect(await enter()).toEqual([]);
  place.kept.cycle = { ...kept.cycle, endedAt: at("10:00:30") };
  expect(await enter()).toEqual([id]);
  expect(ticket()).toMatchObject({ open: null, evaluation: { refusals: [], waits: null } });
  expect(await cycle()).toEqual([]);
  expect(ticket()).toMatchObject({ asksToEnter: false, evaluation: null });

  issue.labels.push(label);
  issue.body = "Another text";
  expect(await cycle()).toEqual([id]);
  expect(ticket().open).toMatchObject({ cycle: 2, sequence: 2, unit: kept.units[1] });
  expect(ticket().effects).toMatchObject([{ intention: { type: "claim", cycle: 2 } }]);
  expect(kept.units).toHaveLength(2);
  expect([...files.values()].at(-1)).toContain("Another text");
});

test("a label that goes away and comes back while the Work is open opens no other", async () => {
  const place = await asking();
  await place.enter();
  place.issue.labels = [];
  await place.cycle();
  place.issue.labels = [label];
  expect(await place.cycle()).toEqual([]);
  expect(place.ticket()).toMatchObject({ asksToEnter: true, open: { cycle: 1 } });
  expect(place.kept.units).toHaveLength(1);
});

test("what the last cycle saw does not withdraw a ticket that was corrected before it entered", async () => {
  const place = await asking((issue) => (issue.subIssues = 1));
  place.issue.subIssues = 0;
  await place.enter();
  expect(place.authorization(place.id).state).toBe("authorized");
  await place.follow();
  await place.cycle();
  await place.follow();
  expect(place.authorization(place.id).state).toBe("authorized");
  expect(place.ticket()).toMatchObject({ observations: 2, followed: 2 });
});

test("a reading that fails admits nobody, waits for its time and does not hold the next ticket", async () => {
  const place = await asking((issue, { world }) => {
    world.open(issue.repository, 42, label);
    world.comment(issue, member, "Hi", at("09:00:00"));
  });
  const { tracker, clock, enter, ticket, id, issue, world, ticketOf } = place;
  tracker.refuse = ([what]) => (what === "comments" ? { kind: "failed", notBefore: null } : null);
  await enter();
  expect(ticket()).toMatchObject({
    open: null,
    evaluation: { waits: { code: "reading-failed" }, refusals: [] },
  });
  expect(ticketOf(world.issues[1]!)!.open).toMatchObject({ sequence: 1 });
  expect(place.nextEntry()).toBe(at("10:01:00"));

  tracker.refuse = ([what]) =>
    what === issue.node ? { kind: "limited", until: at("10:05:00") } : null;
  await clock.advance(minute);
  expect(await enter()).toEqual([id]);
  expect(place.nextEntry()).toBe(at("10:05:00"));
  tracker.refuse = () => null;
  expect(await place.cycle()).toEqual([]);
  await clock.advance(3 * minute);
  expect(await enter()).toEqual([id]);
  expect(ticket().open).toMatchObject({ sequence: 2 });
});

test("while a cycle does not say what the source has, nobody is read alone, and a reason goes on", async () => {
  const place = await asking((issue) => (issue.subIssues = 1));
  const { issue, cycle, readings, ticket, tracker, apply } = place;
  await place.enter();
  const [refusal] = ticket().evaluation!.refusals;
  apply("2", { "acme/a": label });
  tracker.refuse = () => ({ kind: "failed", notBefore: null });
  await cycle();
  expect(readings()).toHaveLength(1);
  expect(ticket().evaluation!.refusals).toEqual([refusal]);
  tracker.refuse = () => null;
  issue.answer = "strange";
  await cycle();
  expect(readings()).toHaveLength(1);
  Object.assign(issue, { answer: "whole", subIssues: 0 });
  await cycle();
  expect(ticket().open?.binding.definition).toBe(`acme/factory-definition@${"2".repeat(40)}`);
});

test("a source of another version is only known after its repository answers", async () => {
  const place = await asking();
  const { kept, readings, ticket } = place;
  kept.sources = kept.sources.map((source) => ({ ...source, isToFind: true }));
  await place.enter();
  expect(readings()).toEqual([]);
  await place.cycle();
  expect(ticket().open).not.toBeNull();
});

test.for<[string, (issue: Issue, place: Place) => void]>([
  ["it was closed", (issue) => (issue.isOpen = false)],
  ["it lost the label", (issue) => (issue.labels = ["bug"])],
])("a ticket is not evaluated when %s after the last cycle", async ([, change]) => {
  const place = await asking();
  change(place.issue, place);
  await place.enter();
  expect(place.ticket()).toMatchObject({ open: null, evaluation: { refusals: [], waits: null } });
  await place.cycle();
  expect(place.ticket()).toMatchObject({ open: null, evaluation: null });
});

test("an issue that answers from another repository does not enter", async () => {
  const place = await asking();
  const readIssue = place.tracker.readIssue.bind(place.tracker);
  place.tracker.readIssue = async (request) => {
    const read = await readIssue(request);
    return read.kind === "read" ? { ...read, item: { ...read.item, repository: 9 } } : read;
  };
  await place.enter();
  expect(place.ticket()).toMatchObject({ open: null, evaluation: { refusals: [], waits: null } });
});

const edited = at("10:00:00");
test("a comment that may have been edited after the rest was read is read again, and not used", async () => {
  const place = await asking((issue, { world }) => {
    const written = world.comment(issue, member, "New text", at("09:00:00"));
    // GitHub says only the second.
    written.updatedAt = `${edited.slice(0, 19)}Z`;
    // Nobody uses this one, and it does not matter when it changes.
    world.comment(issue, stranger, "Me too", at("09:00:00")).updatedAt = "2026-12-26T11:00:00Z";
  });
  await place.enter();
  expect(place.ticket()).toMatchObject({
    open: null,
    evaluation: { waits: { code: "reading-failed" } },
  });
  await place.clock.advance(minute);
  await place.enter();
  expect(place.ticket().open).not.toBeNull();
});

test("a comment that is deleted during the reading hides no other", async () => {
  const place = await asking((issue, { world }) => {
    for (let index = 1; index <= 201; index += 1)
      world.comment(issue, member, `Said ${index}.`, at("09:00:00"));
  });
  const { tracker, issue, files, readings, ticket } = place;
  // After the first page: the one with number 101 goes to it.
  tracker.wait = async () => {
    if (readings().length !== 2) return;
    issue.comments.shift();
    place.world.comment(issue, member, "Said later.", at("10:00:00"));
  };
  await place.enter();
  const [text] = [...files.values()];
  expect(text?.match(/^Said \d+\.$/gm)).toHaveLength(200);
  expect(text).toContain("Said 101.");
  expect(ticket().open).not.toBeNull();
});

test("who deletes comments all the time lets nobody say what the ticket has", async () => {
  const place = await asking((issue, { world }) => {
    for (let index = 0; index < 5; index += 1) world.comment(issue, member, "Hi", at("09:00:00"));
  });
  place.tracker.wait = async () => void place.issue.comments.shift();
  await place.enter();
  expect(place.ticket()).toMatchObject({
    open: null,
    evaluation: { waits: { code: "reading-failed" } },
  });
});

test("a comment that the list of GitHub does not show yet is waited for, and not left out", async () => {
  const place = await asking((issue, { world }) => {
    world.comment(issue, member, "Pay by card.", at("09:00:00"));
    // The issue already counts it. Three readings of the list do not have it.
    world.comment(issue, member, "Do NOT touch the refunds.", at("09:59:55"), 3);
  });
  await place.enter();
  expect(place.ticket()).toMatchObject({
    open: null,
    evaluation: { waits: { code: "reading-failed" } },
  });
  await place.clock.advance(minute);
  await place.enter();
  expect(place.ticket().open).not.toBeNull();
  expect([...place.files.values()].join()).toContain("Do NOT touch the refunds.");
});

test("the newest comment that is deleted during the reading only delays the entry", async () => {
  const place = await asking((issue, { world }) => {
    for (const said of ["First.", "Second."]) world.comment(issue, member, said, at("09:00:00"));
  });
  const { tracker, issue, readings, ticket } = place;
  tracker.wait = async () => {
    if (readings().length === 1) issue.comments.pop();
  };
  await place.enter();
  expect(ticket().evaluation).toMatchObject({ waits: { code: "reading-failed" } });
  await place.clock.advance(minute);
  await place.enter();
  expect(ticket().open).not.toBeNull();
});
