import { sampleStop } from "@factory/execution/api-test/run-events";
import type { Stop, StopCode } from "@factory/execution/api/types";
import { describe, expect, test } from "vitest";
import { limited } from "../../src/domain/work/due.ts";
import { over } from "../runs.ts";
import { elsewhere, type Linked, linked, published } from "./linked.ts";

/** Another stop each time. */
let opened = 0;
const stopBy = (...codes: readonly [StopCode, ...StopCode[]]): Stop => ({
  ...sampleStop(codes[0]),
  stop: `stop ${(opened += 1)}`,
  causes: codes.flatMap((code) => sampleStop(code).causes),
});

/** The Work `w1`, whose run goes on. */
async function working() {
  const place = await linked();
  place.label();
  await place.go(2);
  return {
    ...place,
    work: () => place.works().at(-1)!.work,
    notices: () => place.ticket().notices,
    titles: () => titlesIn(place),
  };
}
type Place = Awaited<ReturnType<typeof working>>;

/** What the team reads in the ticket, without the claims: the line with the title. */
const titlesIn = ({ issue }: Pick<Linked, "issue">) =>
  issue.comments
    .filter(({ body }) => body.startsWith("<!-- factory:notice:"))
    .map(({ body }) => body.split("\n").find((line) => line.startsWith("**"))!);
const exhausted = "**Aviso a1: A atividade `build` falhou 3 vezes**";

test("a run stops: the ticket says it once, for as long as it lasts, and the same again is another notice", async () => {
  const { stop, resolve, go, titles, notices, ticket } = await working();
  const first = stopBy("attempts-exhausted");
  stop(first);
  await go(1);
  expect(titles()).toEqual([exhausted]);
  const before = ticket();
  // Execution says it again, and nothing else is known.
  stop(first);
  await go(3);
  expect(ticket()).toBe(before);
  expect(titles()).toHaveLength(1);

  resolve(first.stop);
  await go(1);
  expect(notices()).toMatchObject({ open: [], closed: [{ number: 1, how: "resolved" }] });
  stop(stopBy("attempts-exhausted"));
  await go(1);
  expect(titles()).toEqual([exhausted, exhausted.replace("a1", "a2")]);
});

test("what is over before it leaves is never written", async () => {
  const { stop, resolve, go, titles, notices, tracker } = await working();
  const first = stopBy("attempts-exhausted");
  // GitHub takes nothing for 20 minutes.
  tracker.fates.push("limited");
  stop(first);
  await go(1);
  expect(notices().open).toHaveLength(1);
  resolve(first.stop);
  await go(30);
  expect(titles()).toEqual([]);
});

test("a Work that is about to end writes no notice, and asks GitHub for nothing because of it", async () => {
  const { stop, go, titles, tracker, give, execution, works, notices } = await working();
  tracker.fates.push("limited");
  stop(stopBy("attempts-exhausted"));
  await go(1);
  // The agent takes long to stop.
  execution.runControl.setLevel = async () => ({ kind: "set" });
  await give("cancel");
  tracker.asked.length = 0;
  await go(25);
  expect([works()[0]!.work.status, notices().open.length, titles()]).toEqual(["ending", 1, []]);
  expect(tracker.asked.map(({ what }) => what)).not.toContain("verification");
});

test("the label went away, and the Work did not take it on yet: no notice leaves", async () => {
  const { stop, go, titles, tracker, issue } = await working();
  tracker.fates.push("limited");
  stop(stopBy("attempts-exhausted"));
  await go(1);
  // The first thing that the loop finds after the next cycle is the comment that did not leave.
  issue.labels = [];
  await go(3);
  expect(titles()).toEqual([]);
});

/** What happens right before the last question of a sending. */
async function during(act: (place: Place) => Promise<unknown>) {
  const place = await working();
  const { stop, go, tracker } = place;
  const first = stopBy("internal-failure");
  stop(first);
  tracker.wait = async () => {
    if (place.notices().open.length === 0) return;
    tracker.wait = async () => {};
    await act(place);
  };
  await go(2);
  return { ...place, first };
}

