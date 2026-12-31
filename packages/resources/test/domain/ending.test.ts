import { describe, expect, test } from "vitest";
import {
  awaitsCleaning,
  cease,
  clean,
  dismiss,
  giveUpOpening,
  holding,
  mayAct,
  maySendEnd,
  passLook,
  readsInstance,
  release,
  secondsToTry,
  sendEnd,
} from "../../src/domain/ending.ts";
import { see, seeAlive, vanish } from "../../src/domain/life.ts";
import { viewOf } from "../../src/domain/resource-view.ts";
import {
  begunOpening,
  concludeCreation,
  type Ending,
  type Resource,
} from "../../src/domain/resource.ts";
import { settleCreation } from "../../src/domain/uncertain-creation.ts";

const now = "2026-12-28T22:00:00.000Z";
const at = (time: string) => `2026-12-28T${time}.000Z`;
const creation = { at: at("21:00:00"), project: "prj_123", region: "us-east-1" };

const requested: Resource = {
  id: "S1",
  request: {
    id: "r1",
    owner: { type: "work", unit: "W1" },
    slot: "s1",
    image: { image: "m1", preparation: 1 },
  },
  auxiliary: null,
  provider: "main",
  openProtections: ["use", "preservation"],
  episodes: { open: null, closed: [] },
  discards: [],
  creation: null,
  instance: null,
  isUsed: false,
  contents: [],
  openingSince: null,
  isReady: false,
  isOffered: false,
  waiting: null,
  blocked: null,
  looks: null,
  returns: 0,
  check: null,
  ending: null,
  cessation: null,
  isCleaned: false,
  outcome: null,
  told: { execution: null, engineering: null },
};
const uncertain: Resource = { ...requested, creation };
const created: Resource = { ...uncertain, instance: "i-7" };
const opening: Resource = { ...created, openingSince: at("21:57:00") };
const ready: Resource = { ...opening, isReady: true };
const offered: Resource = { ...ready, isOffered: true };
const used: Resource = { ...offered, isUsed: true };
const neverCreated: Resource = { ...requested, outcome: "slot-unusable" };

const begun: Ending = {
  reason: "slot-unusable",
  looks: { since: now, done: 0, nextAt: now },
  sendings: [],
};
const ending: Resource = { ...offered, openProtections: [], ending: begun };
const didNotOpen: Resource = {
  ...opening,
  openProtections: [],
  ending: { ...begun, reason: "not-operable" },
};
const ended: Resource = { ...ending, cessation: "ended", outcome: "slot-unusable" };
const absent: Resource = { ...ended, cessation: "absent" };
const vanished: Resource = { ...offered, cessation: "ended", outcome: "vanished" };

/** It was sent once, and its third look comes next. */
const sentOnce: Ending = {
  ...begun,
  looks: { since: at("21:59:00"), done: 2, nextAt: at("22:00:00") },
  sendings: [at("21:59:00")],
};

test.each<{ what: string; resource: Resource; becomes: Resource }>([
  { what: "asked for, with nothing sent", resource: requested, becomes: neverCreated },
  {
    what: "refused by quota, and waiting",
    resource: { ...requested, waiting: "provider-limit" },
    becomes: { ...neverCreated, waiting: "provider-limit" },
  },
  { what: "without an answer to the creation", resource: uncertain, becomes: uncertain },
  {
    what: "created, and not open yet",
    resource: created,
    becomes: { ...created, openProtections: [], ending: begun },
  },
  {
    what: "open, and not offered",
    resource: ready,
    becomes: { ...ready, openProtections: [], ending: begun },
  },
  { what: "offered, and never used", resource: offered, becomes: ending },
  { what: "used", resource: used, becomes: used },
  {
    what: "ending because it did not open: only the reason changes",
    resource: { ...didNotOpen, ending: { ...sentOnce, reason: "not-operable" } },
    becomes: { ...didNotOpen, ending: sentOnce },
  },
  { what: "ending because of the slot", resource: ending, becomes: ending },
  { what: "stopped", resource: ended, becomes: ended },
  { what: "gone", resource: absent, becomes: absent },
  {
    what: "it vanished, and was never used",
    resource: vanished,
    becomes: { ...vanished, openProtections: [] },
  },
  {
    what: "it vanished in use",
    resource: { ...vanished, isUsed: true },
    becomes: { ...vanished, isUsed: true },
  },
  {
    what: "never created, for another reason",
    resource: { ...requested, outcome: "provider-failure" },
    becomes: { ...requested, outcome: "provider-failure" },
  },
])("the end of the slot of a sandbox: $what", ({ resource, becomes }) => {
  expect(dismiss(resource, now)).toEqual(becomes);
});

