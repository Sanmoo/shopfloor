import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleStop } from "@factory/execution/api-test/run-events";
import type { StopCode } from "@factory/execution/api/types";
import { textOf } from "@factory/shared/clock";
import { describe, expect, test } from "vitest";
import type { KnownTicket } from "../../src/api/ticket-situation.ts";
import type { KnownWork, WorkSummary } from "../../src/api/work-situation.ts";
import { owing, type Work } from "../../src/domain/work/work.ts";
import { at } from "./installation.ts";
import { elsewhere, type Linked, linked } from "./linked.ts";

const ticket = "acme/a#41";

/** What the team reads of the ticket and of its last Work. */
async function shown(place: Pick<Linked, "process" | "works">) {
  const { ticketSituation, workSituation } = place.process();
  const { unit } = place.works().at(-1)!;
  const list = async (state: "active" | "ended" | "needs-person") =>
    (await workSituation.list({ state, limit: null })).works as readonly WorkSummary[];
  return {
    ticket: (await ticketSituation.read({ ticket })) as KnownTicket,
    work: (await workSituation.read({ unit })) as KnownWork,
    list,
  };
}

/** The Work `w1`, whose run goes on. */
async function begun() {
  const place = await linked();
  place.label();
  await place.go(2);
  const { unit } = place.works()[0]!;
  const change = (step: (work: Work) => Work) =>
    void place.kept.works.set(unit, step(place.kept.works.get(unit)!));
  return { ...place, unit, change };
}

describe("each line of a notice is taken, and the ones of the Work too", () => {
  const codes: readonly (readonly StopCode[])[] = [
    ["attempts-exhausted"],
    ["failed"],
    ["output-invalid"],
    ["preparation-blocked"],
    ["process-unreadable"],
    ["queue-exhausted"],
    ["access-blocked"],
    ["time-exhausted"],
    ["cost-exhausted"],
    ["time-exhausted", "cost-exhausted"],
    ["reserve-exhausted"],
    ["not-preserved"],
    ["native-held"],
    ["native-refused"],
    ["native-unresolved"],
    ["internal-failure"],
    ["condition-without-value"],
  ];
  /** The Work `w1`, whose run stopped. */
  async function stopped(...codesOf: readonly StopCode[]) {
    const place = await begun();
    place.engineering.changeSituation.kept.set(place.unit, sampleChange({ pullRequest: null }));
    const causes = codesOf.flatMap((code) => sampleStop(code).causes);
    place.stop({ ...sampleStop(codesOf[0]!), causes });
    await place.go(1);
    return place;
  }
  /** What comes of each line that is offered, over the same records. */
  async function giveAll({ kept, give, process, works }: Awaited<ReturnType<typeof stopped>>) {
    const { ticket: known, work } = await shown({ process, works });
    const before = [new Map(kept.tickets), new Map(kept.works)] as const;
    const answers: [line: string, kind: string][] = [];
    for (const line of work.acts) {
      const text = line.replace(`factory ticket '${ticket}' `, "").replaceAll("<n>", "1000");
      answers.push([text, (await give(text)).kind]);
      for (const [id, one] of before[0]) kept.tickets.set(id, one);
      for (const [unit, one] of before[1]) kept.works.set(unit, one);
    }
    return { known, work, answers };
  }

  test.for(codes)("%o", async (of) => {
    const { known, work, answers } = await giveAll(await stopped(...of));
    const lines = known.notices.flatMap(({ acts }) => acts);
    expect(work.acts.slice(0, lines.length)).toEqual(lines);
    const withCommand = known.notices.filter(({ notice }) => notice !== null);
    expect(withCommand.every(({ acts }) => acts.length > 0)).toBe(true);
    for (const [line, kind] of answers)
      expect(["accepted", "pending"], `${line}: ${kind}`).toContain(kind);
  });

  test("with the limit of the whole Work spent, no number lets the activity go on: the line is not there", async () => {
    const place = await stopped("time-exhausted");
    await place.give("limit minutes 30");
    const { known, work, answers } = await giveAll(place);
    expect(known.notices[0]!.acts).toEqual([`factory ticket '${ticket}' a1 limit minutes <n>`]);
    expect(work.acts).toContain(`factory ticket '${ticket}' limit minutes <n>`);
    expect(answers.map(([, kind]) => kind)).not.toContain("refused");
    expect(await place.give("a1 resume minutes 1000")).toMatchObject({ code: "no-balance" });
  });

  test("another cause of the same stop needs a number: the line brings it", async () => {
    const { known, answers } = await giveAll(await stopped("failed", "time-exhausted"));
    expect(known.notices).toMatchObject([
      {
        code: "activity-failed",
        acts: ["resume", "limit"].map((act) => `factory ticket '${ticket}' a1 ${act} minutes <n>`),
      },
    ]);
    expect(answers[0]).toEqual(["a1 resume minutes 1000", "pending"]);
  });

  test("a Work that cannot be read takes nothing", async () => {
    const { kept, unit, give, process } = await stopped("failed");
    kept.damaged.add(`work/${unit}`);
    const known = await process().ticketSituation.read({ ticket });
    expect(known).toMatchObject({ notices: [{ notice: "a1", acts: [] }] });
    expect(await give("a1 resume")).toEqual({ kind: "unreadable" });
  });

  test("in a stop, only to save what may be lost", async () => {
    const place = await stopped("not-preserved");
    place.operatingCondition.isStopping = true;
    const { work, answers } = await giveAll(place);
    expect(work.acts).toEqual(
      ["a1 resume", "a1 discard"].map((act) => `factory ticket '${ticket}' ${act}`),
    );
    expect(answers).toEqual([
      ["a1 resume", "pending"],
      ["a1 discard", "pending"],
    ]);
  });
});