test("a notice that leaves says what is true at that moment", async () => {
  const changed = await during(async ({ process, stops, works, openRun }) => {
    const [stop] = stops();
    const details = { kind: "operation", operation: "run-activity", times: 9 } as const;
    const event = { unit: works()[0]!.unit, run: openRun()!, number: 50, at: "" };
    const causes = stop!.causes.map((cause) => ({ ...cause, details }));
    await process().runEvents.stopOpened({ ...event, stop: { ...stop!, causes } });
    await process().evaluate();
  });
  expect(changed.titles()).toHaveLength(1);
  expect(changed.issue.comments.at(-1)!.body).toContain("Ela tentou 9 vezes.");
  const resolved = await during(async ({ process, stops, works, openRun }) => {
    const event = { unit: works()[0]!.unit, run: openRun()!, number: 50, at: "" };
    await process().runEvents.stopResolved({ ...event, stop: stops()[0]!.stop });
  });
  expect(resolved.titles()).toEqual([]);
  const canceled = await during(({ process }) =>
    process().give({ command: { id: "1-x", author: "ana" }, ticket: "acme/a#41", text: "cancel" }),
  );
  expect(canceled.titles()).toEqual([]);
});

test("the answer to an order is the first to say that the run is over: its notice does not leave", async () => {
  const { titles } = await during(async ({ process, works, openRun, kept, execution }) => {
    const { unit, work } = works()[0]!;
    kept.works.set(unit, limited(work, { minutes: 300, costMicroUsd: 30_000_000 }));
    const final = { kind: "final", ...over } as const;
    execution.runReserve.finals.set(openRun()!, final);
    await process().pay(unit, "execution", new AbortController().signal);
  });
  expect(titles()).toEqual([]);
});

describe("the cause of a stop changes", async () => {
  const first = stopBy("attempts-exhausted");
  const { causes } = stopBy("queue-exhausted");
  const both = { ...first, causes: [...first.causes, ...causes] };
  const steps: readonly ((place: Place) => unknown)[] = [
    ({ stop }) => stop(first),
    ({ stop }) => stop(both),
    // Told again.
    ({ stop }) => stop(both),
    ({ stop }) => stop(first),
  ];
  const tell = async (fall: number | null) => {
    const place = await working();
    const { writes, go } = place;
    writes.done = 0;
    if (fall !== null) writes.last = fall;
    for (const step of steps) {
      step(place);
      // What a fall left in doubt is only sent again after three readings without it.
      await go(6);
    }
    return place;
  };
  const expected = [
    exhausted,
    "**Aviso a2: Nenhum modelo da fila respondeu**",
    exhausted.replace("a1", "a3"),
  ];

  test("before the first one left, only the second one is written", async () => {
    const { stop, go, titles, tracker } = await working();
    tracker.fates.push("limited");
    stop(first);
    await go(1);
    stop(both);
    await go(30);
    expect(titles()).toEqual(expected.slice(1, 2));
  });

  const { writes } = await tell(null);
  test.for(Array.from({ length: writes.done }, (_, index) => index))(
    "a fall after %i writes: each one is written once, in order",
    async (fall) => {
      const { titles, notices } = await tell(fall);
      expect(titles()).toEqual(expected);
      expect(notices().open).toMatchObject([{ number: 3 }]);
    },
  );
});

test("while a notice waits for a command, its Work asks for no slot", async () => {
  const place = await working();
  const { stop, resolve, go, process, works, openRun, inUse, calls, work } = place;
  const first = stopBy("access-blocked");
  const run = openRun()!;
  const allocation = inUse.get(run)!;
  const event = { unit: works()[0]!.unit, run, at: "" };
  stop(first);
  await go(1);
  // The run lets go of its sandbox, and asks for another one.
  await process().runEvents.environmentReleased({ ...event, number: 20, allocation });
  await process().runEvents.environmentNeeded({ ...event, number: 21, need: "need-1" });
  const asks = () => calls.filter(({ name }) => name === "slots.request").length;
  const before = asks();
  await go(3);
  expect([asks(), work().seeks]).toEqual([before, null]);
  await process().runEvents.stopResolved({ ...event, number: 22, stop: first.stop });
  resolve(first.stop);
  await go(1);
  expect(asks()).toBe(before + 1);
});

test("a limit that somebody raises resumes nothing while the notice is open", async () => {
  const place = await working();
  const { go, endRun, openRun, titles, give, work, execution } = place;
  await give("limit minutes 1");
  endRun(openRun()!, "ended");
  await go(2);
  expect(titles()).toEqual(["**Aviso a1: O Trabalho chegou ao limite total de tempo**"]);
  await give("limit minutes 900");
  await go(3);
  expect(work()).toMatchObject({ seeks: null, shown: { code: "waits-person" } });
  expect(titles()).toHaveLength(1);
  expect(execution.workRuns.runs.size).toBe(1);
});

