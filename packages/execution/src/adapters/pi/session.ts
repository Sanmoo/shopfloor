import { calculateCost } from "@earendil-works/pi-ai/models";
import { z } from "zod";
import type { AgentSessions, CountedMessage } from "../../application/agent-port.ts";
import { modelOf } from "./catalog.ts";

const text = z.string();
const amount = z.number().nonnegative();
const usage = z.object({
  input: amount,
  output: amount,
  cacheRead: amount,
  cacheWrite: amount,
  cost: z.object({ total: amount }),
});
type Usage = z.infer<typeof usage>;

const answer = z.object({
  role: z.literal("assistant"),
  provider: text,
  model: text,
  usage,
  stopReason: text,
  errorMessage: text.default(""),
  content: z.array(z.object({ id: text.optional(), text: text.optional() })),
});
const toolResult = z.object({
  role: z.literal("toolResult"),
  toolCallId: text,
  toolName: text,
  isError: z.boolean(),
  usage: usage.optional(),
});
// What brings a use in a form not listed here makes the session unreadable, and not cheaper.
const absent = z.undefined().optional();
const otherMessage = z.object({ usage: absent }).transform(() => ({ role: "other" as const }));
const otherEntry = z
  .object({ message: absent, usage: absent })
  .transform(() => ({ type: "other" as const }));

const message = z.union([answer, toolResult, otherMessage]);
type Message = z.infer<typeof message>;
const entry = z.union([
  z.object({ type: z.literal("message"), id: text, message }),
  z
    .object({ type: z.literal("model_change"), provider: text, modelId: text })
    .transform(({ type, provider, modelId }) => ({ type, provider, model: modelId })),
  z.object({ type: z.enum(["compaction", "branch_summary"]), id: text, usage }),
  otherEntry,
]);
type Entry = z.infer<typeof entry>;
const session = z.tuple([z.object({ type: z.literal("session"), id: text })], entry);

/** What `AgentSessions.messages` answers, from the text of the file. */
export function readSession(content: string): Awaited<ReturnType<AgentSessions["messages"]>> {
  const parsed = session.safeParse(linesOf(content));
  return parsed.success
    ? { kind: "read", messages: countedMessages(parsed.data) }
    : { kind: "unreadable" };
}

/** The same, of entries that Pi has just written with `model` in use. `delivery`: a call without its result yet, which brings the one of the task. */
export const countEntries = (
  id: string,
  { provider, model }: { readonly provider: string; readonly model: string },
  entries: unknown,
  delivery?: string,
): CountedMessage[] =>
  countedMessages(
    [
      { type: "session", id },
      { type: "model_change", provider, model },
      ...z.array(entry).parse(entries),
    ],
    delivery,
  );

function linesOf(content: string): unknown {
  try {
    return content
      .trimEnd()
      .split("\n")
      .map((line): unknown => JSON.parse(line));
  } catch {
    // A line cut or damaged: `unreadable` says it.
    return undefined;
  }
}

function countedMessages(
  [header, ...entries]: z.infer<typeof session>,
  delivery?: string,
): CountedMessage[] {
  const results = acceptedResults(entries, delivery);
  const counted: CountedMessage[] = [];
  // A compaction and a summary do not say their model: it is the one in use.
  let inUse = { provider: "", model: "" };
  for (const entry of entries) {
    if (entry.type === "model_change") inUse = entry;
    if (entry.type === "model_change" || entry.type === "other") continue;
    const message = entry.type === "message" ? entry.message : undefined;
    const costMicroUsd =
      entry.type === "message" ? messageCost(entry.message) : catalogCost({ ...inUse, ...entry });
    if (costMicroUsd === undefined) continue;
    const delivers =
      message?.role === "assistant" && message.content.some((block) => results.has(block.id));
    counted.push({ session: header.id, id: entry.id, costMicroUsd, delivers });
  }
  return counted;
}

/** The calls. The Factory refuses, as an error, a result in the wrong form or that does not come alone. */
function acceptedResults(entries: readonly Entry[], delivery?: string): Set<string | undefined> {
  const calls = new Set<string | undefined>();
  if (delivery !== undefined) calls.add(delivery);
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
    const { toolName, isError, toolCallId } = entry.message;
    if (toolName === "deliverResult" && !isError) calls.add(toolCallId);
  }
  return calls;
}

/** undefined: it does not count. */
function messageCost(message: Message): number | null | undefined {
  switch (message.role) {
    case "assistant":
      return wasRefused(message) ? undefined : catalogCost(message);
    case "toolResult":
      // Another model, which a script called: only Pi knew which one, and its price.
      return message.usage && microUsd(message.usage.cost.total);
    case "other":
      return undefined;
  }
}

/** The provider did not begin to answer: the bridge may repeat the text of the error as an answer. */
const wasRefused = ({ stopReason, usage, content, errorMessage }: z.infer<typeof answer>) =>
  stopReason === "error" &&
  usage.input + usage.output + usage.cacheRead + usage.cacheWrite === 0 &&
  content.every(({ text }) => text !== undefined && errorMessage.includes(text));

function catalogCost(used: { provider: string; model: string; usage: Usage }): number | null {
  const model = modelOf(used.provider, used.model);
  if (model === undefined) return null;
  const { total } = calculateCost(model, {
    ...used.usage,
    // With the subscription, Claude Code asks for a cache of one hour.
    cacheWrite1h: used.usage.cacheWrite,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  });
  return microUsd(total);
}

/** Rounded up. Zero is a price or an amount of tokens that nobody knows: null. */
function microUsd(usd: number): number | null {
  // Without `toFixed`, the noise of the division by a million would become one more.
  return Math.ceil(Number((usd * 1_000_000).toFixed(6))) || null;
}
