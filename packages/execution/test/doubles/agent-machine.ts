import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  AgentHost,
  AgentOrder,
  AgentProcesses,
  AgentSessions,
  CountedMessage,
  ProviderFailure,
  TurnEnd,
} from "../../src/application/agent-port.ts";
import type { Value } from "../../src/api/types.ts";
import type { AgentScript, Move } from "./agent-script.ts";
import { endless, reach, type Writes } from "./writes.ts";

/** Where the sessions are. */
export type Files = {
  write(path: string, text: string): void;
  read(path: string): string;
};
/** The disk, for a test with the real module. */
export const diskFiles: Files = {
  write(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
  read: (path) => readFileSync(path, "utf8"),
};
/** `isFull`: the disk has no space for one more. */
export function memoryFiles(): Files & { readonly texts: Map<string, string>; isFull: boolean } {
  const texts = new Map<string, string>();
  return {
    texts,
    isFull: false,
    write: (path, text) => void texts.set(path, text),
    read(path) {
      const text = texts.get(path);
      if (text === undefined) throw new Error(`${path} does not exist`);
      return text;
    },
  };
}

/** What an agent does when it is created. `never`: it goes on without answering. Another text: why it does not start. */
type Opening = "at once" | "never" | (string & {});

type Process = {
  isAlive: boolean;
  /** It ignores the request to stop. */
  isDeaf: boolean;
  /** Not even the system can end it: it waits for a disk. */
  isStuck: boolean;
  /** The machine lies: it says that it is gone, and it goes on. */
  isHidden: boolean;
  /** The machine does not say what became of it. */
  isUnreadable: boolean;
  readonly died: PromiseWithResolvers<void>;
  /** What each call of a tool gave it. */
  readonly answers: unknown[];
  /** Each session it left: the owner, and where it is. */
  readonly sessions: { readonly delegation: string | null; readonly path: string }[];
};

/**
 * The machine, with the agents that play a script. It outlives the Controller: another one over the same machine finds the same processes.
 * A session is a file with one message per line, and not one of Pi. `directory`: `records/execution`.
 */
export function agentMachine(
  script: AgentScript,
  { files, directory = "records" }: { readonly files: Files; readonly directory?: string },
) {
  const processes = new Map<string, Process>();
  const opening: { of: (order: AgentOrder) => Opening } = { of: () => "at once" };
  /** By run and agent. */
  const turns = new Map<string, number>();
  let sessions = 0;

  const messagesIn = (path: string): CountedMessage[] =>
    files
      .read(path)
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line));

  function end(process: Process): void {
    if (process.isStuck) return;
    process.isAlive = false;
    process.died.resolve();
  }

  function begin(
    order: AgentOrder,
    host: AgentHost,
    process: Process,
  ): ReturnType<AgentProcesses["create"]> {
    const { invocation, run, agent } = order;
    const stopping = Promise.withResolvers<undefined>();
    let isStopping = false;
    /** What the process does after its end never happens. */
    const alive = async <Answer>(asked: Promise<Answer>): Promise<Answer> => {
      const answer = await asked;
      if (!process.isAlive) await new Promise(() => undefined);
      return answer;
    };

    function conversation(delegation: string | null) {
      const continued = delegation === null ? order.session : null;
      const messages = continued ? messagesIn(continued.file) : [];
      const session = messages[0]?.session ?? `session-${++sessions}`;
      // Each profile of a delegation leaves its own.
      const path = join(
        directory,
        "agents",
        invocation,
        "sessions",
        delegation ?? "activity",
        `${session}.jsonl`,
      );
      const save = () => {
        // A turn may be asked of one that is already gone.
        if (process.isAlive)
          files.write(path, messages.map((each) => JSON.stringify(each)).join("\n"));
      };
      let told = messages.length;
      process.sessions.push({ delegation, path });
      save();
      return {
        write(costMicroUsd: number | null, delivers = false) {
          messages.push({ session, id: `m${messages.length + 1}`, costMicroUsd, delivers });
          save();
        },
        async tell() {
          const news = messages.slice(told).map((each) => ({ ...each, delegation }));
          told = messages.length;
          if (news.length > 0) await alive(host.counted(news));
        },
      };
    }
    type Conversation = ReturnType<typeof conversation>;

    async function runCommand(id: string, command: string): Promise<unknown> {
      const answer = host.run({ call: id, command, seconds: null });
      const cancel = async () => {
        await stopping.promise;
        if (process.isAlive) await host.cancelCall(id);
      };
      cancel().catch(() => undefined);
      return await alive(answer);
    }
    async function use(id: string, tool: string, input: Value): Promise<void> {
      const { command = "", path = "", content = "" } = input as Record<string, string>;
      // Pi does not wait for the answer of the others when it is stopped.
      const unlessStopped = (asked: Promise<unknown>) =>
        Promise.race([alive(asked), stopping.promise]);
      const read = () => unlessStopped(host.readFile({ call: id, path }));
      const write = () =>
        unlessStopped(host.writeFile({ call: id, path, content: Buffer.from(content) }));
      const ask = (name: "readTracker" | "requestPreservation") =>
        unlessStopped(host.factoryTool({ call: id, tool: name, input }));
      const tools: Record<string, () => Promise<unknown>> = {
        bash: () => runCommand(id, command),
        read,
        write,
        edit: async () => {
          await read();
          await write();
        },
        readTracker: () => ask("readTracker"),
        requestPreservation: () => ask("requestPreservation"),
      };
      process.answers.push(await tools[tool]?.());
    }

    /** Whether the host let it. As in Pi, what is still to tell goes before. */
    async function call(
      talk: Conversation,
      { tool, delegation }: { readonly tool: string; readonly delegation: string | null },
      act: (call: string) => Promise<void>,
    ): Promise<boolean> {
      await talk.tell();
      const begun = await alive(host.beginCall({ tool, delegation, inScript: false }));
      if (begun.kind === "refused") return false;
      await act(begun.call).finally(() => process.isAlive && host.endCall(begun.call));
      return true;
    }

    async function delegate({ delegate: name, turn }: Extract<Move, { delegate: string }>) {
      const asked = await alive(host.beginDelegation({ agent: name }));
      if (asked.kind === "refused") return;
      const { delegation } = asked;
      let failure: ProviderFailure | null = null;
      let outcome: "completed" | "failed" = "failed";
      // Without quota the host never answers, and asks it to stop.
      const next = () =>
        Promise.race([alive(host.nextProfile({ delegation, failure })), stopping.promise]);
      while ((await next())?.kind === "use") {
        const answer = await perform(turn, delegation);
        failure = answer.kind === "provider-failed" ? answer : null;
        if (failure) continue;
        outcome = "completed";
        break;
      }
      await alive(
        host.endDelegation({ delegation, outcome: isStopping ? "interrupted" : outcome }),
      );
    }

    /** What is not a message of the model. */
    async function happen(move: Extract<Move, { act: unknown } | { hang: true } | { die: true }>) {
      if ("act" in move) await alive(Promise.race([move.act(), stopping.promise]));
      else if ("hang" in move) await stopping.promise;
      else {
        end(process);
        await alive(Promise.resolve());
      }
    }
    /** What ends the turn, if this move does. */
    async function make(
      move: Move,
      talk: Conversation,
      delegation: string | null,
    ): Promise<TurnEnd | undefined> {
      if ("act" in move || "hang" in move || "die" in move) {
        await happen(move);
        return undefined;
      }
      return await say(move, talk, delegation);
    }
    async function say(
      move: Exclude<Move, { act: unknown } | { hang: true } | { die: true }>,
      talk: Conversation,
      delegation: string | null,
    ): Promise<TurnEnd | undefined> {
      const { costMicroUsd = 10_000 } = move;
      talk.write(costMicroUsd, "deliver" in move);
      if ("calls" in move) {
        const calls = move.calls.map(({ tool, input }) =>
          call(talk, { tool, delegation }, (id) => use(id, tool, input)),
        );
        await Promise.all(calls);
        // Pi writes one more when it is stopped in the middle of a command.
        if (isStopping) talk.write(null);
      } else if ("delegate" in move) {
        await call(talk, { tool: "delegate", delegation }, () => delegate(move));
      } else if ("fail" in move) {
        const { fail: category, text, resetsAt = null } = move;
        return { kind: "provider-failed", category, text, resetsAt };
      } else if ("deliver" in move) {
        const isReceived = await call(
          talk,
          { tool: "deliverResult", delegation },
          async () => undefined,
        );
        if (isReceived) return { kind: "delivered", output: move.deliver };
      }
      return undefined;
    }

    async function perform(moves: readonly Move[], delegation: string | null): Promise<TurnEnd> {
      const talk = delegation === null ? activity : conversation(delegation);
      for (const move of moves) {
        const ended = await make(move, talk, delegation);
        await talk.tell();
        if (ended) return ended;
        if (isStopping) return { kind: "stopped" };
      }
      return { kind: "nothing-delivered" };
    }

    const activity = conversation(null);
    let turn: Promise<TurnEnd> | undefined;
    const pid = processes.size;
    const opened = opening.of(order);
    if (opened === "never") process.isDeaf = true;
    if (opened !== "at once" && opened !== "never") end(process);
    const identity = { boot: "b1", processes: [{ pid, startedAt: "1" }] };
    return {
      ready:
        opened === "at once"
          ? Promise.resolve({ kind: "ready", identity })
          : process.died.promise.then(() => ({ kind: "not-started", reason: opened })),
      turn(message) {
        const key = JSON.stringify([run, agent.name]);
        const number = (turns.get(key) ?? 0) + 1;
        turns.set(key, number);
        turn = Promise.race([
          perform(script({ order, message, number }), null),
          process.died.promise.then(() => ({ kind: "lost" as const, text: "It ended." })),
        ]);
        return turn;
      },
      askToStop() {
        if (process.isDeaf) return;
        isStopping = true;
        stopping.resolve(undefined);
        // It closes only after the turn.
        const close = async () => {
          await turn;
          end(process);
        };
        // The Controller of a test may have fallen.
        close().catch(() => undefined);
      },
    };
  }

  return {
    processes,
    opening,
    files,
    /** What a Controller sees of the machine. After its fall, everything here throws. */
    agents: (
      writes: Writes = endless(),
    ): { processes: AgentProcesses; sessions: AgentSessions } => ({
      processes: {
        create(order, host) {
          reach(writes);
          const process: Process = {
            isAlive: true,
            isDeaf: false,
            isStuck: false,
            isUnreadable: false,
            isHidden: false,
            died: Promise.withResolvers(),
            answers: [],
            sessions: [],
          };
          processes.set(order.invocation, process);
          return begin(order, host, process);
        },
        async read(invocation) {
          reach(writes);
          const process = processes.get(invocation);
          if (process?.isUnreadable) return "unknown";
          return process?.isAlive && !process.isHidden ? "alive" : "gone";
        },
        async kill(invocation) {
          reach(writes);
          const process = processes.get(invocation);
          if (process) end(process);
          writes.done += 1;
        },
      },
      sessions: {
        async left(invocation) {
          reach(writes);
          return [...(processes.get(invocation)?.sessions ?? [])];
        },
        async messages(path) {
          reach(writes);
          try {
            return { kind: "read", messages: messagesIn(path) };
          } catch {
            // The test cut it.
            return { kind: "unreadable" };
          }
        },
      },
    }),
  };
}
export type AgentMachine = ReturnType<typeof agentMachine>;
