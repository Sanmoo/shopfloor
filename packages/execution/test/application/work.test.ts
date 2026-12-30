import { getEventListeners } from "node:events";
import { failureReason, imageReason } from "@factory/resources/api-test/images";
import { sandboxReason } from "@factory/resources/api-test/sandboxes";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { ContractItem } from "@factory/resources/api/types";
import { describe, expect, test } from "vitest";
import type { AgentStep, ChooseStep } from "../../src/domain/process.ts";
import type { Run } from "../../src/domain/run.ts";
import { verify } from "../domain/verify.ts";
import { invocation, occurrence, profile, sandbox } from "../invocation.ts";
import { definition, type Place, preparing, start } from "./preparing.ts";

const level = (to: Run["level"]["level"]) => ({ level: { version: 1, level: to } });
const delayed = (code: string, text: string) => ({ reason: { code, text }, since: start });
const other: DefinitionVersion = `acme/factory-definition@${"2".repeat(40)}`;
const isWhole = ({ run }: Place) => verify(definition.processes["standard"]!, run());

/** Before the environment. */
const asks = ["authorization", "start"];

describe("without everything that comes before the environment, none is asked for", () => {
  test.each<{
    name: string;
    arrange: (place: Place) => void;
    calls: readonly string[];
    delay: readonly [string, string];
  }>([
    {
      name: "the level does not let it begin",
      arrange: ({ set }) => set(level("suspended")),
      calls: [],
      delay: ["level", "O Trabalho está suspenso ou interrompido."],
    },
    {
      name: "the requester says no",
      arrange: ({ authorization }) => {
        const reason = { code: "held", text: "o Trabalho está suspenso" };
        authorization.units.set("u1", { run: "r1", answer: { kind: "no", reason } });
      },
      calls: ["authorization"],
      delay: ["authorization-denied", "o Trabalho está suspenso"],
    },
    {
      name: "the requester does not know",
      arrange: ({ authorization }) =>
        authorization.units.set("u1", { run: "r1", answer: { kind: "inconclusive" } }),
      calls: ["authorization"],
      delay: ["authorization-inconclusive", "Não foi possível saber se o Trabalho pode avançar."],
    },
    {
      name: "the Installation stops",
      arrange: ({ condition }) => void (condition.isStopping = true),
      calls: asks,
      delay: ["operating-condition", "A Instalação está parando."],
    },
    {
      name: "no Definition is applied",
      arrange: ({ modelQueue }) => void (modelQueue.queues = null),
      calls: asks,
      delay: ["definition-unavailable", "Não há Definição aplicada legível."],
    },
  ])("$name", async ({ arrange, calls, delay }) => {
    const place = preparing({ allocation: null });
    arrange(place);
    const { look, mark } = place.controller();
    const before = mark();
    expect(await look()).toBe(60);
    expect(place.calls).toEqual(calls);
    expect(place.occurrence()).toMatchObject({ attempt: 0, delay: delayed(...delay) });
    expect(place.run()).toMatchObject({ need: null, environmentEvents: [], stops: [] });
    expect(mark()).toBe(before);

    // The same reason is not recorded again, and the instant stays.
    await place.clock.advance(60_000);
    const known = place.run();
    await look();
    expect(place.run()).toBe(known);
  });

  test.each([
    ["the agent", "builder"],
    ["an agent that it may call", "spec-reviewer"],
  ])("the applied Definition does not have %s", async (_name, missing) => {
    const place = preparing({ allocation: null });
    const { [missing]: _, ...queues } = place.modelQueue.queues!;
    place.modelQueue.queues = queues;
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      need: null,
      stops: [
        {
          position: "0",
          step: "build",
          causes: [
            {
              code: "queue-exhausted",
              fact: {
                code: "agent-missing",
                text: `A Definição aplicada não tem o agente ${missing}.`,
              },
              acts: ["restartQueue"],
              profiles: [],
            },
          ],
        },
      ],
    });
    expect(await look()).toBeNull();
  });
});

