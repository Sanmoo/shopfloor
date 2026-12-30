import { fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionFactory, ToolInfo } from "@earendil-works/pi-coding-agent";
import { expect, test } from "vitest";
import type { AgentOrder } from "../../../src/application/agent-port.ts";
import { orderFor, readyPi } from "./pi.ts";

const result: AgentOrder["result"] = {
  summary: { type: "text", maxLength: 5, presence: "required" },
  notes: { type: "text", maxLength: 100, presence: "optional" },
  title: { type: "text", maxLength: 256, presence: "noPullRequest" },
  reason: { type: "text", maxLength: 100, presence: "noNewVersion" },
  alerts: { type: "alerts", presence: "required" },
};
const right = { summary: "Fixed", alerts: [] };
const deliver = (input: object) => fauxToolCall("deliverResult", { ...input });
const bash = fauxToolCall("bash", { command: "ls" });
const alone = "Call deliverResult by itself, outside a script, when nothing else is running.";

async function offeredBy(change: Partial<AgentOrder>) {
  let offered: ToolInfo[] = [];
  const look: ExtensionFactory = (api) => {
    api.on("agent_start", () => {
      offered = api.getAllTools();
    });
  };
  const { turn } = await readyPi(change, { extensions: [look] });
  await turn();
  return Object.fromEntries(
    offered.map(({ name, description, parameters }) => [name, { description, parameters }]),
  );
}

test("deliverResult has one parameter for each field, and says when it is required", async () => {
  const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
  const properties = {
    summary: text(5),
    notes: text(100),
    title: { ...text(256), description: "Required: there is no pull request yet." },
    reason: { ...text(100), description: "Required only if you changed nothing." },
    alerts: { type: "array", maxItems: 20, items: text(500) },
  };
  const expected = {
    description:
      "Hands over the result of this task and ends it. Call it alone, when nothing else is running.",
    parameters: {
      type: "object",
      properties,
      required: ["summary", "alerts"],
      additionalProperties: false,
    },
  };
  expect((await offeredBy({ result }))["deliverResult"]).toEqual(expected);
  const { parameters } = (await offeredBy({ result, hasPullRequest: true }))["deliverResult"] ?? {};
  expect(parameters).toEqual({
    ...expected.parameters,
    properties: { ...properties, title: text(256) },
  });
});

test("a result alone is received, and ends the turn", async () => {
  const { turn, counted, faux, requests } = await readyPi({ result });
  expect(await turn([[fauxText("All done."), deliver(right)]])).toEqual({
    kind: "delivered",
    output: right,
  });
  expect(faux.state.callCount).toBe(1);
  expect(counted).toMatchObject([{ delivers: true }]);

  // The Controller may give it back, and what came before is not a result of the new turn.
  expect(await turn([], { kind: "correct", text: "Fix it." })).toEqual({
    kind: "nothing-delivered",
  });
  expect(requests[1]?.at(-2)).toMatchObject({
    isError: false,
    content: [{ type: "text", text: "Received." }],
  });
  expect(counted).toMatchObject([{ delivers: true }, { delivers: false }]);
});

test("a result does not come with another call, nor from a script", async () => {
  const { turn, requests, asked, counted } = await readyPi({ result });
  const code = `try { await tools.deliverResult(${JSON.stringify(right)}); } catch (error) { text(error.message); }`;
  const end = await turn([
    [deliver(right), bash],
    [deliver(right), deliver(right)],
    [fauxToolCall("codemode", { code })],
  ]);
  expect(end).toEqual({ kind: "nothing-delivered" });
  const refused = { isError: true, content: [{ type: "text", text: alone }] };
  expect(requests[1]?.slice(-2)).toMatchObject([refused, { toolName: "bash", isError: false }]);
  expect(requests[2]?.slice(-2)).toMatchObject([refused, refused]);
  expect(requests[3]?.at(-1)).toMatchObject({ content: [{}, { text: alone }] });
  expect(asked.filter((what) => what.startsWith("begin"))).toEqual([
    "begin i1/1 bash",
    "begin i1/2 codemode",
  ]);
  expect(counted.map(({ delivers }) => delivers)).toEqual([false, false, false, false]);
});

