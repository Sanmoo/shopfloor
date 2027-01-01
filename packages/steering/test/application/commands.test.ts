import { describe, expect, test } from "vitest";
import { label, minute } from "./installation.ts";
import { type Linked, linked, published } from "./linked.ts";

const ana = (id: string) => ({ id, author: "ana" });
/** As `give` of a process that waits up to 20 seconds, while the clock goes on and the loop does all that it can. */
async function giveAndWait({ create, clock }: Linked, text: string, id = "1-patient") {
  const process = create({ isPatient: true });
  const from = clock.elapsed();
  let isWaiting = true;
  const answer = process
    .give({ command: ana(id), ticket: "acme/a#41", text })
    .finally(() => (isWaiting = false));
  while (isWaiting) {
    await clock.advance(1000);
    // Somebody else has the loop.
    if (clock.elapsed() - from > minute) throw new Error("it waits for too long");
  }
  return { answer: await answer, seconds: Math.ceil((clock.elapsed() - from) / 1000) };
}

/** The ticket 41 has the label, and its Work has an agent at work. */
async function working() {
  const place = await linked();
  place.label();
  await place.go(1);
  expect(place.openRun()).toBeDefined();
  return place;
}

test("a command with a defect does not hold the next one, and is decided later, with what holds then", async () => {
  const place = await working();
  const { kept, notDecided } = place;
  await place.give("interrupt");
  // The next reply cannot be recorded, and the one after it can.
  const { replies } = kept;
  const set = replies.set.bind(replies);
  replies.set = (id, reply) => {
    if (id === "1-c2") throw new Error("it broke");
    return set(id, reply);
  };
  expect(await place.give("resume")).toEqual({
    kind: "pending",
    text: "`resume`: um defeito da Factory impediu o comando, e ela vai tentar de novo. O resultado aparece na consulta deste Ticket.",
  });
  expect(await place.give("cancel")).toMatchObject({ kind: "pending" });
  expect(place.works()[0]!.work).toMatchObject({ status: "ending" });
  expect(notDecided).toEqual([
    ["1-c2", "Error: it broke"],
    ["1-c2", "Error: it broke"],
  ]);
  replies.set = set;
  await place.go(2);
  expect(replies.get("1-c3")).toMatchObject({ kind: "accepted" });
  // The Work had taken it before the defect.
  expect(replies.get("1-c2")).toMatchObject({ kind: "accepted" });
});

describe("a cancellation ends when the Work does", () => {
  test("the agent does not stop: who asked hears it after 20 seconds, and the result later", async () => {
    const place = await working();
    const first = await giveAndWait(place, "cancel");
    expect(first).toEqual({
      answer: {
        kind: "pending",
        text: "`cancel`: a Factory ainda espera a atividade parar. O resultado aparece na consulta deste Ticket.",
      },
      seconds: 20,
    });
    await place.go(2);
    const again = await giveAndWait(place, "cancel");
    expect(again).toEqual({
      answer: { kind: "accepted", text: "O Trabalho w1 foi cancelado." },
      seconds: 1,
    });
    expect(place.issue.comments).toHaveLength(2);
  });

  test.for<["controller" | "cli", isStopping: boolean, wait: string]>([
    ["controller", false, "o GitHub"],
    ["controller", true, "o Controlador ser iniciado"],
    ["cli", false, "o Controlador ser iniciado"],
  ])("who waits is told for what: %o", async ([mode, isStopping, wait]) => {
    const place = await published();
    place.show(1, { kind: "inconclusive" });
    await place.cancel();
    place.operatingCondition.isStopping = isStopping;
    const { command, ticket, text } = place.asked[0]!;
    expect(await place.create({ mode }).give({ command, ticket, text })).toEqual({
      kind: "pending",
      text: `\`cancel\`: a Factory ainda espera ${wait}. O resultado aparece na consulta deste Ticket.`,
    });
  });
});

describe("a command that a fall left without a decision", () => {
  const given = async () => {
    const place = await working();
    const { writes } = place;
    // The command is recorded, and nothing else.
    writes.last = writes.done + 1;
    const process = place.create();
    const request = { ticket: "acme/a#41", text: "interrupt" };
    await expect(process.give({ command: ana("1-before"), ...request })).rejects.toThrow("fell");
    writes.last = Number.POSITIVE_INFINITY;
    place.restart();
    return place;
  };

  test("the next start decides it, when the Installation is not stopping any more", async () => {
    const place = await given();
    const { kept, operatingCondition, works, process } = place;
    operatingCondition.isStopping = true;
    const answer = await process().give({
      command: ana("1-before"),
      ticket: "acme/a#41",
      text: "interrupt",
    });
    expect(answer).toEqual({
      kind: "pending",
      text: "`interrupt`: a Factory ainda espera o Controlador ser iniciado. O resultado aparece na consulta deste Ticket.",
    });
    await place.go(1);
    expect(kept.replies.has("1-before")).toBe(false);
    operatingCondition.isStopping = false;
    await place.go(1);
    expect(kept.replies.get("1-before")).toMatchObject({ kind: "accepted" });
    expect(works()[0]!.work.restrictions).toMatchObject([{ code: "interrupted" }]);
  });

  test("who gives it again decides it while the loop is about to: it has one effect", async () => {
    const place = await given();
    const [object] = place
      .process()
      .objects()
      .filter((one) => one.startsWith("ticket/"));
    const operation = place
      .process()
      .plan(object!)
      .due.find(({ name }) => name.startsWith("decide"));
    const { signal } = new AbortController();
    const again = { command: ana("1-before"), ticket: "acme/a#41", text: "interrupt" };
    const answer = await place.process().give(again);
    await operation!.run(signal);
    expect(answer).toMatchObject({ kind: "accepted" });
    expect(place.works()[0]!.work.commands).toHaveLength(1);
  });

  test("another one is given before: it is decided after the first", async () => {
    const place = await given();
    expect(await place.give("resume")).toMatchObject({ kind: "accepted" });
    expect([...place.kept.replies.keys()]).toEqual(["1-before", "1-c1"]);
  });
});

