import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { imageReason } from "@factory/resources/api-test/images";
import { sandboxReason } from "@factory/resources/api-test/sandboxes";
import { describe, expect, test } from "vitest";
import type { Run } from "../../src/domain/run.ts";
import { endless, type Writes } from "../doubles/writes.ts";
import { verify } from "../domain/verify.ts";
import { invocation, occurrence, sandbox } from "../invocation.ts";
import { definition, type Place, preparing, start } from "./preparing.ts";

const skills = `put skills-builder ${definition.version}`;
const equips = ["prepare 2 sb1", "assemble r1/0", "put 0 r1", skills];
const silent = "A Sandbox não responde. A Factory continua conferindo.";
const undone = "O código ainda não pôde ser preparado. A Factory tenta de novo.";

/** The second attempt has its sandbox, `sb1`, without anything in it. */
async function equipping(change: Partial<Run> = {}) {
  const place = preparing({ sandbox: sandbox(), occurrences: [occurrence()], ...change });
  await place.startUnit();
  return place;
}
/** What was asked after the authorization. */
const asked = ({ calls }: Pick<Place, "calls">) => calls.slice(2);

test("the code, the inputs and the skills go to the sandbox, and what each one answered is recorded", async () => {
  const files = [{ path: "request/ticket.json", text: "{}" }];
  const place = await equipping();
  place.set({ request: { ...place.run().request, files } });
  const { look } = place.controller();
  expect(await look()).toBe(60);
  expect(asked(place)).toEqual(equips);
  const checkouts = [{ repository: "acme/shop", path: "/workspace/checkout", commit: "c1" }];
  const change = { startCommit: "c1", base: "main", currentCommit: null, hasPullRequest: false };
  expect(place.materials.assembled).toEqual([
    {
      run: "r1",
      unit: "u1",
      folder: "0",
      inputs: [
        ...files,
        { path: "request/checkouts.json", text: JSON.stringify(checkouts) },
        { path: "request/change.json", text: JSON.stringify(change) },
      ],
      version: definition.version,
      skills: [
        { agent: "builder", names: ["tdd"] },
        { agent: "spec-reviewer", names: [] },
      ],
      code: checkouts,
    },
  ]);
  expect(place.occurrence()).toMatchObject({
    attempt: 2,
    isAttemptOpen: true,
    delay: null,
    code: { attempt: 2, sandbox: "sb1", checkouts, change, recovery: [] },
    inputs: {
      sandbox: "sb1",
      path: "/workspace/inputs/0",
      skills: [{ agent: "builder", path: "/workspace/inputs/skills-builder" }],
    },
  });

  // It is all there: only the folder of this machine is put together again.
  place.calls.length = 0;
  expect(await look()).toBe(60);
  expect(asked(place)).toEqual(["assemble r1/0"]);

  // Another attempt in the same sandbox: Engineering says what is there, and the inputs stay.
  place.set({ occurrences: [{ ...place.occurrence(), attempt: 3 }] });
  place.calls.length = 0;
  await look();
  expect(asked(place)).toEqual(["prepare 3 sb1", "assemble r1/0"]);
});

test("another sandbox gets everything again", async () => {
  const code = { attempt: 2, sandbox: "sb0", checkouts: [], change: null, recovery: [] };
  const inputs = { sandbox: "sb0", path: "/workspace/inputs/0", skills: [] };
  const place = await equipping({ occurrences: [occurrence({ code, inputs })] });
  await place.controller().look();
  expect(asked(place)).toEqual(equips);
  expect(place.occurrence()).toMatchObject({
    code: { sandbox: "sb1" },
    inputs: { sandbox: "sb1" },
  });
});

