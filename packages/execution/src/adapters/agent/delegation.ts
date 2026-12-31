import { aborted } from "node:util";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type {
  AgentHost,
  AgentOrder,
  FailureCategory,
  OfferedProfile,
  ProviderFailure,
} from "../../application/agent-port.ts";
import { parametersOf, resultOf } from "./factory-tools.ts";

export type NotStarted = { readonly kind: "not-started"; readonly reason: string };
export type Conversation = {
  readonly kind: "ready";
  readonly skills: () => readonly { readonly name: string }[];
  /** One turn. `expand`: Pi changes the command of a skill for its content. */
  readonly ask: (
    text: string,
    expand?: boolean,
  ) => Promise<
    | { readonly kind: "answered"; readonly text: string }
    | { readonly kind: "failed"; readonly failure: ProviderFailure }
    | { readonly kind: "stopped" }
  >;
  readonly close: () => Promise<void>;
};

type Delegate = AgentOrder["delegates"][number];
type Place = {
  readonly host: AgentHost;
  readonly delegates: readonly Delegate[];
  /** `stopping`: aborted when the delegation has to stop. */
  readonly open: (
    agent: Delegate,
    given: {
      readonly profile: OfferedProfile;
      readonly delegation: string;
      readonly stopping: AbortSignal;
    },
  ) => Promise<Conversation | NotStarted>;
};

/** What the agent that delegated reads. The text of the provider goes only to the host, which ends the invocation when a quota ends. */
const reasons: Partial<Record<FailureCategory, string>> = {
  transient: "the model was overloaded or did not answer",
  credits: "the model asks for a paid extra that the subscription does not include",
  request: "the provider refused the request",
  unknown: "the model failed",
};

export function delegateTool({ host, delegates, open }: Place): ToolDefinition {
  /** The last message of the agent, from the first profile that answers. */
  async function answerOf(
    agent: Delegate,
    { prompt, delegation, signal }: { prompt: string; delegation: string; signal: AbortSignal },
  ): Promise<string> {
    const text = `Task from the agent that called you:\n\n${prompt}`;
    let failure: ProviderFailure | null = null;
    // The host has the queue, and says when it is over.
    for (;;) {
      const next = await unlessAborted(host.nextProfile({ delegation, failure }), signal);
      if (next.kind === "over") {
        const reason = (failure && reasons[failure.category]) ?? next.text;
        throw new Error(`The agent ${agent.name} could not run: ${reason}.`);
      }
      const profile = agent.queue[next.index] as OfferedProfile;
      const conversation = await open(agent, { profile, delegation, stopping: signal });
      if (conversation.kind === "not-started") {
        failure = { category: "unknown", text: conversation.reason, resetsAt: null };
        continue;
      }
      const end = await conversation.ask(text).finally(conversation.close);
      if (end.kind === "stopped") throw interrupted();
      if (end.kind === "answered") {
        if (end.text.trim() === "") throw new Error("The agent ended without an answer.");
        return end.text;
      }
      failure = end.failure;
    }
  }

  return defineTool({
    name: "delegate",
    label: "delegate",
    description: [
      "Runs another agent on the same files, in a conversation of its own that sees only your prompt, and returns its last message. Calls made together run at the same time. Agents:",
      ...delegates.map(({ name, description }) => `- ${name}: ${description}`),
    ].join("\n"),
    parameters: parametersOf(
      {
        agent: { type: "string", enum: delegates.map(({ name }) => name) },
        prompt: { type: "string", minLength: 1 },
      },
      ["agent", "prompt"],
    ),
    async execute(_, input, given) {
      // Pi checked the input, and gives a signal to every call.
      const { agent: name, prompt } = input as { agent: string; prompt: string };
      const agent = delegates.find((delegate) => delegate.name === name) as Delegate;
      const signal = given as AbortSignal;
      const delegation = await begin(host, name, signal);
      let outcome: "completed" | "failed" | "interrupted" = "failed";
      try {
        const answer = await answerOf(agent, { prompt, delegation, signal });
        outcome = "completed";
        return resultOf(answer);
      } catch (error) {
        if (signal.aborted) outcome = "interrupted";
        throw error;
      } finally {
        await host.endDelegation({ delegation, outcome });
      }
    },
  });
}

async function begin(host: AgentHost, agent: string, signal: AbortSignal): Promise<string> {
  const asked = host.beginDelegation({ agent });
  // The free place may still come, and nobody would use it.
  const giveBack = async () => {
    const late = await asked;
    if (late.kind === "refused") return;
    await host.endDelegation({ delegation: late.delegation, outcome: "interrupted" });
  };
  signal.addEventListener("abort", giveBack);
  try {
    const answer = await unlessAborted(asked, signal);
    if (answer.kind === "refused") throw new Error(answer.text);
    return answer.delegation;
  } finally {
    signal.removeEventListener("abort", giveBack);
  }
}

const interrupted = () => new Error("The delegation was interrupted.");

/** The host may never answer, when the invocation has to end. */
const unlessAborted = <Answer>(asked: Promise<Answer>, signal: AbortSignal): Promise<Answer> =>
  Promise.race([
    asked,
    aborted(signal, signal).then(() => {
      throw interrupted();
    }),
  ]);