test.each<{ what: string; resource: Resource; acts: boolean }>([
  { what: "asked for, with nothing sent", resource: requested, acts: false },
  { what: "without an answer to the creation", resource: uncertain, acts: true },
  { what: "not open yet", resource: created, acts: true },
  { what: "used", resource: used, acts: true },
  { what: "without a proof of its end", resource: ending, acts: true },
  { what: "stopped, and still shown by the provider", resource: ended, acts: false },
  {
    what: "gone, with what it had inside still to be declared lost",
    resource: vanished,
    acts: false,
  },
  { what: "never created", resource: neverCreated, acts: false },
])("whether a stop waits for a sandbox: $what", ({ resource, acts }) => {
  expect(mayAct(resource)).toBe(acts);
});

const texts = {
  use: "Execução ainda usa a Sandbox.",
  preservation: "O progresso ainda não está guardado.",
  creation: "O provedor não confirmou se a Sandbox foi criada.",
  cessation: "O provedor não confirmou o fim da Sandbox.",
};
const both = [texts.use, texts.preservation];

test.each<{ what: string; resource: Resource; missing: readonly string[] }>([
  { what: "asked for", resource: requested, missing: both },
  { what: "without an answer to the creation", resource: uncertain, missing: [texts.creation] },
  { what: "it runs, with both protections", resource: used, missing: both },
  {
    what: "it runs, with the use open",
    resource: { ...used, openProtections: ["use"] },
    missing: [texts.use],
  },
  {
    what: "it runs, with the preservation open",
    resource: { ...used, openProtections: ["preservation"] },
    missing: [texts.preservation],
  },
  { what: "its end is under way", resource: ending, missing: [texts.cessation] },
  { what: "never created", resource: neverCreated, missing: [] },
  { what: "stopped, and still in the provider", resource: ended, missing: [] },
  { what: "gone", resource: absent, missing: [] },
  ...[ended, absent].flatMap((resource) => [
    {
      what: `${resource.cessation}, with both protections`,
      resource: { ...resource, openProtections: used.openProtections },
      missing: both,
    },
    {
      what: `${resource.cessation}, with the use open`,
      resource: { ...resource, openProtections: ["use"] as const },
      missing: [texts.use],
    },
    {
      what: `${resource.cessation}, with the preservation open`,
      resource: { ...resource, openProtections: ["preservation"] as const },
      missing: [texts.preservation],
    },
  ]),
])("what holds a slot: $what", ({ resource, missing }) => {
  expect(holding(resource).map(({ text }) => text)).toEqual(missing);
});

/** As the team sees it. */
const situationOf = (resource: Resource) => viewOf(resource).state;

