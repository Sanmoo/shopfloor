import { AsyncLocalStorage } from "node:async_hooks";
import { expect, test } from "vitest";
import type { DefinitionApplication } from "../../src/api/definition-application.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { applicationAfter } from "../../src/domain/installation.ts";
import { changed, example, withFile } from "../domain/example.ts";
import {
  c1,
  c2,
  c3,
  commandOf,
  d1,
  d2,
  d3,
  type Installation,
  judgeLiveUses,
  newInstallation,
} from "./installation.ts";

type Answer = Awaited<ReturnType<DefinitionApplication["apply"]>>;

/** `c1` is applied, and W1 uses it. `c2` does not have the agent `scout`, and `c3` is already kept. */
async function installation() {
  const place = newInstallation();
  const scout = { content: "description: Explora.\nmodels: [sonnet]\ntools: [read]\n" };
  Object.assign(place.commits, {
    [c1]: withFile("agents/scout.yaml", scout),
    [c2]: changed("prompts/build.md", "Implemente", "Faça"),
    [c3]: example,
  });
  judgeLiveUses(place, { W1: "builder", W2: "builder", W3: "scout" });
  const { application } = place.create();
  await application.check({ commit: c3 });
  await application.apply({ command: commandOf(1), commit: c1 });
  place.neighbors.liveBindings.steering.bind("W1", d1);
  return place;
}

type Crossing = {
  readonly event: string;
  readonly happens: (place: Installation) => void;
  /** What it waits for, if someone has it. */
  readonly waitsFor?: "the Configuration" | "the applied version";
  /** Just before this call, it still gives `before`. */
  readonly until: { readonly call: string; readonly time: "first" | "last" };
  readonly before: object;
  readonly after: object;
};

const applied = { kind: "applied", version: d2, base: d1 };
const makesNoDifference = {
  until: { call: "installation.update", time: "last" },
  before: applied,
  after: applied,
} as const;

const crossings: readonly Crossing[] = [
  {
    event: "a unit begins, and the candidate serves it",
    happens: ({ neighbors }) => neighbors.liveBindings.steering.bind("W2", d1),
    waitsFor: "the applied version",
    until: { call: "bindings of steering.current", time: "first" },
    before: applied,
    after: { kind: "superseded", cause: "binding" },
  },
  {
    event: "a unit begins, with an agent that the candidate does not have",
    happens: ({ neighbors }) => neighbors.liveBindings.steering.bind("W3", d1),
    waitsFor: "the applied version",
    until: { call: "validation of steering.validate", time: "first" },
    before: { kind: "refused", diagnostics: [{ code: "agent-in-use", affected: ["W3"] }] },
    after: { kind: "superseded", cause: "binding" },
  },
  {
    event: "the Configuration reserves a credential of the candidate",
    happens: ({ neighbors }) =>
      void (neighbors.reservedReferences.values = { references: ["logs-mcp"] }),
    waitsFor: "the Configuration",
    until: { call: "reservedReferences.current", time: "first" },
    before: { kind: "refused", diagnostics: [{ code: "reserved-credential" }] },
    after: { kind: "superseded", cause: "configuration" },
  },
  {
    event: "the Configuration changes in something else",
    happens: ({ neighbors: { trustSource } }) =>
      void (trustSource.values = { ...trustSource.values!, revision: 2 }),
    waitsFor: "the Configuration",
    ...makesNoDifference,
  },
  {
    event: "another command applies another version",
    happens({ doubles }) {
      const act = { version: d3, configurationRevision: 1, author: "ana", at: "now" };
      const receipt = { id: "1-other", at: "now", author: "ana", act: "apply", input: {} };
      doubles.installation.update(
        (current) => ({ application: applicationAfter(current, act), answer: { kind: "applied" } }),
        receipt,
      );
    },
    waitsFor: "the Configuration",
    until: { call: "installation.find", time: "first" },
    before: { ...applied, base: d3 },
    after: { kind: "superseded", cause: "definition" },
  },
  {
    event: "a stop begins",
    happens: ({ neighbors }) => void (neighbors.operatingCondition.isStopping = true),
    until: { call: "operatingCondition.check", time: "last" },
    before: { kind: "not-now" },
    after: applied,
  },
  {
    event: "a unit ends",
    happens: ({ neighbors }) => neighbors.liveBindings.steering.end("W1"),
    ...makesNoDifference,
  },
];

/** Applies `c2`. Just before the call number `at`, or never, something happens. */
async function cross(at: number, { happens, waitsFor }: Crossing) {
  const place = await installation();
  const { neighbors, doubles } = place;
  const outside = AsyncLocalStorage.snapshot();
  const calls: string[] = [];
  /** What was applied when it happened. */
  let found: DefinitionVersion | undefined;
  let waiting: Promise<unknown> | undefined;
  const event = () => {
    found = doubles.installation.find().applied?.version;
    happens(place);
  };
  function reach(call: string) {
    const isHeld = calls.includes("configurationHold.whileUnchanged");
    if (calls.push(call) !== at + 1) return;
    if (!isHeld || waitsFor === undefined) event();
    else if (waitsFor === "the Configuration")
      waiting = outside(() => neighbors.configurationHold.change(event));
    else waiting = outside(() => place.whileUnchanged(async () => event()));
  }
  const { application } = place.create(
    (port, name) =>
      new Proxy(port, {
        get:
          (target, method) =>
          (...values: unknown[]) => {
            reach(`${name}.${String(method)}`);
            return (Reflect.get(target, method) as (...all: unknown[]) => unknown).apply(
              target,
              values,
            );
          },
      }),
  );
  const answer: Answer = await application.apply({ command: commandOf(2), commit: c2 });
  await waiting;
  return { calls, answer, found, waited: waiting !== undefined, kept: place.kept };
}

const never = -1;

test("whoever sees the live uses is asked last, and then there are only local reads and one transaction", async () => {
  const { calls, answer } = await cross(never, crossings[0]!);
  expect(answer).toMatchObject(applied);
  expect(calls.slice(calls.indexOf("validation of resources.validate"))).toEqual([
    "validation of resources.validate",
    "validation of execution.validate",
    "validation of engineering.validate",
    "bindings of steering.current",
    "validation of steering.validate",
    "configurationHold.whileUnchanged",
    "operatingCondition.check",
    "trustSource.current",
    "reservedReferences.current",
    "bindings of steering.current",
    "installation.find",
    "installation.update",
  ]);
});

test.each(crossings)("$event, just before each call of `apply`", async (crossing) => {
  const { until, before, after } = crossing;
  const { calls } = await cross(never, crossing);
  const last = until.time === "last" ? calls.lastIndexOf(until.call) : calls.indexOf(until.call);
  expect(last).toBeGreaterThan(0);

  for (const [at, call] of calls.entries()) {
    const { answer, found, waited, kept } = await cross(at, crossing);
    const expected = waited ? applied : at <= last ? before : after;
    expect({ at, call, answer }).toMatchObject({ at, call, answer: expected });
    // Who waited finds the candidate already applied.
    expect(found).toBe(waited ? d2 : d1);
    const lines = kept.applications.filter(({ version }) => version === d2);
    expect(lines).toHaveLength(answer.kind === "applied" ? 1 : 0);
  }
});

test("the history has the revision of the Configuration that was read when the version entered", async () => {
  const crossing = crossings.find(({ event }) => event.endsWith("something else"))!;
  const { calls } = await cross(never, crossing);
  const { kept } = await cross(calls.indexOf("configurationHold.whileUnchanged"), crossing);
  expect(kept.applications.at(-1)).toMatchObject({ version: d2, configurationRevision: 2 });
});
