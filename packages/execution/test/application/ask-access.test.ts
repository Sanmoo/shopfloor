import { describe, expect, test } from "vitest";
import type { Definition } from "@factory/definition/api/types";
import type { Profile } from "../../src/domain/process.ts";
import { occurrence, profile } from "../invocation.ts";
import { definition, start } from "./preparing.ts";
import { type Started, starting } from "./starting.ts";

const other: Profile = {
  ...profile,
  name: "other",
  model: "claude-haiku-5-5",
  credential: "second",
};
const missing = { code: "not-provisioned", text: "credencial não configurada" };

describe("the credential of the model is not there", () => {
  test("the attempt fails, and the next one goes with the next model", async () => {
    const place = await starting();
    place.modelQueue.queues = { builder: [profile, other], "spec-reviewer": [other] };
    place.grants.refused.set("claude", "not-provisioned");
    await place.look();
    expect(place.machine.processes.size).toBe(0);
    await place.cease();
    expect(place.run().stops).toEqual([]);
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: false,
      queue: { index: 1, tried: [{ model: profile.model, reason: missing }] },
    });
    await place.look();
    expect(place.occurrence()).toMatchObject({ attempt: 3, delivery: { number: 1 } });
    expect(place.last().profile).toEqual(other);
  });

  test("no other model is left, and no attempt: both are why it stops", async () => {
    const place = await starting({ occurrences: [occurrence({ attempt: 3, queue: null })] });
    place.grants.refused.set("claude", "not-provisioned");
    await place.look();
    await place.cease();
    expect(place.run().stops).toMatchObject([
      {
        position: "0",
        causes: [
          { code: "attempts-exhausted", fact: { code: "provider-failed" } },
          {
            code: "queue-exhausted",
            fact: { code: "no-model-answered" },
            profiles: [{ model: profile.model, reason: missing }],
          },
        ],
      },
    ]);
  });
});

const model = { kind: "resource", type: "model", name: profile.model };
const server = { kind: "resource", type: "mcp-server", name: "logs" };
const reserved = {
  code: "reserved-or-malformed",
  text: "A credencial é reservada ou está malformada.",
};

test.each<{ name: string; arrange: (place: Started) => void; fact: object; details: object }>([
  {
    name: "the credential of a server is not there",
    arrange: ({ grants }) => void grants.refused.set("logs-mcp", "not-provisioned"),
    fact: { code: "not-provisioned", text: "A credencial não está configurada." },
    details: server,
  },
  {
    name: "the credential of the model is one of the Factory",
    arrange: ({ grants }) => void grants.refused.set("claude", "reserved"),
    fact: reserved,
    details: model,
  },
  {
    name: "the name of the credential is not one",
    arrange: ({ modelQueue }) =>
      void (modelQueue.queues = {
        builder: [{ ...profile, credential: "../claude" }],
        "spec-reviewer": [profile],
      }),
    fact: reserved,
    details: model,
  },
  {
    name: "the request does not let the data go to the server",
    arrange: ({ set, run }) =>
      set({ request: { ...run().request, allowedDestinations: [["claude-bridge"]] } }),
    fact: {
      code: "destination-not-allowed",
      text: "A Definição não permite enviar dados deste repositório a esse destino.",
    },
    details: server,
  },
])("$name: the activity stops, and the attempt goes on", async ({ arrange, fact, details }) => {
  const place = await starting();
  arrange(place);
  expect(await place.look()).toBeUndefined();
  expect(place.machine.processes.size).toBe(0);
  expect(place.last().end).toMatchObject({ cause: "not-started", failsAttempt: false });
  await place.cease();
  expect(place.run().stops).toEqual([
    {
      stop: expect.any(String) as string,
      openedAt: start,
      position: "0",
      step: "build",
      causes: [
        {
          code: "access-blocked",
          fact,
          acts: ["checkAgain"],
          attempts: null,
          spent: null,
          limits: null,
          profiles: [],
          details,
        },
      ],
    },
  ]);
  expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true });
  expect(place.log).toMatchObject([{ code: "access-refused", refusals: [{}] }]);
  expect(await place.look()).toBeNull();
});

