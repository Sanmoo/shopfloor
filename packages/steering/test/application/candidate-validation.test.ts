import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import type { Agent, Definition, Offer, Profile, Step } from "@factory/definition/api/types";
import { expect, test } from "vitest";
import { createCandidateValidation } from "../../src/application/candidate-validation.ts";
import { type Binding, newTicket } from "../../src/domain/ticket/ticket.ts";
import { nothingKept, ticketsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { openUnit } from "../open-unit.ts";

const versionOf = (digit: string) => `acme/factory-definition@${digit.repeat(40)}` as const;
const { agents, targets } = sampleDefinition();
const { builder, "spec-reviewer": reviewer } = agents as Record<string, Agent>;
const shop = targets["shop"]!;

const profileOf = (provider: string, credential = "login"): Profile => ({
  name: provider,
  harness: "pi",
  provider,
  model: "one",
  reasoning: "high",
  credential,
});
/** Every agent offers these providers, in this order. */
const offerOf = ({ agents: all }: Definition, providers: readonly string[]): Offer => ({
  profiles: {},
  queues: Object.fromEntries(
    Object.keys(all).map((name) => [name, providers.map((one) => profileOf(one))]),
  ),
});

type Change = Partial<Omit<Definition, "version">>;
/**
 * `works`: the binding of each open unit, of the tickets 41, 42… All of them use the version 1, of the target `shop`.
 * `bound` and `candidate`: what is not as in the sample.
 */
async function validate({
  works = [{}],
  bound = {},
  candidate = {},
  providers = ["claude-bridge"],
  queues,
  damaged = [],
  unreadable = [],
}: {
  works?: readonly Partial<Binding>[];
  bound?: Change;
  candidate?: Change;
  providers?: readonly string[];
  /** In place of the ones that `providers` gives. */
  queues?: Offer["queues"];
  /** The tickets whose record is. */
  damaged?: readonly string[];
  /** The versions whose copy is. */
  unreadable?: readonly string[];
}) {
  const kept = nothingKept();
  for (const [index, change] of works.entries()) {
    const reference = `Acme/Shop#${41 + index}`;
    const page = { reference, title: "", url: "", editedAt: null, foreignPullRequest: null };
    const identity = { source: 1, node: "I", number: 41 + index, createdAt: "" };
    const observation = { kind: "observed", sentAt: "", item: { kind: "gone" } } as const;
    const binding = { definition: versionOf("1"), target: "shop", repository: "Acme/shop" };
    kept.tickets.set(reference, {
      ...newTicket(identity, { observation, page }, null),
      open: openUnit(`unit ${index}`, { ...binding, ...change }),
    });
  }
  for (const reference of damaged) kept.damaged.add(reference);
  const definitionContent = definitionContentStandIn();
  const wanted = sampleDefinition({ ...candidate, version: versionOf("2") });
  definitionContent.keep(sampleDefinition({ ...bound, version: versionOf("1") }));
  definitionContent.keep(wanted);
  for (const digit of unreadable) definitionContent.damage(versionOf(digit));
  const tickets = ticketsInMemory(kept, endless());
  const offer = offerOf(wanted, providers);
  return await createCandidateValidation({ tickets, definitionContent }).validate({
    candidate: wanted.version,
    offer: { ...offer, queues: { ...offer.queues, ...queues } },
    deadlineAt: "",
  });
}

const w1 = ["acme/shop#41 (w1)"];
const both = [...w1, "acme/shop#42 (w1)"];
const nothing = { kind: "compatible", findings: [] };
const gone = (agent: string) => ({
  severity: "error",
  code: "agent-in-use",
  path: null,
  message: `O agente \`${agent}\` saiu, e um Trabalho em andamento ainda o usa.`,
  fix: `Mantenha \`agents/${agent}.yaml\` até esse Trabalho encerrar, mesmo que a Factory avise que nada o usa.`,
  affected: w1,
});
const notAllowed = (agent: string, index = 0) => ({
  severity: "error",
  code: "live-destination-not-allowed",
  path: `agents/${agent}.models[${index}]`,
  message: `A fila de \`${agent}\` oferece \`openai\`, e um Trabalho em andamento não pode enviar dados a ele.`,
  fix: "Se `allowedDestinations` do alvo deixou de ter `openai`, devolva-o a ela. Senão, tire o perfil da fila ou espere esse Trabalho encerrar.",
  affected: w1,
});
const restricted = (target: string) => ({
  severity: "warning",
  code: "live-use-restricted",
  path: `targets.${target}.allowedDestinations`,
  message: `\`${target}\` deixa de permitir \`mcp:logs\`, que um Trabalho em andamento usa. Ele pode parar na próxima atividade.`,
  fix: "Se é o que você quer, aplique. Senão, devolva o destino à lista.",
  affected: w1,
});
const notRead = (message: string, fix: string, affected = w1) => ({
  severity: "inconclusive",
  code: "not-read",
  path: null,
  message,
  fix,
  affected,
});
const candidateNotRead = notRead(
  "A cópia guardada desta Definição não pode ser lida.",
  "Confira de novo.",
  [],
);
const recordNotRead = notRead(
  "O registro de acme/shop#41 (w1) não pode ser lido.",
  "Siga «Registro estragado», no guia de instalação.",
);

test("a candidate that takes nothing from the open units serves, whatever else it changes", async () => {
  const other = { ...builder!, delegates: [] };
  expect(await validate({ candidate: { agents: { ...agents, other }, processes: {} } })).toEqual(
    nothing,
  );
  // Nobody in the process calls it.
  expect(await validate({ bound: { agents: { ...agents, other } } })).toEqual(nothing);
  expect(await validate({ works: [], candidate: { agents: {} } })).toEqual(nothing);
});

test.for<[string, Change, string[]]>([
  ["of a step", { agents: { "spec-reviewer": reviewer! } }, ["builder"]],
  ["that only another agent calls", { agents: { builder: builder! } }, ["spec-reviewer"]],
  ["and the other, each one by itself", { agents: {} }, ["builder", "spec-reviewer"]],
])("an agent that left is still in use: the one %s", async ([, candidate, names]) => {
  expect(await validate({ candidate })).toEqual({
    kind: "incompatible",
    findings: names.map(gone),
  });
});

test("the agents of every branch of the process are in use, also with a name that every object has", async () => {
  const { processes } = sampleDefinition();
  const [step] = processes["standard"]!.entries.implement as [Extract<Step, { kind: "agent" }>];
  const of = (agent: string): Step => ({ ...step, name: agent, agent });
  const choose: Step = {
    kind: "choose",
    name: "size",
    cases: [
      {
        when: {
          kind: "is",
          value: { from: "change", step: "build", fact: "exists" },
          expected: true,
        },
        steps: [of("constructor")],
      },
    ],
    otherwise: { steps: [of("other")] },
  };
  const standard = { ...processes["standard"]!, entries: { implement: [step, choose] } };
  const bound = {
    agents: { ...agents, constructor: reviewer!, other: reviewer! },
    processes: { standard },
  };
  expect(await validate({ bound })).toEqual({
    kind: "incompatible",
    findings: [gone("constructor"), gone("other")],
  });
});

const lists = (allowedDestinations: readonly string[] | null) => ({ allowedDestinations });
const twoProviders = ["claude-bridge", "openai"];
const withLogs = ["claude-bridge", "mcp:logs"];
test.for<[string, Parameters<typeof validate>[0]]>([
  ["the list of the binding", { works: [lists(["claude-bridge"])] }],
  [
    "the list of the candidate",
    { candidate: { targets: { shop: { ...shop, ...lists(withLogs) } } } },
  ],
  [
    "the list of the candidate, in which the target has another name",
    {
      candidate: {
        targets: {
          shop: { ...shop, repository: "acme/other", ...lists(null) },
          store: { ...shop, repository: "Acme/Shop", ...lists(withLogs) },
        },
      },
    },
  ],
  [
    "the list of the candidate, in which the target has another repository",
    {
      candidate: {
        targets: { shop: { ...shop, repository: "acme/other", ...lists(withLogs) } },
      },
    },
  ],
])("a queue may not offer what an open unit forbids: %s", async ([, given]) => {
  expect(await validate({ ...given, providers: twoProviders })).toEqual({
    kind: "incompatible",
    findings: [notAllowed("builder", 1), notAllowed("spec-reviewer", 1)],
  });
});

test.for<[string, Parameters<typeof validate>[0]]>([
  ["allows it", { works: [lists(twoProviders)] }],
  ["does not have the target", { candidate: { targets: {} } }],
  // Every object has something with this name.
  ["does not have one of any name", { works: [{ target: "constructor", repository: "acme/x" }] }],
])("a queue may offer it when the candidate %s", async ([, given]) => {
  expect(await validate({ ...given, providers: twoProviders })).toEqual(nothing);
});

test("a server that the candidate forbids is a warning, in the target that has the repository now", async () => {
  const store = { ...shop, ...lists(["claude-bridge"]) };
  expect(await validate({ candidate: { targets: { store } } })).toEqual({
    kind: "compatible",
    findings: [restricted("store")],
  });
  const allowed = { ...shop, ...lists(withLogs) };
  expect(await validate({ candidate: { targets: { shop: allowed } } })).toEqual(nothing);
});

test("the agents that call one another in an open unit have one login, also when the candidate parts them", async () => {
  const apart = { agents: { ...agents, builder: { ...builder!, delegates: [] } } };
  const other = (provider: string) => ({ "spec-reviewer": [profileOf(provider, "other")] });
  const finding = {
    severity: "error",
    code: "several-subscription-logins",
    path: "agents/builder.models",
    message:
      "Num Trabalho em andamento, `builder` ainda chama `spec-reviewer`, e nesta Definição eles usam logins diferentes da assinatura: `login`, `other`.",
    fix: "Use a mesma credencial nos perfis deles até esse Trabalho encerrar.",
    affected: w1,
  };
  const refused = { kind: "incompatible", findings: [finding] };
  expect(await validate({ candidate: apart, queues: other("claude-bridge") })).toEqual(refused);
  expect(await validate({ candidate: apart, queues: other("openai") })).toEqual(nothing);
  // Alone, each profile is another process.
  const two = { builder: ["one", "other"].map((login) => profileOf("claude-bridge", login)) };
  expect(await validate({ bound: apart, queues: two })).toEqual(nothing);
});

test("what cannot be read is said, with the unit and what to do", async () => {
  expect(await validate({ works: [{}, {}], unreadable: ["1"] })).toEqual({
    kind: "inconclusive",
    findings: [
      notRead(
        `A cópia da Definição ${versionOf("1")}, usada por um Trabalho em andamento, não pode ser lida.`,
        `Rode \`factory definition check ${"1".repeat(40)}\`: isso conserta a cópia. Não aplique esse commit: confira de novo o seu.`,
        both,
      ),
    ],
  });
  expect(await validate({ works: [], unreadable: ["2"] })).toEqual({
    kind: "inconclusive",
    findings: [candidateNotRead],
  });
  expect(await validate({ damaged: ["Acme/Shop#41"] })).toEqual({
    kind: "inconclusive",
    findings: [recordNotRead],
  });
});

test("an error and what cannot be read come together, and refuse", async () => {
  expect(
    await validate({
      works: [{}, {}],
      candidate: { agents: { builder: builder! } },
      damaged: ["Acme/Shop#41"],
    }),
  ).toEqual({
    kind: "incompatible",
    findings: [recordNotRead, { ...gone("spec-reviewer"), affected: ["acme/shop#42 (w1)"] }],
  });
  // The offer is known also without the copy.
  expect(await validate({ works: [lists([])], providers: ["openai"], unreadable: ["2"] })).toEqual({
    kind: "incompatible",
    findings: [candidateNotRead, notAllowed("builder"), notAllowed("spec-reviewer")],
  });
});

test("the same problem of several units is told once, with all of them", async () => {
  // Both agents use the server.
  const spec = { ...reviewer!, mcp: builder!.mcp };
  const targetsNow = { shop: { ...shop, ...lists(["claude-bridge"]) } };
  const answer = await validate({
    works: [{}, {}],
    bound: { agents: { builder: builder!, "spec-reviewer": spec } },
    candidate: { targets: targetsNow, agents: { builder: builder! } },
  });
  expect(answer).toEqual({
    kind: "incompatible",
    findings: [
      { ...restricted("shop"), affected: both },
      { ...gone("spec-reviewer"), affected: both },
    ],
  });
});
