import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { AgentHost, AgentProcess } from "../../src/application/agent-port.ts";
import type { RunRepository, Supervisor } from "../../src/application/ports.ts";
import { spendMessages } from "../../src/domain/cessation.ts";
import { type Clock, textOf } from "@factory/shared/clock";

/** The least that attends one agent: what it calls and what it costs. No limit ends it. */
export function supervisorOf(
  { run, invocation, sandbox }: { run: string; invocation: string; sandbox: string },
  deps: {
    readonly runs: RunRepository;
    readonly sandboxOperation: SandboxOperation;
    readonly clock: Clock;
    /** A tool of the Factory. */
    readonly tool: (call: string) => Promise<string>;
    readonly wake: () => void;
  },
): {
  readonly supervisor: Supervisor;
  readonly host: AgentHost;
  attend(agent: AgentProcess): void;
} {
  const { runs, sandboxOperation, clock } = deps;
  const at = () => textOf(clock.now());
  const since = clock.elapsed();
  let isHalted = false;
  let calls = 0;
  let awaited = 0;
  /** The commands without the answer of the sandbox. */
  const unanswered = new Set<string>();
  let agent: AgentProcess | undefined;
  const idOf = (number: number) => `${invocation}/${number}`;
  const failed = { kind: "failed", text: "It did not work." } as const;
  const refused = { kind: "refused", text: "This tool is not available now." } as const;
  const nobody = async () => {
    throw new Error("the script does not ask for it");
  };
  return {
    attend: (created) => void (agent = created),
    supervisor: {
      halt() {
        if (!isHalted) agent?.askToStop();
        isHalted = true;
      },
      recheck: () => undefined,
      isAwaitingTool: () => awaited > 0,
      unrecordedMs: () => clock.elapsed() - since,
    },
    host: {
      async beginCall({ tool, delegation }) {
        if (isHalted) return refused;
        const number = ++calls;
        runs.update(run, (current) => current, [
          { kind: "call-started", invocation, number, delegation, tool, at: at() },
        ]);
        return { kind: "begun", call: idOf(number) };
      },
      async endCall(call) {
        const number = Number(call.split("/")[1]);
        runs.update(run, (current) => current, [
          { kind: "call-ended", invocation, number, at: at(), mayRun: unanswered.has(call) },
        ]);
      },
      async run({ call: id, command }) {
        const answer = await sandboxOperation.run({
          resource: sandbox,
          id,
          invocation: null,
          argv: ["sh", "-c", command],
          cwd: "/workspace",
          seconds: 120,
          maxOutputBytes: 1000,
        });
        if (answer.kind === "unreachable" || answer.kind === "refused") unanswered.add(id);
        if (answer.kind !== "finished" && answer.kind !== "interrupted") return failed;
        return { ...answer, output: answer.stdout, dropped: 0 } as Awaited<
          ReturnType<AgentHost["run"]>
        >;
      },
      async cancelCall(id) {
        await sandboxOperation.interrupt({ resource: sandbox, id });
      },
      async factoryTool({ call }) {
        awaited += 1;
        const text = await deps.tool(call);
        awaited -= 1;
        deps.wake();
        return { kind: "answered", text };
      },
      async counted(messages) {
        const news = runs.uncounted(messages);
        runs.update(
          run,
          (current) => spendMessages(current, "0", news),
          news.map(({ session, id }) => ({ kind: "message-counted", session, id })),
        );
      },
      async beginDelegation({ agent: name }) {
        const id = `to-${name}`;
        const begun = { id, agent: name, profile: null, from: at() };
        const delegation = { ...begun, to: null, outcome: null, session: null };
        runs.update(run, (current) => ({
          ...current,
          invocations: current.invocations.map((each) => ({
            ...each,
            delegations: [...each.delegations, delegation],
          })),
        }));
        return { kind: "begun", delegation: id };
      },
      nextProfile: async ({ failure }) =>
        failure ? { kind: "over", text: "no profile is left" } : { kind: "use", index: 0 },
      endDelegation: async () => undefined,
      readFile: nobody,
      writeFile: nobody,
    },
  };
}