describe("the situation of a sandbox", () => {
  const search = { at: now, windowMinutes: 5, isSlotInForce: true };
  const asked = {
    "the team asks, and a reading shows it stopped": "ended",
    "the team asks, and a reading does not find it": "absent",
  };
  const byItself = { "it stopped by itself": "ended", "it is gone by itself": "absent", ...asked };
  const read = { "a reading shows it stopped": "ended", "a reading does not find it": "absent" };
  const facts: Readonly<Record<string, (resource: Resource) => Resource>> = {
    "the slot ends": (resource) => dismiss(resource, now),
    "the program inside is called": (resource) => begunOpening(resource, now),
    "the program inside is not ready in its time": (resource) => giveUpOpening(resource, now),
    "both protections go away": (resource) =>
      resource.isOffered ? release(release(resource, "use", now), "preservation", now) : resource,
    "a look proves nothing": (resource) => passLook(resource, null, now),
    "the end is sent": (resource) => sendEnd(resource, now).aggregate,
    "a search finds it": (resource) => settleCreation(resource, { ...search, instance: "i-9" }),
    "a search does not find it, after the window": (resource) =>
      settleCreation(resource, { ...search, instance: null }),
    "it still runs": seeAlive,
    "it stopped by itself": (resource) => vanish(resource, "ended"),
    "it is gone by itself": (resource) => vanish(resource, "absent"),
    "a reading shows it stopped": (resource) => cease(resource, "ended"),
    "a reading does not find it": (resource) => cease(resource, "absent"),
    "the team asks, and a reading shows it stopped": (resource) => see(resource, "terminal", now),
    "the team asks, and a reading does not find it": (resource) => see(resource, "absent", now),
  };
  const next: readonly {
    readonly from: string;
    readonly resource: Resource;
    readonly to: Readonly<Record<string, string>>;
  }[] = [
    { from: "requested", resource: requested, to: { "the slot ends": "not-created" } },
    {
      from: "requested",
      resource: uncertain,
      to: {
        "a search finds it": "ending",
        "a search does not find it, after the window": "not-created",
      },
    },
    {
      from: "active",
      resource: opening,
      to: { "the slot ends": "ending", "the program inside is not ready in its time": "ending" },
    },
    { from: "active", resource: ready, to: { "the slot ends": "ending", ...byItself } },
    { from: "active", resource: used, to: { "both protections go away": "ending", ...byItself } },
    {
      from: "active",
      resource: { ...used, looks: begun.looks },
      to: { "both protections go away": "ending", ...byItself },
    },
    {
      from: "ending",
      resource: ending,
      to: { ...read, ...asked },
    },
    {
      from: "ending",
      resource: didNotOpen,
      to: { ...read, ...asked },
    },
  ];
  test.each(next)("$from: every fact, one by one ($#)", ({ from, resource, to }) => {
    expect(situationOf(resource)).toBe(from);
    for (const [fact, happens] of Object.entries(facts)) {
      const situation = situationOf(happens(resource));
      expect({ fact, situation }).toEqual({ fact, situation: to[fact] ?? from });
    }
  });

  test.each([
    { outcome: "not-created", resource: neverCreated },
    { outcome: "ended", resource: ended },
    { outcome: "absent", resource: absent },
    { outcome: "ended", resource: { ...vanished, isUsed: true, openProtections: [] } },
  ])("$outcome: no fact changes it", ({ outcome, resource }) => {
    expect(situationOf(resource)).toBe(outcome);
    for (const happens of Object.values(facts)) expect(happens(resource)).toBe(resource);
  });

  test("the creation is confirmed, or refused for good", () => {
    const situationAfter = (answer: Parameters<typeof concludeCreation>[1]) =>
      situationOf(concludeCreation(uncertain, answer, now));
    expect(situationAfter({ kind: "created", instance: "i-7" })).toBe("active");
    expect(situationAfter({ kind: "refused", cause: "limit" })).toBe("requested");
    expect(situationAfter({ kind: "refused", cause: "failure" })).toBe("not-created");
  });

  test("why it did not serve comes with the proof, and not before", () => {
    expect(didNotOpen.outcome).toBeNull();
    expect(cease({ ...didNotOpen, waiting: "key-missing" }, "ended")).toEqual({
      ...didNotOpen,
      cessation: "ended",
      outcome: "not-operable",
    });
    expect(cease(dismiss(didNotOpen, now), "absent")).toMatchObject({ outcome: "slot-unusable" });
  });
});

test("the time to open counts from the first call of the program inside, and is 3 minutes", () => {
  expect(begunOpening(created, now)).toEqual({ ...created, openingSince: now });
  expect(begunOpening(opening, now)).toBe(opening);
  expect(begunOpening({ ...opening, waiting: "key-missing" }, now)).toEqual(opening);
  // The clock went back.
  expect(begunOpening(opening, at("21:00:00")).openingSince).toBe(at("21:00:00"));

  expect(secondsToTry(at("21:57:00"), at("21:57:00"))).toBe(180);
  expect(secondsToTry(at("21:57:00"), at("21:59:40"))).toBe(20);
  // Its time passed with nobody looking: one try more.
  expect(secondsToTry(at("21:57:00"), at("23:00:00"))).toBe(10);

  expect(giveUpOpening(created, now)).toBe(created);
  expect(giveUpOpening(opening, at("21:59:59"))).toBe(opening);
  expect(giveUpOpening(opening, now)).toEqual(didNotOpen);
});