test("with the limit raised before anybody reads that it was reached, the Work goes on", async () => {
  const { go, endRun, openRun, titles, give, execution } = await working();
  await give("limit minutes 1");
  await give("limit minutes 900");
  endRun(openRun()!, "ended");
  await go(3);
  expect(titles()).toEqual([]);
  expect(execution.workRuns.runs.size).toBe(2);
});

test("while the Installation stops, what keeps it from stopping is recorded, and written only after the next start", async () => {
  const { stop, go, titles, notices, operatingCondition, restart } = await working();
  operatingCondition.isStopping = true;
  stop(stopBy("not-preserved"));
  await go(2);
  expect(notices().open).toMatchObject([{ number: 1 }]);
  expect(titles()).toEqual([]);
  operatingCondition.isStopping = false;
  restart();
  await go(2);
  expect(titles()).toEqual(["**Aviso a1: O trabalho feito pode se perder**"]);
});

test("what could not be saved is at risk also after the run, as Engineering says it", async () => {
  const place = await working();
  const { engineering, works, endRun, openRun, go, titles, notices, show, publish } = place;
  const { changeSituation, preservationRisk } = engineering;
  const { unit } = works()[0]!;
  publish(false);
  // Only then the Work goes on after its run has the order to end.
  show(1, elsewhere);
  const change = changeSituation.kept.get(unit) as Exclude<
    ReturnType<typeof changeSituation.kept.get>,
    "unreadable" | undefined
  >;
  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const instant = "2026-12-26T10:00:00.000Z";
  const episode = { openedAt: instant, cause, lastTriedAt: instant };
  // One of them was closed meanwhile.
  const episodes = ["e0", "e1"].map((one) => ({ ...episode, episode: one }));
  changeSituation.kept.set(unit, { ...change, episodes });
  const atRisk = [{ commit: "c3d4e5f".padEnd(40, "0"), subject: "ajusta `@ana`" }];
  const risk = { safePoint: null, atRisk, dataMissing: true, cause, discardable: true };
  preservationRisk.episodes.set("e0", { unit, risk, isOpen: false });
  preservationRisk.episodes.set("e1", { unit, risk, isOpen: true });
  if (openRun()) endRun(openRun()!, "ended");
  await go(2);
  expect(titles()).toEqual([
    "**Aviso a1: O trabalho feito pode se perder**",
    "**O PR #7 foi integrado em outra branch**",
  ]);
  const body = place.issue.comments.find(({ body }) => body.includes("Aviso a1"))!.body;
  expect(body.replaceAll("​", "·")).toContain("Em risco: `c3d4e5f` `ajusta @·ana`. Pode");
  changeSituation.kept.set(unit, { ...change, episodes: [] });
  await go(1);
  expect(notices()).toMatchObject({ open: [{ number: null }], closed: [{ how: "resolved" }] });
});

describe("the ticket was closed, and nobody knows what became of a pull request", () => {
  const half = 30;
  test.for([
    [
      "GitHub does not say",
      { kind: "inconclusive" },
      "**A Factory não consegue saber se o PR deste Ticket foi integrado**",
    ],
    [
      "it was merged, and nobody knows where",
      { kind: "undetermined" },
      "**A Factory não consegue confirmar onde o PR #7 foi integrado**",
    ],
  ] as const)("%s", async ([, integration, title]) => {
    const place = await published();
    const { issue, show, go, cancel, w } = place;
    issue.isOpen = false;
    show(1, integration);
    await go(half - 2);
    expect(titlesIn(place)).toEqual([]);
    await go(5);
    expect(titlesIn(place)).toEqual([title]);
    await go(half);
    expect(titlesIn(place)).toHaveLength(1);
    // What it says to do works.
    expect(issue.comments.at(-1)!.body).toContain("`factory ticket 'acme/a#41' cancel`");
    await cancel();
    await go(half + 2);
    expect(w(1).status).toBe("ended");
  });

  test("the one of another Work", async () => {
    const place = await published();
    const { show, unlabel, label, go, issue, works } = place;
    show(1, { kind: "closed" });
    await unlabel();
    label();
    await go(3);
    expect(works()).toHaveLength(2);
    place.publish();
    await go(1);
    show(1, { kind: "undetermined" });
    issue.isOpen = false;
    await go(half + 6);
    expect(titlesIn(place)).toEqual([
      "**A Factory não consegue confirmar onde o PR #7 foi integrado**",
    ]);
  });
});