test("an agent that stopped at a limit: every list and the comment of the pull request say that it waits for a person, also while the sandbox is there", async () => {
  const place = await begun();
  const expectAll = async (code: string, text: string) => {
    const { work, list } = await shown(place);
    expect(work.status).toMatchObject({ code, text });
    expect(await list("active")).toMatchObject([{ status: work.status }]);
    const { block, runs } = place.works()[0]!.work;
    expect(block).toContain(`**Estado:** ${text} (desde `);
    expect(runs).toMatchObject([{ allocation: expect.any(String) }]);
    return list("needs-person");
  };
  expect(await expectAll("running", "em execução")).toEqual([]);
  place.stop(sampleStop("time-exhausted"));
  await place.go(1);
  const stopped = { code: "waits-person", text: "parado, espera uma pessoa" };
  expect(await expectAll(stopped.code, stopped.text)).toMatchObject([{ status: stopped }]);
});

describe("the pull request", () => {
  /** It waits for the review since 10:03, and Engineering read the pull request at 10:35. */
  async function published() {
    const place = await begun();
    place.publish();
    await place.go(2);
    const status = async (time: string) => {
      place.clock.set(at(time));
      const { work, list } = await shown(place);
      const [listed] = await list("active");
      expect(listed!.status).toEqual(work.status);
      return work.status.text;
    };
    return { ...place, status };
  }
  const usual = "espera a revisão do PR";

  test("the address is there as soon as there is one, and after the end too", async () => {
    const place = await published();
    const { pullRequest } = sampleChange();
    const { list, work } = await shown(place);
    expect(await list("active")).toMatchObject([{ pullRequest, status: work.status }]);
    expect(await list("needs-person")).toMatchObject([{ pullRequest }]);
    await place.cancel();
    await place.go(2);
    expect(await (await shown(place)).list("ended")).toMatchObject([{ pullRequest }]);
  });

  test("a run that published in a stop: nobody evaluates it until the next start, and the address is there", async () => {
    const place = await begun();
    place.operatingCondition.isStopping = true;
    place.publish();
    await place.go(1);
    expect(place.works()[0]!.work.pullRequest).toBeNull();
    const { pullRequest } = sampleChange();
    const { list } = await shown(place);
    expect(await list("needs-person")).toMatchObject([{ status: { text: usual }, pullRequest }]);
  });

  test("one that nobody had seen at the end is known when somebody merges it", async () => {
    const { cancel, go, change, unit, process, works } = await published();
    await cancel();
    await go(2);
    change((work) => ({ ...work, pullRequest: null }));
    await process().observedIntegration.integrated({ unit, pullRequest: 7 });
    await go(1);
    expect(await (await shown({ process, works })).list("ended")).toMatchObject([
      { status: { code: "delivered" }, pullRequest: sampleChange().pullRequest },
    ]);
  });

  test("somebody closed it: every list and its own comment say what to do, since then, and until it is reopened", async () => {
    const place = await published();
    const expectAll = async (text: string) => {
      const before = textOf(place.clock.now());
      await place.go(2);
      const { work, list } = await shown(place);
      expect(work.status).toMatchObject({ code: "waits-review", text });
      expect(work.status.since > before).toBe(true);
      for (const state of ["active", "needs-person"] as const)
        expect(await list(state)).toMatchObject([{ status: work.status }]);
      expect(place.works()[0]!.work.block).toContain(`**Estado:** ${text} (desde `);
      return work;
    };
    place.show(1, { kind: "closed" });
    const work = await expectAll("o PR está fechado; reabra-o, ou cancele o Trabalho");
    expect(work.acts).toContain(`factory ticket '${ticket}' cancel`);
    await place.give("interrupt");
    expect((await shown(place)).work.status.text).toBe("interrompido");
    await place.give("resume");
    place.show(1, { kind: "open" });
    await expectAll(usual);
  });

  test("half an hour without reading it: the team reads since when, and nothing else changes", async () => {
    const place = await published();
    expect(await place.status("11:04:00")).toBe(usual);
    expect(await place.status("11:06:00")).toBe("o PR não é lido desde 2026-12-26 10:35 UTC");
    expect(place.works()[0]!.work.shown.text).toBe(usual);
  });

  test("nobody had to read it: the Installation stops, or another Controller just started", async () => {
    const place = await published();
    place.operatingCondition.isStopping = true;
    expect(await place.status("11:06:00")).toBe(usual);
    place.operatingCondition.isStopping = false;
    place.restart();
    expect(await place.status("11:07:00")).toBe(usual);
  });

  test.each([
    ["Engineering does not answer", () => Promise.reject(new Error("one"))],
    ["its record is damaged", async () => ({ kind: "unreadable" }) as const],
  ])("%s: what was recorded is there anyway", async (_why, read) => {
    const place = await published();
    place.engineering.changeSituation.read = read;
    expect(await place.status("12:00:00")).toBe(usual);
    const { pullRequest } = sampleChange();
    expect(await (await shown(place)).list("active")).toMatchObject([{ pullRequest }]);
  });

  test("merged in another branch: it says where, and that it is not a delivery", async () => {
    const place = await published();
    place.show(1, elsewhere);
    await place.go(1);
    const { work } = await shown(place);
    expect(work).toMatchObject({
      status: { code: "waits-person" },
      outcome: null,
      strayIntegration: { pullRequest: 7, branch: elsewhere.branch },
    });
  });
});

