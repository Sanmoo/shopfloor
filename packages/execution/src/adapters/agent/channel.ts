import { z } from "zod";
import type { AgentHost, AgentOrder, TurnEnd, TurnMessage } from "../../application/agent-port.ts";
import { hostCalls, toAgent, type ToController } from "../agent-process/messages.ts";

/** What this side uses of `process`. */
export type Port = {
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "disconnect", listener: () => void): unknown;
  send(message: ToController, sent?: () => void): unknown;
  disconnect(): void;
  exit(): void;
};

export type Agent = {
  readonly turn: (message: TurnMessage) => Promise<TurnEnd>;
  /** Resolves when nothing is left to save. */
  readonly stop: () => Promise<void>;
};

/** The side of the agent process. What fails here ends the process, and the Controller reads why in its stderr. */
export function openChannel(
  port: Port,
  open: (
    order: AgentOrder,
    host: AgentHost,
  ) => Promise<
    ({ readonly kind: "ready" } & Agent) | { readonly kind: "not-started"; readonly reason: string }
  >,
): void {
  const answers = new Map<number, (value: unknown) => void>();
  let asked = 0;

  async function ask(what: keyof AgentHost, given: unknown): Promise<unknown> {
    const { request, answer }: { request: z.ZodType; answer: z.ZodType } = hostCalls[what];
    const id = ++asked;
    const { promise, resolve } = Promise.withResolvers<unknown>();
    answers.set(id, resolve);
    port.send({ kind: "ask", id, what, with: z.encode(request, given) });
    return z.decode(answer, await promise);
  }
  const names = Object.keys(hostCalls) as (keyof AgentHost)[];
  const host = Object.fromEntries(
    names.map((what) => [what, (request: unknown) => ask(what, request)]),
  ) as AgentHost;

  const agent = Promise.withResolvers<Agent>();
  async function start(order: AgentOrder): Promise<void> {
    const opened = await open(order, host);
    if (opened.kind === "not-started") {
      port.send(opened, () => port.disconnect());
      return;
    }
    agent.resolve(opened);
    port.send({ kind: "ready" });
  }

  async function takeTurn(message: TurnMessage): Promise<void> {
    const { turn } = await agent.promise;
    const end = await turn(message);
    // Until it is sent, closing the channel would lose it.
    await new Promise<void>((sent) => void port.send({ kind: "turn-ended", end }, sent));
  }

  let lastTurn = Promise.resolve();
  async function receive(raw: unknown): Promise<void> {
    const message = toAgent.parse(raw);
    switch (message.kind) {
      case "start":
        await start(message.order);
        break;
      case "turn":
        lastTurn = takeTurn(message.message);
        await lastTurn;
        break;
      case "stop": {
        const { stop } = await agent.promise;
        await stop();
        // Its end still goes through the channel.
        await lastTurn;
        port.disconnect();
        break;
      }
      case "answer":
        answers.get(message.id)?.(message.value);
        answers.delete(message.id);
    }
  }
  port.on("message", receive);
  // The Controller is gone, or this side has nothing else to do.
  port.on("disconnect", () => port.exit());
}