test("the bound copy is damaged in the middle: the run stops, and what it did stays", async () => {
  const place = preparing({
    sandbox: sandbox({ resource: null }),
    occurrences: [occurrence({ delay: delayed("image-preparing", "…") })],
  });
  const before = place.run();
  place.definitionContent.damage(definition.version);
  const { look } = place.controller();
  expect(await look()).toBeUndefined();
  expect(place.run()).toEqual({
    ...before,
    occurrences: [occurrence()],
    stops: [
      {
        stop: "id-1",
        openedAt: start,
        position: null,
        step: null,
        causes: [
          expect.objectContaining({ code: "process-unreadable", acts: ["checkAgain"] }) as object,
        ],
      },
    ],
  });
  expect(isWhole(place)).toEqual([]);
  expect(await look()).toBeNull();
});

const done = occurrence({ isAttemptOpen: false, result: { change: { exists: true } } });

test("an activity after another one: the bound version says which agent does it", async () => {
  const { standard } = definition.processes;
  const [build, choose] = standard!.entries.implement as [AgentStep, ChooseStep];
  const review = { ...build, name: "review", agent: "spec-reviewer", modifiesChange: false };
  const second = { ...choose, otherwise: { steps: [review] } };
  const place = preparing({
    occurrences: [done, occurrence({ position: "1/otherwise/0", step: "review" })],
    decisions: [{ position: "1", case: "otherwise" }],
  });
  place.definitionContent.keep({
    ...definition,
    version: other,
    processes: { standard: { ...standard!, entries: { implement: [build, second] } } },
  });
  place.set({ request: { ...place.run().request, definition: other } });
  place.modelQueue.queues = {};
  const { look, objects } = place.controller();
  await look();
  expect(place.run()).toMatchObject({
    occurrences: [done, {}],
    stops: [{ position: "1/otherwise/0", step: "review" }],
  });
  place.set({ stops: [] });
  // Nobody asks for the queue of the first one.
  place.modelQueue.queues = { "spec-reviewer": [profile] };
  expect(objects()).toEqual(["run/r1/1/otherwise/0"]);
  expect(await look()).toBe(60);
  expect(place.run().sandbox?.resource).toBe("sandbox-of-id-2");
});

test("no agent does a publication", async () => {
  const publish = occurrence({
    position: "2",
    step: "publish",
    limits: { attempts: 3, minutes: null, costMicroUsd: null },
  });
  const { controller } = preparing({
    occurrences: [done, publish],
    decisions: [{ position: "1", case: "otherwise" }],
  });
  const { objects, plan } = controller();
  expect(objects()).toEqual([]);
  expect(plan("run/r1/2")).toEqual({ due: [] });
});

test.each<[string, Partial<Run>]>([
  ["the end was asked for", level("ended")],
  ["it is final", { outcome: "ended" }],
  ["an agent works", { invocations: [invocation()] }],
  ["the sandbox is lost", { sandbox: sandbox({ isLost: true }) }],
  ["the sandbox refused the work", { sandbox: sandbox({ hasRefused: true }) }],
  [
    "nobody proved that the commands there stopped",
    {
      sandbox: sandbox(),
      invocations: [invocation({ endedAt: start, commands: "abandoned" })],
    },
  ],
])("nothing is due: %s", (_name, change) => {
  const { controller } = preparing({ occurrences: [occurrence()], ...change });
  expect(controller().objects()).toEqual([]);
});

test("a damaged record holds only its own run", async () => {
  const { controller, kept, run } = preparing();
  kept.runs.set("r2", run());
  kept.damaged.add("r2");
  expect(controller().objects()).toEqual(["run/r1/0"]);
});

