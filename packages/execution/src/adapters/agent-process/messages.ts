import { z } from "zod";
import type { AgentHost, AgentOrder, TurnEnd, TurnMessage } from "../../application/agent-port.ts";

/** What goes through the channel between the Controller and the agent process, in JSON. */
export type ToAgent =
  | { readonly kind: "start"; readonly order: AgentOrder }
  | { readonly kind: "turn"; readonly message: TurnMessage }
  | { readonly kind: "stop" }
  /** Without `value`, the call answers nothing. */
  | { readonly kind: "answer"; readonly id: number; readonly value?: unknown };
export type ToController =
  | { readonly kind: "ready" }
  | { readonly kind: "not-started"; readonly reason: string }
  | {
      readonly kind: "ask";
      readonly id: number;
      readonly what: keyof AgentHost;
      readonly with: unknown;
    }
  | { readonly kind: "turn-ended"; readonly end: TurnEnd };

const text = z.string();
const texts = z.array(text);
const amount = z.number();
const optionalText = text.nullable();
const bytes = z.codec(text, z.instanceof(Uint8Array), {
  decode: (base64) => Buffer.from(base64, "base64"),
  encode: (content) => Buffer.from(content).toString("base64"),
});
const nothing = z.undefined();

const fact = z.object({ code: text, text });
const failure = z.object({
  category: z.enum(["transient", "quota", "credits", "request", "unknown"]),
  text,
  resetsAt: optionalText,
});
const refused = z.object({ kind: z.literal("refused"), text });
const failed = z.object({ kind: z.literal("failed"), text });

/** What `AgentHost` receives and answers. `z.encode` before sending, `z.decode` on the other side. */
export const hostCalls: {
  readonly [What in keyof AgentHost]: {
    readonly request: z.ZodType<Parameters<AgentHost[What]>[0]>;
    readonly answer: z.ZodType<Awaited<ReturnType<AgentHost[What]>>>;
  };
} = {
  beginCall: {
    request: z.object({ tool: text, delegation: optionalText, inScript: z.boolean() }),
    answer: z.union([z.object({ kind: z.literal("begun"), call: text }), refused]),
  },
  endCall: { request: text, answer: nothing },
  run: {
    request: z.object({ call: text, command: text, seconds: amount.nullable() }),
    answer: z.union([
      z.object({
        kind: z.literal("finished"),
        exitCode: amount,
        output: bytes,
        dropped: amount,
      }),
      z.object({
        kind: z.literal("timed-out"),
        seconds: amount,
        output: bytes,
        dropped: amount,
      }),
      z.object({ kind: z.literal("interrupted"), output: bytes, dropped: amount }),
      failed,
    ]),
  },
  readFile: {
    request: z.object({ call: text, path: text }),
    answer: z.union([
      z.object({ kind: z.literal("read"), content: bytes }),
      z.object({ kind: z.literal("missing") }),
      failed,
    ]),
  },
  writeFile: {
    request: z.object({ call: text, path: text, content: bytes }),
    answer: z.union([z.object({ kind: z.literal("written") }), failed]),
  },
  factoryTool: {
    request: z.object({
      call: text,
      tool: z.enum(["readTracker", "requestPreservation"]),
      input: z.json(),
    }),
    answer: z.union([z.object({ kind: z.literal("answered"), text }), failed]),
  },
  cancelCall: { request: text, answer: nothing },
  counted: {
    request: z.array(
      z.object({
        session: text,
        id: text,
        costMicroUsd: amount.nonnegative().nullable(),
        delivers: z.boolean(),
        delegation: optionalText,
      }),
    ),
    answer: nothing,
  },
  beginDelegation: {
    request: z.object({ agent: text }),
    answer: z.union([z.object({ kind: z.literal("begun"), delegation: text }), refused]),
  },
  nextProfile: {
    request: z.object({ delegation: text, failure: failure.nullable() }),
    answer: z.union([
      z.object({ kind: z.literal("use"), index: amount }),
      z.object({ kind: z.literal("over"), text }),
    ]),
  },
  endDelegation: {
    request: z.object({
      delegation: text,
      outcome: z.enum(["completed", "failed", "interrupted"]),
    }),
    answer: nothing,
  },
};

export const toController: z.ZodType<ToController> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready") }),
  z.object({ kind: z.literal("not-started"), reason: text }),
  z.object({
    kind: z.literal("ask"),
    id: amount,
    what: z.enum(Object.keys(hostCalls) as (keyof AgentHost)[]),
    with: z.unknown(),
  }),
  z.object({
    kind: z.literal("turn-ended"),
    end: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("delivered"), output: z.json() }),
      z.object({ kind: z.literal("nothing-delivered") }),
      failure.extend({ kind: z.literal("provider-failed") }),
      z.object({ kind: z.literal("stopped") }),
      z.object({ kind: z.literal("lost"), text }),
    ]),
  }),
]);

const agent = z.object({
  name: text,
  systemPrompt: optionalText,
  tools: z.array(z.enum(["read", "bash", "edit", "write", "readTracker", "requestPreservation"])),
  skills: texts,
  mcp: z.array(z.object({ name: text, url: text, token: optionalText, tools: texts })),
});
const offered = z.object({
  profile: z.object({
    name: text,
    harness: z.literal("pi"),
    provider: text,
    model: text,
    reasoning: text,
    credential: text,
  }),
  credential: optionalText,
  unavailable: z.object({ advances: z.boolean(), fact }).nullable(),
});
const presence = z.enum(["required", "optional", "noPullRequest", "noNewVersion"]);
const order = z.object({
  invocation: text,
  run: text,
  agent,
  profile: offered,
  delegates: z.array(agent.extend({ description: text, queue: z.array(offered) })),
  result: z.record(
    text,
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), maxLength: amount, presence }),
      z.object({ type: z.literal("alerts"), presence }),
    ]),
  ),
  hasPullRequest: z.boolean(),
  retries: amount,
  views: z.array(z.object({ from: text, at: text })),
  workingDirectory: text,
  toolOutputs: text,
  session: z.object({ file: text }).nullable(),
});
const turnMessage = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("begin"),
    prompt: text,
    context: z.object({
      kind: z.enum(["first", "resumed"]),
      code: z.array(z.object({ repository: text, path: text, commit: text })),
      inputs: text,
      recovery: z.array(fact),
      unanswered: z.array(z.object({ tool: text })),
      interrupted: z.array(z.object({ agent: text })),
      returned: optionalText,
    }),
  }),
  z.object({ kind: z.literal("correct"), text }),
]);

export const toAgent: z.ZodType<ToAgent> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("start"), order }),
  z.object({ kind: z.literal("turn"), message: turnMessage }),
  z.object({ kind: z.literal("stop") }),
  z.object({ kind: z.literal("answer"), id: amount, value: z.unknown().optional() }),
]);