describe("who waits does not spend, and the same is asked again", () => {
  test.each<{
    name: string;
    arrange: (place: Place) => void;
    mend: (place: Place) => void;
    calls: readonly string[];
    delay: readonly [string, string];
    after: readonly string[];
  }>([
    {
      name: "Engineering cannot put the code there yet",
      arrange: ({ engineering }) => void (engineering.readable = false),
      mend: ({ engineering }) => void (engineering.readable = true),
      calls: equips.slice(0, 1),
      delay: ["preparation-inconclusive", undone],
      after: equips,
    },
    {
      name: "the copy of the code cannot be read yet",
      arrange: ({ materials }) => void (materials.trouble = "inconclusive"),
      mend: ({ materials }) => void (materials.trouble = null),
      calls: equips.slice(0, 2),
      delay: ["preparation-inconclusive", undone],
      after: equips.slice(1),
    },
    {
      name: "the sandbox does not answer, and it is alive",
      arrange: ({ operation }) => operation.disconnect("sb1"),
      mend: ({ operation }) => operation.reconnect("sb1"),
      calls: [...equips.slice(0, 3), "verify"],
      delay: ["sandbox-silent", silent],
      after: equips.slice(1),
    },
  ])("$name", async ({ arrange, mend, calls, delay, after }) => {
    const place = await equipping();
    arrange(place);
    const { look, mark } = place.controller();
    const before = mark();
    expect(await look()).toBe(60);
    expect(asked(place)).toEqual(calls);
    await place.clock.advance(60_000);
    expect(await look()).toBe(60);
    const [code, text] = delay;
    expect(place.occurrence().delay).toEqual({ reason: { code, text }, since: start });
    expect(place.run().stops).toEqual([]);

    mend(place);
    place.calls.length = 0;
    await look();
    expect(asked(place)).toEqual(after);
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true, delay: null });
    expect(mark()).toBe(before);
  });

  test("it is alive and takes nothing for 10 minutes: it is left, and the attempt fails", async () => {
    const place = await equipping();
    place.operation.disconnect("sb1");
    const { look } = place.controller();
    for (let minute = 0; minute < 10; minute += 1) {
      expect(await look()).toBe(60);
      await place.clock.advance(60_000);
    }
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true });
    expect(await look()).toBeUndefined();
    expect(place.run().sandbox).toMatchObject({ hasRefused: true });
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: false });
  });

  test("what it waited for something else does not count", async () => {
    const delay = {
      reason: { code: "preparation-inconclusive", text: undone },
      since: "2026-12-30T09:00:00.000Z",
    };
    const place = await equipping({ occurrences: [occurrence({ delay })] });
    place.operation.disconnect("sb1");
    expect(await place.controller().look()).toBe(60);
    expect(place.occurrence()).toMatchObject({ isAttemptOpen: true, delay: { since: start } });
  });

  test("nobody knows whether the sandbox lives: Resources is asked again, until it is known", async () => {
    const place = await equipping();
    place.operation.disconnect("sb1");
    place.situation.situations.set("sb1", { kind: "verifying" });
    const { look } = place.controller();
    expect(await look()).toBe(60);
    expect(place.run().sandbox).toEqual(sandbox({ isSilent: true }));
    place.calls.length = 0;
    expect(await look()).toBe(60);
    // Nothing goes there meanwhile.
    expect(asked(place)).toEqual(["verify"]);
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      delay: { reason: { code: "sandbox-silent", text: silent }, since: start },
    });

    place.operation.reconnect("sb1");
    place.situation.situations.set("sb1", { kind: "alive" });
    place.calls.length = 0;
    await look();
    expect(asked(place)).toEqual(["verify", ...equips]);
    expect(place.run().sandbox).toEqual(sandbox());
    expect(place.occurrence().delay).toBeNull();
  });

  test.each([
    [
      "it answers again: the next attempt begins there",
      "alive",
      { attempt: 3, isAttemptOpen: true },
    ],
    ["it is gone: no attempt was spent on it", "ceased", { attempt: 2, isAttemptOpen: false }],
  ] as const)("the attempt ended with the sandbox silent, and %s", async (_name, kind, after) => {
    const place = await equipping({
      sandbox: sandbox({ isSilent: true }),
      occurrences: [occurrence({ isAttemptOpen: false })],
    });
    place.situation.situations.set("sb1", { kind: "verifying" });
    const { look } = place.controller();
    expect(await look()).toBe(60);
    expect(asked(place)).toEqual(["verify"]);
    expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: false });
    place.situation.situations.set("sb1", { kind });
    await look();
    expect(place.occurrence()).toMatchObject(after);
    expect(place.run()).toMatchObject({
      sandbox: { isSilent: false, isLost: kind === "ceased" },
      stops: [],
    });
  });

  test("a sandbox that ended before the run knew it: the next look finds out", async () => {
    const place = preparing();
    // The notice of Resources came when no record had this sandbox yet, and Engineering cannot do anything there.
    place.during.set("prepare 1 sandbox-of-id-1", () => {
      place.engineering.readable = false;
      place.situation.situations.set("sandbox-of-id-1", { kind: "ceased" });
    });
    const { look } = place.controller();
    expect(await look()).toBe(60);
    expect(await look()).toBeUndefined();
    expect(place.run().sandbox?.isLost).toBe(true);
    expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: false });
  });

  test("a command of the invocation before may still run there: nothing goes to the sandbox", async () => {
    const over = { endedAt: start, commands: "unproven" } as const;
    const place = await equipping({
      sandbox: sandbox({ savedTurns: 1 }),
      invocations: [invocation(over)],
    });
    const { look } = place.controller();
    expect(await look()).toBe(60);
    expect(asked(place)).toEqual([]);
    // It answers: only the command keeps it, and that is not time in which it is silent.
    expect(place.occurrence().delay?.reason.code).toBe("earlier-commands-ending");
    place.set({ invocations: [invocation({ ...over, commands: "stopped" })] });
    await look();
    expect(place.occurrence().inputs).not.toBeNull();
  });
});