describe("the environment", () => {
  test("it is asked for once, and the attempt waits for it to open", async () => {
    const place = preparing({ allocation: null });
    const { look, provideEnvironment, mark } = place.controller();
    expect(await look()).toBe(60);
    expect(await look()).toBe(60);
    expect(place.run()).toMatchObject({
      need: "id-1",
      environmentEvents: [{ kind: "environment-needed", at: start, need: "id-1" }],
      sandbox: null,
    });
    expect(place.occurrence()).toMatchObject({
      attempt: 0,
      queue: { index: 0 },
      delay: delayed("no-allocation", "Espera uma Vaga."),
    });
    expect(place.calls).toEqual([...asks, ...asks]);

    const provided = { run: "r1", need: "id-1", allocation: "a1" };
    expect(await provideEnvironment(provided)).toEqual({ kind: "taken" });
    const before = mark();
    expect(await look()).toBe(60);
    expect(place.run()).toMatchObject({ allocation: "a1", need: null });
    expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: true, delay: null });
    expect(mark()).toBe(before);
  });

  test("nobody needs it any more: the need is closed, and the next one is another", async () => {
    const place = preparing({ allocation: null });
    const { look, provideEnvironment } = place.controller();
    await look();
    place.modelQueue.queues = {};
    await look();
    const provided = { run: "r1", need: "id-1", allocation: "a1" };
    expect(await provideEnvironment(provided)).toEqual({ kind: "not-needed" });
    expect(place.run().need).toBeNull();

    place.modelQueue.queues = { builder: [], "spec-reviewer": [] };
    place.set({ stops: [] });
    await look();
    expect(place.run().need).toBe("id-3");
    expect(await provideEnvironment(provided)).toEqual({ kind: "not-needed" });
  });

  test("an order to end while the Installation answers: it is not needed", async () => {
    const place = preparing({ allocation: null });
    const { look, provideEnvironment } = place.controller();
    await look();
    place.during.set("accept", () => place.set(level("ended")));
    const provided = { run: "r1", need: "id-1", allocation: "a1" };
    expect(await provideEnvironment(provided)).toEqual({ kind: "not-needed" });
    expect(place.run().allocation).toBeNull();
  });

  test("the run is final: it is not needed", async () => {
    const place = preparing({ allocation: null });
    const { look, provideEnvironment } = place.controller();
    await look();
    place.set({ outcome: "ended" });
    const provided = { run: "r1", need: "id-1", allocation: "a1" };
    expect(await provideEnvironment(provided)).toEqual({ kind: "not-needed" });
  });

  test("of a run that never started, it is a defect", async () => {
    const { provideEnvironment } = preparing().controller();
    const provided = { run: "r9", need: "id-1", allocation: "a1" };
    await expect(provideEnvironment(provided)).rejects.toThrow("r9 never started");
  });
});

test("another queue: the first profile is the one in use, and the attempt goes on", async () => {
  const queue = { id: "another", index: 1 };
  const place = preparing({ sandbox: sandbox(), occurrences: [occurrence({ queue })] });
  const { look } = place.controller();
  await look();
  const { id, index } = place.occurrence().queue!;
  expect(id).not.toBe("another");
  expect(index).toBe(0);
  place.set({ occurrences: [occurrence({ queue: { id, index: 1 } })] });
  await look();
  expect(place.occurrence()).toMatchObject({ attempt: 2, queue: { id, index: 1 } });
});

/** The requests of one attempt, until the sandbox. */
const requests = (attempt: number, number: number, request: string) => [
  ...asks,
  `declaration ${attempt}/${number}`,
  "image a1",
  `sandbox ${request}`,
];

test("the attempt opens, and each request goes with the identity that was recorded before", async () => {
  const place = preparing();
  const { look } = place.controller();
  expect(await look()).toBe(60);
  expect(place.calls).toEqual(requests(1, 1, "id-1"));
  expect(place.run().sandbox).toEqual({
    request: "id-1",
    image: { image: "image-0", preparation: 1 },
    resource: "sandbox-of-id-1",
    isLost: false,
    hasRefused: false,
    isSilent: false,
  });
  expect(place.occurrence()).toMatchObject({
    attempt: 1,
    isAttemptOpen: true,
    declarations: 1,
    delay: null,
  });
  // The sandbox is there: nobody asks for another one.
  await look();
  expect(place.calls).toEqual([...requests(1, 1, "id-1"), ...asks]);
});

test("the next attempt in the same sandbox asks for no other", async () => {
  const known = occurrence({ attempt: 1, isAttemptOpen: false });
  const place = preparing({ sandbox: sandbox(), occurrences: [known] });
  expect(await place.controller().look()).toBe(60);
  expect(place.calls).toEqual(asks);
  expect(place.run().sandbox).toEqual(sandbox());
  expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true, declarations: 1 });
});