describe("what an ended Work could not save", () => {
  const episode = {
    episode: "e1",
    openedAt: at("09:50:00"),
    cause: { code: "one", text: "one" },
    lastTriedAt: at("09:55:00"),
  };
  async function retaining() {
    const place = await begun();
    await place.cancel();
    await place.go(3);
    place.change((work) => ({
      ...work,
      debts: { ...work.debts, queue: [] },
      runs: work.runs.map((run) => ({
        ...run,
        ending: { end: null, retained: { allocation: "a", episode: "e1", cause: episode.cause } },
      })),
    }));
    const { kept } = place.engineering.changeSituation;
    const since = async () => {
      const { list } = await shown(place);
      const [ended] = await list("ended");
      const waiting = await list("needs-person");
      expect(waiting).toEqual(ended!.retainedSince === null ? [] : [ended]);
      return ended!.retainedSince;
    };
    return {
      ...place,
      since,
      say: (...episodes: object[]) =>
        void kept.set(place.unit, sampleChange({ episodes } as object)),
    };
  }

  test("since the oldest one that is still there, and until nothing is: until then, it can be given up", async () => {
    const place = await retaining();
    const { say, since } = place;
    const acts = async () => (await shown(place)).work.acts;
    say({ ...episode, openedAt: at("09:52:00") }, episode);
    expect(await since()).toBe(at("09:50:00"));
    expect(await acts()).toEqual([`factory ticket '${ticket}' w1 discard`]);
    say();
    expect(await since()).toBeNull();
    expect(await acts()).toEqual([]);
  });

  test("what the team gave up stays there, with who did it", async () => {
    const place = await begun();
    const { fail, go, give, kept } = place;
    fail();
    await go(1);
    await give("a1 discard");
    await go(1);
    const { next } = kept.replies.get("1-c1") as { readonly next: string };
    await give(next.replace(`factory ticket '${ticket}' `, ""));
    await go(2);
    const lost = ["`c3d4e5f` `ajusta o parser`"];
    expect((await shown(place)).work.discards).toMatchObject([{ by: "ana", lost }]);
  });

  test("as far as anybody knows: Engineering does not answer, or did not hear yet of the end", async () => {
    const { change, works, say, since, engineering } = await retaining();
    const { endedAt } = works()[0]!.work;
    say();
    const { debts } = works()[0]!.work;
    change((work) => owing(work, { to: "engineering", kind: "unit-ended", endedAt: endedAt! }));
    expect(await since()).toBe(endedAt);
    change((work) => ({ ...work, debts }));
    engineering.changeSituation.read = () => Promise.reject(new Error("one"));
    expect(await since()).toBe(endedAt);
  });
});

