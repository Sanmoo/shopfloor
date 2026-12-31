import type { ChildProcess } from "node:child_process";
import { describe } from "@factory/shared/log";
import { z } from "zod";
import type {
  AgentHost,
  AgentOrder,
  AgentProcess,
  ProcessIdentity,
  TurnEnd,
} from "../../application/agent-port.ts";
import { hostCalls, type ToAgent, toController } from "./messages.ts";

const maxErrorBytes = 64 * 1024;
/** A file may have 8 MiB. More of them wait until the process takes the answers of these. */
const filesAtOnce = 4;

/** An agent process that the system did not create. */
export function neverStarted(reason: string): AgentProcess {
  return {
    ready: Promise.resolve({ kind: "not-started", reason }),
    turn: async () => ({ kind: "lost", text: reason }),
    askToStop() {
      // Nobody hears.
    },
  };
}

async function answerOf(host: AgentHost, what: keyof AgentHost, asked: unknown): Promise<unknown> {
  const { request, answer }: { request: z.ZodType; answer: z.ZodType } = hostCalls[what];
  const act = host[what] as (request: unknown) => Promise<unknown>;
  return z.encode(answer, await act.call(host, z.decode(request, asked)));
}

/** The side of the Controller: starts the agent with its order, and attends what it asks. */
export function converse(
  child: ChildProcess,
  order: AgentOrder,
  host: AgentHost,
  { identify, report }: { identify: () => ProcessIdentity; report: (error: unknown) => void },
): AgentProcess {
  const opened = Promise.withResolvers<Awaited<AgentProcess["ready"]>>();
  let turn = Promise.withResolvers<TurnEnd>();
  let trouble = "";
  let errors = Buffer.alloc(0);

  child.stderr?.on("data", (chunk: Buffer) => {
    errors = Buffer.concat([errors, chunk]).subarray(-maxErrorBytes);
  });
  const ended = new Promise<string>((resolve) => {
    child.on("error", (error) => resolve(describe(error)));
    // It comes after the last message.
    child.once("close", (code, signal) => {
      const end = `O processo de agente terminou com ${signal ?? `o código ${code}`}.`;
      resolve([trouble, end, errors.toString()].filter((text) => text !== "").join("\n"));
    });
  });

  /** `left`: when the message is out of this process, or cannot go any more. */
  function send(message: ToAgent, left = () => undefined as void): void {
    // One that does not arrive needs nothing: the process ended, and `ended` says it.
    if (child.connected) child.send(message, left);
    else left();
  }

  /** The turn of each file, in lanes. */
  const lanes = Array.from({ length: filesAtOnce }, () => Promise.resolve());
  let files = 0;
  function inLane(answer: () => Promise<void>): Promise<void> {
    const lane = files++ % filesAtOnce;
    const mine = lanes[lane]!.then(answer);
    lanes[lane] = mine.catch(() => undefined);
    return mine;
  }

  async function receive(raw: unknown): Promise<void> {
    const message = toController.parse(raw);
    switch (message.kind) {
      case "ready":
        opened.resolve({ kind: "ready", identity: identify() });
        break;
      case "not-started":
        opened.resolve(message);
        break;
      case "turn-ended":
        turn.resolve(message.end);
        break;
      case "ask": {
        const { id, what } = message;
        const answer = async () => {
          const value = await answerOf(host, what, message.with);
          await new Promise<void>((left) => send({ kind: "answer", id, value }, left));
        };
        await (what === "readFile" ? inLane(answer) : answer());
      }
    }
  }
  child.on("message", (raw) => {
    receive(raw).catch((error: unknown) => {
      report(error);
      trouble = `A Factory encerrou o processo de agente: ${describe(error)}`;
      child.kill("SIGKILL");
    });
  });

  send({ kind: "start", order });
  return {
    ready: Promise.race([
      opened.promise,
      ended.then((reason) => ({ kind: "not-started" as const, reason })),
    ]),
    async turn(message) {
      turn = Promise.withResolvers();
      send({ kind: "turn", message });
      return await Promise.race([
        turn.promise,
        ended.then((text) => ({ kind: "lost" as const, text })),
      ]);
    },
    askToStop: () => send({ kind: "stop" }),
  };
}