describe("who waits does not spend: the same attempt, and the same requests again", () => {
  test.each<{
    name: string;
    arrange: (place: Place) => void;
    mend: (place: Place) => void;
    calls: readonly string[];
    again: number;
    delay: readonly [string, string];
  }>([
    {
      name: "Engineering cannot read the Declaration yet",
      arrange: ({ engineering }) => void (engineering.readable = false),
      mend: ({ engineering }) => void (engineering.readable = true),
      calls: requests(1, 1, "id-1").slice(0, 3),
      again: 60,
      delay: [
        "preparation-inconclusive",
        "O código ainda não pôde ser preparado. A Factory tenta de novo.",
      ],
    },
    ...(["constructing", "provider-limit"] as const).map((code) => ({
      name: `the image: ${code}`,
      arrange: ({ images }: Place) =>
        void (images.respond = () => ({ kind: "wait", reason: imageReason(code) })),
      mend: ({ images }: Place) =>
        void (images.respond = () => ({ kind: "ready", image: { image: "m", preparation: 1 } })),
      calls: requests(1, 1, "id-1").slice(0, 4),
      again: 60,
      delay: ["image-preparing", imageReason(code).text] as const,
    })),
    ...(
      [
        ["creating", 5, "sandbox-creating", "A Sandbox está sendo criada."],
        [
          "previous-not-ceased",
          60,
          "earlier-sandbox-ending",
          "A Sandbox anterior ainda não terminou.",
        ],
        ["provider-limit", 60, "sandbox-refused", sandboxReason("provider-limit").text],
      ] as const
    ).map(([code, again, delay, text]) => ({
      name: `the sandbox: ${code}`,
      arrange: ({ sandboxes }: Place) =>
        void sandboxes.answers.set("id-1", { kind: "wait", reason: sandboxReason(code) }),
      mend: ({ sandboxes }: Place) => void sandboxes.answers.delete("id-1"),
      calls: requests(1, 1, "id-1"),
      again,
      delay: [delay, text] as const,
    })),
  ])("$name", async ({ arrange, mend, calls, again, delay }) => {
    const place = preparing();
    arrange(place);
    const { look, mark } = place.controller();
    expect(await look()).toBe(again);
    expect(place.calls).toEqual(calls);
    expect(place.occurrence()).toMatchObject({
      attempt: 1,
      isAttemptOpen: true,
      delay: delayed(...delay),
    });
    expect(place.run().stops).toEqual([]);
    const before = mark();
    await place.clock.advance(again * 1000);
    await look();
    expect(place.occurrence().delay).toEqual(delayed(...delay));

    mend(place);
    await look();
    expect(place.run().sandbox).toMatchObject({ request: "id-1", resource: "sandbox-of-id-1" });
    expect(place.occurrence()).toMatchObject({ attempt: 1, declarations: 1, delay: null });
    expect(mark()).toBe(before);
  });

  test("another reason of Resources is recorded, with its instant", async () => {
    const place = preparing();
    const { look } = place.controller();
    for (const code of ["constructing", "verifying"] as const) {
      place.images.respond = () => ({ kind: "wait", reason: imageReason(code) });
      await look();
      await place.clock.advance(60_000);
    }
    const reason = { code: "image-preparing", text: imageReason("verifying").text };
    expect(place.occurrence().delay).toEqual({ reason, since: "2026-12-30T10:01:00.000Z" });
  });

  test("once a sandbox was asked for with an image, no other image goes with that request", async () => {
    const place = preparing();
    const wait = { kind: "wait", reason: sandboxReason("creating") } as const;
    place.sandboxes.answers.set("id-1", wait);
    const { look } = place.controller();
    await look();
    place.images.respond = () => ({ kind: "ready", image: { image: "image-0", preparation: 2 } });
    place.sandboxes.answers.delete("id-1");
    place.calls.length = 0;
    await look();
    expect(place.calls).toEqual([...asks, "sandbox id-1"]);
    expect(place.run().sandbox).toMatchObject({ image: { preparation: 1 } });
  });
});