describe("what somebody has to fix stops the run, and the attempt goes on", () => {
  test("Engineering says that the code cannot be put there", async () => {
    const place = await equipping();
    place.engineering.over.add("u1");
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      sandbox: { resource: "sb1", hasRefused: false },
      occurrences: [{ attempt: 2, isAttemptOpen: true }],
      stops: [
        {
          position: "0",
          causes: [
            {
              code: "preparation-blocked",
              fact: { code: "unit-ended", text: "o Trabalho terminou" },
              acts: ["checkAgain"],
              details: null,
            },
          ],
        },
      ],
    });
    expect(await look()).toBeNull();
  });

  test("the bound copy is damaged while the skills are read: what was done stays", async () => {
    const place = await equipping();
    place.materials.trouble = "unreadable";
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    const { stops, ...rest } = place.run();
    expect(stops).toMatchObject([{ position: null, causes: [{ code: "process-unreadable" }] }]);
    expect(rest).toMatchObject({
      allocation: "a1",
      sandbox: sandbox(),
      occurrences: [{ attempt: 2, isAttemptOpen: true, code: { sandbox: "sb1" } }],
    });
    expect(await look()).toBeNull();
  });
});

describe("what really failed spends the attempt, once, and nothing else begins in that sandbox", () => {
  const refused = { code: "work-refused", text: "O ambiente recusou os arquivos da atividade." };
  const vanished = { code: "sandbox-vanished", text: "O ambiente sumiu." };
  test.each<{
    name: string;
    arrange: (place: Place) => void;
    fact: object;
    marks: object;
  }>([
    {
      name: "the sandbox refuses the code",
      arrange: ({ engineering }) => void engineering.refusing.add("sb1"),
      fact: refused,
      marks: { hasRefused: true },
    },
    {
      name: "the sandbox does not serve any more when it gets the inputs",
      arrange: ({ during, operation }) => void during.set("put 0 r1", () => operation.end("sb1")),
      fact: refused,
      marks: { hasRefused: true },
    },
    {
      name: "the sandbox does not serve any more when it gets the skills",
      arrange: ({ during, operation }) => void during.set(skills, () => operation.end("sb1")),
      fact: refused,
      marks: { hasRefused: true },
    },
    {
      name: "the sandbox does not accept the inputs",
      // The sandbox answers `denied` to a link.
      arrange: ({ materials }) => symlinkSync("nowhere", join(materials.folder("inputs"), "link")),
      fact: refused,
      marks: { hasRefused: true },
    },
    {
      name: "the sandbox is gone when Resources is read",
      arrange: ({ situation }) => void situation.situations.set("sb1", { kind: "ceased" }),
      fact: vanished,
      marks: { isLost: true },
    },
    {
      name: "the sandbox is gone when it gets the inputs",
      arrange: ({ during, operation, situation }) =>
        void during.set("put 0 r1", () => {
          operation.disconnect("sb1");
          situation.situations.set("sb1", { kind: "ceased" });
        }),
      fact: vanished,
      marks: { isLost: true },
    },
  ])("$name", async ({ arrange, fact, marks }) => {
    const place = await equipping({ occurrences: [occurrence({ attempt: 3 })] });
    arrange(place);
    const { look, mark } = place.controller();
    expect(mark()).toBe("3/0/0");
    expect(await look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      sandbox: marks,
      occurrences: [{ attempt: 3, isAttemptOpen: false, inputs: null }],
      stops: [{ causes: [{ code: "attempts-exhausted", fact, attempts: { used: 3, limit: 3 } }] }],
    });
    expect(await look()).toBeNull();
  });

  test("the sandbox is lost while Engineering works in it: the attempt fails once", async () => {
    const place = await equipping();
    place.during.set("prepare 2 sb1", () => {
      const lost = occurrence({ isAttemptOpen: false });
      place.set({ sandbox: sandbox({ isLost: true }), occurrences: [lost] });
      place.engineering.refusing.add("sb1");
    });
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      sandbox: sandbox({ isLost: true }),
      occurrences: [{ attempt: 2, isAttemptOpen: false }],
      stops: [],
    });
    expect(await look()).toBeNull();
  });
});