describe("the models of an agent that it may call", () => {
  const queueOf = (place: Started) =>
    place.heard[0]!.order.delegates[0]!.queue.map(({ credential, unavailable }) => ({
      credential,
      unavailable,
    }));
  const elsewhere = { ...other, provider: "elsewhere" };

  test("another provider has an access of its own, once, and all of them end together", async () => {
    const place = await starting();
    place.modelQueue.queues = {
      builder: [profile],
      "spec-reviewer": [elsewhere, { ...elsewhere, model: "m2" }, profile],
    };
    const allowedDestinations = [["claude-bridge", "elsewhere", "mcp:logs"]];
    place.set({ request: { ...place.run().request, allowedDestinations } });
    await place.look();
    expect(queueOf(place)).toEqual([
      { credential: "/credentials/second", unavailable: null },
      { credential: "/credentials/second", unavailable: null },
      { credential: "/credentials/claude", unavailable: null },
    ]);
    const { grants } = place.last();
    expect(place.granting.map(({ id }) => id)).toEqual(grants);
    expect(place.granting.at(-1)!.items).toEqual([
      { name: "model", purpose: "model", reference: "second", destination: "elsewhere" },
    ]);
    // The data that may not go to a place may not go there from any of them.
    expect(place.granting.map(({ restrictions }) => restrictions)).toEqual([
      allowedDestinations,
      allowedDestinations,
    ]);
    await place.runControl.setLevel({ run: "r1", version: 1, level: "interrupted" });
    await place.cease();
    expect([...place.grants.granted]).toEqual([]);
  });

  test.each([
    ["not-provisioned", true, "the credential of its model is not set up"],
    ["reserved", false, "the credential of its model may not be used"],
  ] as const)(
    "refused, %s: only that model is out, and the agent works",
    async (cause, advances, text) => {
      const place = await starting();
      place.modelQueue.queues = { builder: [profile], "spec-reviewer": [elsewhere] };
      place.grants.refused.set("second", cause);
      await place.look();
      expect(place.occurrence().delivery).not.toBeNull();
      expect(queueOf(place)).toEqual([
        { credential: null, unavailable: { advances, fact: { code: cause, text } } },
      ]);
    },
  );

  test("another login of the same provider is not even asked for: the process has one", async () => {
    const place = await starting();
    place.modelQueue.queues = { builder: [profile], "spec-reviewer": [other] };
    await place.look();
    expect(place.granting).toHaveLength(1);
    const text = "another Anthropic login is in use by this process";
    expect(queueOf(place)).toEqual([
      { credential: null, unavailable: { advances: true, fact: { code: "another-login", text } } },
    ]);
  });
});

test("the servers of the agents that it may call are in the same access, each one once", async () => {
  const place = await starting();
  const reviewer = definition.agents["spec-reviewer"]!;
  const version: Definition["version"] = `acme/factory-definition@${"3".repeat(40)}`;
  place.definitionContent.keep({
    ...definition,
    version,
    mcpServers: {
      ...definition.mcpServers,
      docs: { url: "https://docs.example/mcp", credential: null },
    },
    prompts: { ...definition.prompts, review: "Review it." },
    agents: {
      ...definition.agents,
      "spec-reviewer": {
        ...reviewer,
        mcp: { logs: ["tail"], docs: ["find"] },
        systemPrompt: "review",
      },
    },
  });
  place.set({ request: { ...place.run().request, definition: version } });
  await place.look();
  expect(place.granting[0]!.items.slice(1)).toEqual([
    { name: "mcp:logs", purpose: "mcp", reference: "logs-mcp", destination: "logs" },
    { name: "mcp:docs", purpose: "mcp", reference: null, destination: "docs" },
  ]);
  expect(place.heard[0]!.order.delegates[0]).toMatchObject({
    systemPrompt: "Review it.",
    mcp: [
      { name: "logs", token: "/credentials/logs-mcp", tools: ["tail"] },
      { name: "docs", url: "https://docs.example/mcp", token: null, tools: ["find"] },
    ],
  });
});

test("an access that somebody already ended is a defect: no agent, and no attempt spent", async () => {
  const place = await starting();
  place.during.set("grant model mcp:logs", async () => {
    await place.grants.end({ id: place.last().grants[0]! });
  });
  await expect(place.look()).rejects.toThrow("is ended");
  expect(place.last().end).toMatchObject({ cause: "internal-failure" });
  await place.cease();
  expect(place.occurrence()).toMatchObject({ attempt: 2, isAttemptOpen: true });
});