test.each([
  ["contest", "choose", "pedir a Vaga"],
  ["work", "evaluate", "ler a Mudança"],
])("what breaks on the way to a run is why it did not begin: %s", async (of, operation, step) => {
  const place = await linked();
  place.resources.slots.limit = 0;
  place.label();
  await place.go(1);
  const { unit } = place.works()[0]!;
  const object = of === "work" ? `work/${unit}` : of;
  const failing = { times: 20, firstAt: at("10:01:00"), nextAt: at("10:21:00") };
  place.broken.push({ object, operation, ...failing, message: "Error: one", exhausted: true });
  const waitsFor = {
    code: "step-failed",
    text: `${step} falhou; nova tentativa em 2026-12-26 10:21 UTC`,
  };
  const { work, list } = await shown(place);
  expect(work.queue).toEqual({ position: 1, waitsFor });
  expect(work.steps).toMatchObject([{ failures: 20, fact: { code: "internal-failure" } }]);
  expect(await list("active")).toMatchObject([{ queue: { waitsFor } }]);
  // The one that stops the whole queue is said once, and not in each Work.
  const { failures, steps } = await place.process().steeringFailures.list();
  expect(failures).toEqual(place.broken);
  expect(steps).toHaveLength(of === "work" ? 1 : 0);
});