test("the content of that name is another: it is a defect", async () => {
  const place = await equipping();
  const from = place.materials.folder("inputs");
  await place.operation.putContent({ resource: "sb1", name: "0", identity: "another", from });
  await expect(place.controller().look()).rejects.toThrow("0 is already something else in sb1");
});

test("the loop stops while the folder is put together: nobody writes there after the work ends", async () => {
  const place = await equipping();
  const stop = new AbortController();
  const written = Promise.withResolvers<void>();
  place.during.set("assemble r1/0", () => written.promise);
  let isOver = false;
  const looking = place.controller().look(stop.signal);
  const ending = looking.then(() => void (isOver = true));
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  stop.abort();
  await flush();
  expect(place.calls.at(-1)).toBe("assemble r1/0");
  expect(isOver).toBe(false);
  written.resolve();
  await ending;
  expect(await looking).toBeUndefined();
  expect(place.calls.at(-1)).toBe("assemble r1/0");
});

describe("a fall after each write, or with the answer of a call lost", () => {
  /** From the start until the agent could begin. The image and the sandbox make it wait once. */
  function slow() {
    const place = preparing({ allocation: null });
    const { respond } = place.images;
    place.images.respond = () => {
      place.images.respond = respond;
      return { kind: "wait", reason: imageReason("constructing") };
    };
    return place;
  }
  /** The requester gives an allocation to each need, and asks again until it is answered. */
  async function story(place: Place, writes: Writes) {
    const { look, runs, provideEnvironment } = place.controller(writes);
    while (place.occurrence().inputs === null) {
      const request = place.run().sandbox?.request;
      if (request && !place.sandboxes.answers.has(request)) {
        place.sandboxes.answers.set(request, { kind: "wait", reason: sandboxReason("creating") });
        await look();
      }
      if (request) place.sandboxes.answers.delete(request);
      await look();
      const { need } = runs.find("r1")!;
      if (need !== null) await provideEnvironment({ run: "r1", need, allocation: "a1" });
    }
  }

  test("every request is repeated with its identity, and there is one of each", async () => {
    const whole = endless();
    await story(slow(), whole);

    for (let last = 0; last < whole.done; last += 1) {
      const place = slow();
      await expect(story(place, { done: 0, last })).rejects.toThrow("fell");
      expect(verify(definition.processes["standard"]!, place.run())).toEqual([]);
      await story(place, endless());
      const request = place.run().sandbox!.request;
      const outside = new Set(place.calls.filter((call) => !/^(auth|start|accept)/.test(call)));
      expect([...outside]).toEqual([
        "declaration 1/1",
        "image a1",
        `sandbox ${request}`,
        `prepare 1 sandbox-of-${request}`,
        "assemble r1/0",
        "put 0 r1",
        skills,
      ]);
      expect(place.run()).toMatchObject({ stops: [], environmentEvents: [{}] });
      expect(place.occurrence()).toMatchObject({ attempt: 1, declarations: 1 });
    }
  });
});