const item = (id: string, state: ContractItem["state"]): ContractItem => ({
  id,
  state,
  found: "2.39",
  required: "2.47",
  detail: "what the script printed",
});

describe("what somebody has to fix stops the activity, with the attempt open", () => {
  test.each<{
    name: string;
    arrange: (place: Place) => void;
    fact: object;
    details: object | null;
    refused: object | null;
  }>([
    {
      name: "there is no Declaration",
      arrange: ({ engineering }) => void engineering.declarations.set("c1", null),
      fact: {
        code: "declaration-missing",
        text: "a Declaração de ambiente não existe em `.factory/`",
      },
      details: null,
      refused: null,
    },
    {
      name: "the image is refused: the construction failed",
      arrange: ({ images }) =>
        void (images.respond = () => ({
          kind: "refused",
          image: { image: "m", preparation: 4 },
          refusal: { type: "construction-failed", output: "the end of it", minutes: null },
        })),
      fact: { code: "image-refused", text: "A imagem do ambiente foi recusada." },
      details: { kind: "build", output: "the end of it", minutes: null },
      refused: { image: "m", preparation: 4 },
    },
    {
      name: "the image is refused: it lacks something",
      arrange: ({ images }) =>
        void (images.respond = () => ({
          kind: "refused",
          image: { image: "m", preparation: 4 },
          refusal: {
            type: "contract-unmet",
            items: [item("tmp", "met"), item("git", "outdated"), item("bash", "missing")],
          },
        })),
      fact: { code: "image-refused", text: "A imagem do ambiente foi recusada." },
      details: {
        kind: "contract",
        items: [
          { id: "git", state: "outdated", found: "2.39", required: "2.47" },
          { id: "bash", state: "missing", found: "2.39", required: "2.47" },
        ],
      },
      refused: { image: "m", preparation: 4 },
    },
    {
      name: "Resources does not accept the files",
      arrange: ({ images }) =>
        void (images.respond = () => ({
          kind: "invalid",
          problems: [
            { path: "Dockerfile", code: "no-dockerfile", text: "Falta o `Dockerfile`." },
            { path: "", code: "too-large", text: "Ela é grande demais." },
          ],
        })),
      fact: {
        code: "declaration-invalid",
        text: "a Declaração de ambiente é inválida: Falta o `Dockerfile`. Ela é grande demais.",
      },
      details: null,
      refused: null,
    },
  ])("$name", async ({ arrange, fact, details, refused }) => {
    const place = preparing();
    arrange(place);
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      allocation: "a1",
      sandbox: null,
      stops: [
        {
          position: "0",
          causes: [{ code: "preparation-blocked", fact, acts: ["checkAgain"], details }],
        },
      ],
    });
    expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: true, delay: null });
    expect(await look()).toBeNull();

    // Somebody fixed it, and the stop is resolved: the same attempt, another number, and the refused one is named.
    place.set({ stops: [] });
    place.engineering.declarations.set("c1", { Dockerfile: "FROM debian:13" });
    const named: unknown[] = [];
    place.images.respond = ({ supersedes }) => {
      named.push(supersedes);
      return { kind: "ready", image: { image: "m", preparation: 5 } };
    };
    place.calls.length = 0;
    await look();
    expect(place.calls).toEqual(requests(1, 2, "id-3"));
    expect(named).toEqual([refused]);
  });

  test("when the end of the run was asked for, nothing stops any more", async () => {
    const place = preparing();
    place.engineering.declarations.set("c1", null);
    place.during.set("declaration 1/1", () => place.set(level("ended")));
    expect(await place.controller().look()).toBeUndefined();
    expect(place.run()).toMatchObject({ stops: [], sandbox: null });
  });
});