test("what breaks in the work loop is a step of the Work, until something else takes its place", async () => {
  const { broken, unit, change, process, works } = await begun();
  change((work) => owing(work, { to: "resources", kind: "end-allocation", allocation: "a" }));
  change((work) => owing(work, { to: "ticket", kind: "outcome" }));
  change((work) => ({
    ...work,
    start: { run: "r9", allocation: "a", request: null, isRefused: false },
  }));
  const { last } = works()[0]!.work.debts;
  const failing = {
    times: 2,
    firstAt: at("10:02:00"),
    nextAt: at("10:09:00"),
    message: "Error: one",
    exhausted: false,
  };
  broken.push(
    { object: `work/${unit}`, operation: "evaluate", ...failing },
    // It has its slot already.
    { object: "contest", operation: "choose", ...failing },
    { object: `work/${unit}`, operation: "control", ...failing },
    { object: "start/r9", operation: "advance", ...failing },
    { object: `work-debts/${unit}/resources`, operation: `pay ${last - 1}`, ...failing },
    { object: `work-debts/${unit}/ticket`, operation: `pay ${last}`, ...failing },
    { object: `work-debts/${unit}/engineering`, operation: "pay 999", ...failing },
  );
  const { work } = await shown({ process, works });
  expect(work.steps.map(({ step }) => step)).toEqual([
    "release-slot",
    // To tell the ticket, to evaluate and to begin: each of them asks for the Change.
    "read-change",
    "read-change",
    "read-change",
  ]);
  expect(work.steps[0]).toMatchObject({ failures: 2, nextAt: at("10:09:00") });
});

describe("a record that cannot be read", () => {
  test("the one of the ticket hides its Work too, and the one of a Work is still in the cycles", async () => {
    const { kept, id, unit, process } = await begun();
    const { ticketSituation, workSituation } = process();
    kept.damaged.add(`work/${unit}`);
    expect(await ticketSituation.read({ ticket })).toMatchObject({
      cycles: [{ cycle: 1, unit, outcome: null, endedAt: null }],
    });
    kept.damaged.clear();
    kept.damaged.add(id);
    expect(await workSituation.read({ unit })).toEqual({ kind: "unreadable" });
    const all = { kind: "read", works: [{ unit, unreadable: true }] };
    expect(await workSituation.list({ state: "active", limit: null })).toEqual(all);
    // Nobody knows whether it waits for a person, and somebody has to look at it.
    expect(await workSituation.list({ state: "needs-person", limit: null })).toEqual(all);
  });

  test("the Work that is about to be born is in the cycles", async () => {
    const { kept, unit, process } = await begun();
    kept.works.delete(unit);
    expect(await process().ticketSituation.read({ ticket })).toMatchObject({
      openUnit: unit,
      cycles: [{ cycle: 1, unit, outcome: null, endedAt: null }],
    });
  });
});

test("a source that left the Definition goes by its repository, and its ticket asks for nothing", async () => {
  const place = await linked();
  place.label();
  await place.look();
  const { ticketSituation } = place.process();
  const [source] = place.kept.sources;
  place.kept.sources = [{ ...source!, name: null }];
  const reading = {
    state: "withdrawn",
    fact: { code: "out-of-source", text: "o Ticket saiu da fonte ou foi apagado" },
  };
  expect(await ticketSituation.read({ ticket })).toMatchObject({ source: "acme/a", reading });
  expect(await ticketSituation.list({ source: "acme/a" })).toMatchObject({
    sources: [{ source: "acme/a" }],
    tickets: [{ open: null }],
  });
  place.kept.sources = [];
  expect(await ticketSituation.read({ ticket })).toMatchObject({ source: "acme/a", reading });
});

test("the last 20 commands, in the order in which they came", async () => {
  const { give, process } = await begun();
  for (let minutes = 1; minutes <= 21; minutes += 1) await give(`limit minutes ${600 + minutes}`);
  await give("cancel");
  const { commands } = (await process().ticketSituation.read({ ticket })) as KnownTicket;
  expect(commands).toHaveLength(20);
  expect([commands[0], commands[18], commands[19]]).toMatchObject([
    { text: "limit minutes 603", state: "accepted" },
    { text: "limit minutes 621", state: "accepted" },
    { text: "cancel", state: "pending", result: null },
  ]);
});

test("a ticket that was refused does not wait for the Installation: it says why, and nothing else", async () => {
  const place = await linked();
  place.label();
  place.issue.subIssues = 1;
  await place.go(1);
  place.operatingCondition.isStopping = true;
  expect(await place.process().ticketSituation.read({ ticket })).toMatchObject({
    refusals: [{ code: "has-sub-issues", howToRetry: expect.any(String) }],
    waitsToEnter: null,
  });
});