describe("to send the end", () => {
  const sentAt = (...instants: readonly string[]): Ending => ({
    ...begun,
    sendings: instants.map(at),
  });
  const once = sentAt("22:00:00");
  const twice = sentAt("22:00:00", "22:05:00");
  const thrice = sentAt("22:00:00", "22:05:00", "22:40:00");

  test.each<{ what: string; from: Ending; time: string; may: boolean }>([
    { what: "nothing was sent", from: begun, time: "22:00:00", may: true },
    { what: "nothing was sent for hours", from: begun, time: "23:59:00", may: true },
    { what: "one, before 5 minutes", from: once, time: "22:01:00", may: false },
    { what: "one, at 5 minutes", from: once, time: "22:05:00", may: true },
    { what: "two, before 30 minutes", from: twice, time: "22:10:00", may: false },
    { what: "two, after 30 minutes", from: twice, time: "22:40:00", may: true },
    { what: "three", from: thrice, time: "23:59:00", may: false },
    {
      what: "one, that left late in its look",
      from: sentAt("22:00:20"),
      time: "22:05:00",
      may: true,
    },
    { what: "one, 4 minutes ago", from: sentAt("22:01:00"), time: "22:05:00", may: false },
    { what: "one, and the clock went back", from: once, time: "20:00:00", may: true },
  ])("$what", ({ from, time, may }) => {
    expect(maySendEnd(from, at(time))).toBe(may);
    const { aggregate, answer } = sendEnd({ ...ending, ending: from }, at(time));
    expect(answer.kind).toBe(may ? "sent" : "not-sent");
    expect(aggregate.ending!.sendings).toHaveLength(from.sendings.length + Number(may));
  });

  test("it is recorded with the look, and without the reason of the key", () => {
    const { aggregate } = sendEnd({ ...ending, waiting: "key-missing" }, now);
    expect(aggregate).toEqual({
      ...ending,
      ending: {
        ...begun,
        looks: { since: now, done: 1, nextAt: at("22:00:10") },
        sendings: [now],
      },
    });
  });

  test.each([
    { what: "in 10 seconds", done: 0, nextAt: "22:00:00", time: "22:00:00", check: null },
    { what: "in 5 minutes", done: 4, nextAt: "22:05:00", time: "22:05:00", check: "22:05:00" },
    { what: "in half an hour", done: 6, nextAt: "22:40:00", time: "22:40:02", check: "22:40:02" },
  ])(
    "the next look is $what: whether one out of turn is asked for",
    ({ time, check, ...looks }) => {
      const { done, nextAt } = looks;
      const from = { ...begun, looks: { since: now, done, nextAt: at(nextAt) } };
      const { aggregate } = sendEnd({ ...ending, ending: from }, at(time));
      expect(aggregate.check).toBe(check && at(check));
    },
  );

  test("the first look only sends, unless it is late", () => {
    expect(readsInstance(begun, now)).toBe(false);
    expect(readsInstance(begun, at("22:00:09"))).toBe(false);
    expect(readsInstance(begun, at("22:00:10"))).toBe(true);
    const second = { ...begun, looks: { since: now, done: 1, nextAt: at("22:00:10") } };
    expect(readsInstance(second, at("22:00:10"))).toBe(true);
  });
});

test.each<{ what: string; resource: Resource; isDue: boolean }>([
  { what: "stopped, and still there", resource: ended, isDue: true },
  { what: "with the use open", resource: { ...ended, openProtections: ["use"] }, isDue: false },
  {
    what: "with the preservation open",
    resource: { ...ended, openProtections: ["preservation"] },
    isDue: false,
  },
  { what: "asked for before", resource: { ...ended, isCleaned: true }, isDue: false },
  { what: "gone", resource: absent, isDue: false },
  { what: "still running", resource: ending, isDue: false },
])("to erase what stopped: $what", ({ resource, isDue }) => {
  expect(awaitsCleaning(resource)).toBe(isDue);
  const { aggregate, answer } = clean(resource);
  expect(answer.kind).toBe(isDue ? "asked" : "not-asked");
  expect(aggregate).toEqual({ ...resource, isCleaned: resource.isCleaned || isDue });
});