describe("what really failed spends one attempt, and the next one begins alone", () => {
  test.each<{ name: string; arrange: (place: Place, request: string) => void; fact: object }>([
    {
      name: "the image",
      arrange: ({ images }) =>
        void (images.respond = () => ({ kind: "failed", reason: failureReason("step-lost") })),
      fact: { code: "image-failed", text: "A imagem do ambiente não pôde ser preparada." },
    },
    {
      name: "the sandbox",
      arrange: ({ sandboxes }, request) =>
        void sandboxes.answers.set(request, {
          kind: "failed",
          reason: sandboxReason("not-operable"),
        }),
      fact: { code: "sandbox-not-created", text: "O ambiente não pôde ser criado." },
    },
    {
      name: "the sandbox, which was ready and vanished",
      arrange: ({ sandboxes }, request) =>
        void sandboxes.answers.set(request, { kind: "failed", reason: sandboxReason("vanished") }),
      fact: { code: "sandbox-vanished", text: "O ambiente sumiu." },
    },
  ])("$name", async ({ arrange, fact }) => {
    const place = preparing();
    const { look, mark } = place.controller();
    for (const attempt of [1, 2, 3]) {
      const before = mark();
      arrange(place, `id-${attempt}`);
      expect(await look()).toBeUndefined();
      expect(place.occurrence()).toMatchObject({ attempt, isAttemptOpen: false });
      expect(place.run()).toMatchObject({ allocation: "a1", sandbox: null });
      expect(place.calls.filter((call) => call.startsWith("declaration"))).toHaveLength(attempt);
      // It is not the operation that did not advance.
      expect(mark()).not.toBe(before);
    }
    expect(place.run().stops).toMatchObject([
      {
        position: "0",
        causes: [
          {
            code: "attempts-exhausted",
            fact,
            acts: ["grantAttempt"],
            attempts: { used: 3, limit: 3 },
          },
        ],
      },
    ]);
    expect(place.log).toHaveLength(3);
    expect(await look()).toBeNull();
  });

  test("the provider says that the request is wrong: no other attempt begins alone", async () => {
    const place = preparing();
    place.sandboxes.answers.set("id-1", {
      kind: "rejected",
      reason: sandboxReason("invalid-request"),
    });
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    expect(place.run()).toMatchObject({
      sandbox: null,
      stops: [
        {
          causes: [
            {
              code: "failed",
              fact: { code: "sandbox-not-created" },
              acts: ["grantAttempt"],
              attempts: { used: 1, limit: 3 },
            },
          ],
        },
      ],
    });
    expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: false });
    expect(await look()).toBeNull();
  });
});

describe("another request in the same attempt", () => {
  test("the image changed: it is obtained again, and the sandbox has another identity", async () => {
    const place = preparing();
    place.sandboxes.answers.set("id-1", { kind: "image-changed" });
    const { look } = place.controller();
    expect(await look()).toBe(5);
    expect(place.run().sandbox).toBeNull();
    expect(place.occurrence().delay?.reason.code).toBe("sandbox-creating");
    await look();
    expect(place.calls).toEqual([...requests(1, 1, "id-1"), ...requests(1, 2, "id-2")]);
    expect(place.run().sandbox?.resource).toBe("sandbox-of-id-2");
    expect(place.occurrence()).toMatchObject({ attempt: 1, delay: null });
  });

  test.each<[string, (place: Place) => void]>([
    ["to the image", ({ images }) => void (images.respond = () => ({ kind: "slot-unusable" }))],
    [
      "to the sandbox",
      ({ sandboxes }) => void sandboxes.answers.set("id-1", { kind: "slot-unusable" }),
    ],
  ])(
    "the allocation does not serve %s: it is released, and another one is asked for",
    async (_name, arrange) => {
      const place = preparing();
      arrange(place);
      const { look, provideEnvironment } = place.controller();
      expect(await look()).toBe(1);
      expect(place.run()).toMatchObject({ allocation: null, sandbox: null, need: null });
      expect(await look()).toBe(60);
      const { need, environmentEvents } = place.run();
      expect(environmentEvents).toEqual([
        { kind: "environment-released", at: start, allocation: "a1" },
        { kind: "environment-needed", at: start, need },
      ]);
      expect(place.occurrence()).toMatchObject({
        attempt: 1,
        isAttemptOpen: true,
        delay: delayed("no-allocation", "Espera uma Vaga."),
      });
      await provideEnvironment({ run: "r1", need: need!, allocation: "a2" });
      place.images.respond = () => ({ kind: "ready", image: { image: "m", preparation: 1 } });
      await look();
      expect(place.calls.at(-2)).toBe("image a2");
      expect(place.run().sandbox?.resource).toBe("sandbox-of-id-3");
      expect(place.occurrence().attempt).toBe(1);
    },
  );

  test("the identity is of something else: it is a defect, and nothing changes", async () => {
    const place = preparing();
    place.sandboxes.answers.set("id-1", { kind: "conflict" });
    await expect(place.controller().look()).rejects.toThrow("id-1");
    expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: true });
  });
});