test("a result of the wrong form comes back in the same turn, and what it cost counts", async () => {
  const { turn, requests, asked, counted } = await readyPi({ result });
  const wrong = [
    { ...right, summary: "" },
    { ...right, summary: "Fixed!" },
    { ...right, summary: null },
    { ...right, alerts: null },
    { ...right, alerts: ["a", null] },
    { ...right, alerts: ["a".repeat(501)] },
    { ...right, alerts: Array.from({ length: 21 }, () => "a") },
    { ...right, other: "a" },
    { alerts: [] },
  ];
  // Five characters, of two halves each.
  const output = { ...right, summary: "🛠🛠🛠🛠🛠", alerts: ["a".repeat(500)] };
  expect(await turn([...wrong, output].map((input) => [deliver(input)]))).toEqual({
    kind: "delivered",
    output,
  });
  const answers = requests.at(-1)?.filter(({ role }) => role === "toolResult");
  expect(answers).toHaveLength(wrong.length);
  for (const answer of answers ?? []) {
    expect(answer).toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/^Validation failed for tool "deliverResult"/) }],
    });
  }
  expect(asked.filter((what) => what.startsWith("begin"))).toEqual(["begin i1/1 deliverResult"]);
  expect(counted.map(({ delivers }) => delivers)).toEqual([...wrong.map(() => false), true]);
});

test("alerts may come as text, with a list or with one alert", async () => {
  const { turn } = await readyPi({ result });
  const forms = [
    { alerts: "[]", expected: [] },
    { alerts: '["a","b"]', expected: ["a", "b"] },
    { alerts: "[flaky] a", expected: ["[flaky] a"] },
  ];
  for (const { alerts, expected } of forms) {
    // Only alerts: this one stays as it is.
    const summary = "[1]";
    expect(await turn([[deliver({ summary, alerts })]])).toEqual({
      kind: "delivered",
      output: { summary, alerts: expected },
    });
  }
});

test("a result already received is not lost when the agent is asked to stop", async () => {
  const { turn, agent, host } = await readyPi({ result });
  let stopped: Promise<void> | undefined;
  host.endCall = async () => void (stopped = agent.stop());
  expect(await turn([[deliver(right)]])).toEqual({ kind: "delivered", output: right });
  await stopped;
});

const tools = ["readTracker" as const, "requestPreservation" as const];
const agent = { ...orderFor("").agent, tools };

test("offers the tools of the Factory that the agent has", async () => {
  const offered = await offeredBy({ agent });
  const parameters = { type: "object", additionalProperties: false };
  expect(offered["readTracker"]).toEqual({
    description:
      "Reads one item of the tracker of this task, with its comments. It does not search. A long item comes in pages: use offset.",
    parameters: {
      ...parameters,
      properties: { reference: { type: "string" }, offset: { type: "integer", minimum: 0 } },
      required: ["reference"],
    },
  });
  expect(offered["requestPreservation"]).toEqual({
    description: "Saves the commits made so far, in case this task is interrupted.",
    parameters: { ...parameters, properties: {}, required: [] },
  });
  expect(Object.keys(await offeredBy({}))).not.toContain("readTracker");
});

test("the Controller answers the tools of the Factory", async () => {
  const { use, asked, host } = await readyPi({ agent });
  const done = { text: "Done.", isError: false };
  expect(await use("readTracker", { reference: "#7" })).toMatchObject(done);
  expect(await use("readTracker", { reference: "#7", offset: 20 })).toMatchObject(done);
  expect(await use("readTracker", { reference: "#7", offset: -1 })).toMatchObject({
    isError: true,
  });
  expect(await use("requestPreservation", {})).toMatchObject(done);
  expect(await use("requestPreservation", { force: true })).toMatchObject({ isError: true });
  expect(asked.filter((what) => /^(read|request)/.test(what))).toEqual([
    'readTracker i1/1 {"reference":"#7"}',
    'readTracker i1/2 {"reference":"#7","offset":20}',
    "requestPreservation i1/3 {}",
  ]);
  const text = "The tracker does not have #8.";
  host.factoryTool = async () => ({ kind: "failed", text });
  expect(await use("readTracker", { reference: "#8" })).toMatchObject({ text, isError: true });
});