describe("before a Work begins, and after it ends", () => {
  test("a ticket that did not enter has no Work", async () => {
    const place = await linked();
    place.label();
    await place.look();
    expect(await place.give("cancel")).toEqual({
      kind: "refused",
      code: "no-work",
      text: "Este Ticket não tem Trabalho.",
      next: null,
    });
  });

  test("the Work is still to be born: the cancellation is not lost", async () => {
    const place = await linked();
    place.label();
    await place.look();
    await place.process().enter();
    expect(place.works()).toEqual([]);
    await place.cancel();
    expect(place.notDecided).toEqual([]);
    await place.go(2);
    expect(await place.give("cancel", 0)).toMatchObject({ kind: "accepted" });
    expect(place.works()).toMatchObject([{ work: { outcome: { kind: "canceled" } } }]);
    expect(place.execution.workRuns.runs.size).toBe(0);
  });

  test("nobody is sent to a comment that is not in the ticket", async () => {
    const place = await working();
    // The label goes away. The comment does not get in.
    place.tracker.fates.push("answered", "refused");
    await place.cancel();
    await place.go(2);
    const over = "O Trabalho w1 já terminou, cancelado.";
    expect(await place.give("resume")).toMatchObject({ code: "work-ended", text: over });
  });

  test("the last Work is over, and its record may be damaged", async () => {
    const place = await working();
    await place.cancel();
    await place.go(2);
    expect(await place.give("interrupt")).toMatchObject({ kind: "refused", code: "work-ended" });
    place.kept.damaged.add(`work/${place.works()[0]!.unit}`);
    expect(await place.give("cancel")).toEqual({ kind: "unreadable" });
    expect(await place.give("cancel", 0)).toEqual({ kind: "unreadable" });
  });
});

test("an act about a notice, or about what was lost, is not recorded: this Release does not have it", async () => {
  const place = await working();
  for (const text of ["a1 resume", "a1 limit cost 5", "a1 discard", "w1 discard", "check"])
    await expect(place.give(text)).rejects.toThrow("this Release does not do");
  expect(place.ticket().commands).toEqual([]);
  expect(place.kept.receipts.size).toBe(0);
});

test("what an act asks for begins at once, and does not wait for the next cycle", async () => {
  const place = await working();
  const { slots } = place.resources;
  await place.give("interrupt");
  expect(place.works()[0]!.work.shown.text).toBe("interrompido");
  await place.rest();
  expect(slots.held.size).toBe(0);
  await place.give("resume");
  await place.rest();
  expect(slots.held.size).toBe(1);
});

test("resumed before its first run began, it begins at once", async () => {
  const place = await linked();
  const { slots } = place.resources;
  slots.limit = 0;
  place.label();
  await place.go(1);
  await place.give("interrupt");
  await place.rest();
  slots.limit = 1;
  await place.give("resume");
  await place.rest();
  expect(place.openRun()).toBeDefined();
});

describe("a fall while a command is given: the same identity again hears what it would have heard, with one effect", () => {
  const given = async (text: string, fall = Number.POSITIVE_INFINITY) => {
    const place = await working();
    const { writes } = place;
    await place.give("limit minutes 500");
    if (text === "resume") await place.give("interrupt");
    const before = writes.done;
    writes.last = before + fall;
    const answer = await place.give(text);
    const { commands, limits, restrictions, currentRun } = place.works()[0]!.work;
    const work = { commands, limits, restrictions, currentRun };
    return { answer, work, writes: writes.done - before };
  };
  const acts = ["interrupt", "resume", "cancel", "limit minutes 300"];
  test.for(acts.flatMap((text) => [0, 1, 2].map((fall) => ({ text, fall }))))(
    "$text, after $fall writes",
    async ({ text, fall }) => {
      const whole = await given(text);
      // The command, what the Work does, and the answer.
      expect(whole.writes).toBe(3);
      expect(await given(text, fall)).toEqual(whole);
    },
  );
});

test("an identity serves for one ticket only", async () => {
  const place = await working();
  place.world.open(place.issue.repository, 42, label);
  await place.go(1);
  const process = place.process();
  const request = { command: ana("1-a"), ticket: "acme/a#41", text: "interrupt" };
  expect(await process.give(request)).toMatchObject({ kind: "accepted" });
  expect(await process.give({ ...request, ticket: "acme/a#42" })).toEqual({ kind: "conflict" });
});

test("the label went away in the last cycle: an interruption finds the Work canceled", async () => {
  const place = await working();
  place.issue.labels = [];
  await place.look();
  expect(await place.give("interrupt")).toMatchObject({ code: "already-canceling" });
});