describe("what changes while somebody answers", () => {
  test("the attempt ended: it does not end again, and nothing stops", async () => {
    const place = preparing();
    place.engineering.declarations.set("c1", null);
    const over = occurrence({ attempt: 1, isAttemptOpen: false });
    place.during.set("declaration 1/1", () => place.set({ occurrences: [over] }));
    expect(await place.controller().look()).toBeUndefined();
    expect(place.run()).toMatchObject({ occurrences: [over], stops: [] });
  });

  test("the end is asked for: nothing begins, and nothing is due", async () => {
    const place = preparing();
    place.during.set("start", () => place.set(level("ended")));
    const { look } = place.controller();
    expect(await look()).toBeUndefined();
    expect(place.occurrence()).toMatchObject({ attempt: 0, delay: null });
    expect(await look()).toBeNull();
  });
});

describe("the loop stops", () => {
  test("while somebody answers: the work ends at once, and records nothing", async () => {
    const place = preparing();
    const stop = new AbortController();
    const late = Promise.withResolvers<void>();
    place.during.set("image a1", () => late.promise);
    const looking = place.controller().look(stop.signal);
    await new Promise((resolve) => setImmediate(resolve));
    const before = place.run();
    stop.abort();
    expect(await looking).toBeUndefined();
    late.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    expect(place.run()).toBe(before);
    expect(place.calls.at(-1)).toBe("image a1");
  });

  test("much later: the looks before it left nothing in its signal", async () => {
    const { signal } = new AbortController();
    await preparing().controller().look(signal);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });

  test("before it: nothing is asked", async () => {
    const place = preparing();
    expect(await place.controller().look(AbortSignal.abort())).toBeUndefined();
    expect(place.calls).toEqual([]);
  });
});

describe("a fall after each write, or with the answer of a call lost", () => {
  /** Everything answers `wait` once. */
  function slow() {
    const place = preparing({ allocation: null });
    let isImageReady = false;
    const { respond } = place.images;
    place.images.respond = (request) => {
      if (isImageReady) return respond(request);
      isImageReady = true;
      return { kind: "wait", reason: imageReason("constructing") };
    };
    return place;
  }
  /** Until the sandbox is there. The requester gives an allocation to each need, and asks again until it is answered. */
  async function story(place: Place, { look, runs, provideEnvironment }: Controller) {
    while (place.run().sandbox?.resource == null) {
      await look();
      const { need } = runs.find("r1")!;
      if (need !== null) await provideEnvironment({ run: "r1", need, allocation: "a1" });
    }
  }
  type Controller = ReturnType<Place["controller"]>;

  test("every request is repeated with its identity, and there is one of each", async () => {
    const whole = { done: 0, last: Number.POSITIVE_INFINITY };
    const first = slow();
    await story(first, first.controller(whole));
    expect(whole.done).toBeGreaterThan(15);

    for (let last = 0; last < whole.done; last += 1) {
      const place = slow();
      const falls = { done: 0, last };
      await expect(story(place, place.controller(falls))).rejects.toThrow("fell");
      expect(isWhole(place)).toEqual([]);
      await story(place, place.controller());
      const { sandbox: asked, environmentEvents, stops } = place.run();
      const distinct = new Set(
        place.calls.filter((call) => /^(declaration|image|sandbox)/.test(call)),
      );
      expect([...distinct]).toEqual(["declaration 1/1", "image a1", `sandbox ${asked!.request}`]);
      expect(environmentEvents).toHaveLength(1);
      expect(stops).toEqual([]);
      expect(place.occurrence()).toMatchObject({ attempt: 1, declarations: 1 });
    }
  });
});
