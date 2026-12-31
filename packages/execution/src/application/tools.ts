import type { NoFile, Output, SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { Refused, Unreachable } from "@factory/resources/api/types";
import type { ChangeTools } from "../api/change-tools.ts";
import type { TicketReading } from "../api/ticket-reading.ts";
import type { ActivityRef } from "../api/types.ts";
import type { AgentHost, Failed } from "./agent-port.ts";

const maxReadBytes = 8 * 1024 * 1024;
const maxOutputBytes = 128 * 1024;
const defaultSeconds = 120;

type Ran = Awaited<ReturnType<AgentHost["run"]>>;
type Answered = Awaited<ReturnType<AgentHost["factoryTool"]>>;
/** A call that began and did not end. The sandbox runs its command once, whoever repeats it; `answered` does the same for a tool of the Factory. */
export type OpenCall = {
  readonly number: number;
  /** Its command went out, and nothing proves that it stopped. */
  mayRun: boolean;
  answered?: Promise<Answered>;
};

const failed = (text: string): Failed => ({ kind: "failed", text });
const lost = failed(
  "The command ran, or began to, and its answer was lost. Check before you repeat it.",
);
type Done = Exclude<Awaited<ReturnType<SandboxOperation["run"]>>, Unreachable | Refused>;

function toAgent(answer: Done, seconds: number): Ran {
  const outputOf = ({ stdout, omittedStdout }: Output) => ({
    output: stdout,
    dropped: omittedStdout,
  });
  switch (answer.kind) {
    case "finished":
      return { kind: "finished", exitCode: answer.exitCode, ...outputOf(answer) };
    case "timed-out":
      return { kind: "timed-out", seconds, ...outputOf(answer) };
    case "interrupted":
      return { kind: "interrupted", ...outputOf(answer) };
    case "not-started":
      return failed(answer.detail);
    case "lost":
      return lost;
  }
}

const isSilent = (answer: { readonly kind: string }): answer is Unreachable | Refused =>
  answer.kind === "unreachable" || answer.kind === "refused";

/** What the agent does in the sandbox and with the tools of the Factory. */
export function createTools(deps: {
  readonly invocation: string;
  readonly calls: ReadonlyMap<string, OpenCall>;
  readonly sandboxOperation: SandboxOperation;
  readonly changeTools: ChangeTools;
  readonly ticketReading: TicketReading;
  readonly isOpen: () => boolean;
  readonly unavailable: Failed;
  readonly activity: () => ActivityRef & { readonly sandbox: string };
  readonly workingDirectory: () => string;
  /** Of the turn. */
  readonly secondsLeft: () => number;
  readonly reportSilence: () => Promise<Failed>;
  /** No tool of the Factory owes an answer any more. */
  readonly onAnswered: () => void;
}): {
  readonly host: Pick<AgentHost, "run" | "readFile" | "writeFile" | "factoryTool" | "cancelCall">;
  readonly isAwaiting: () => boolean;
} {
  const { sandboxOperation, reportSilence } = deps;
  let awaited = 0;
  /** The call, if it may act now. */
  const openCall = (call: string) => (deps.isOpen() ? deps.calls.get(call) : undefined);

  async function runCommand(
    open: OpenCall,
    { call: id, command, seconds: asked }: Parameters<AgentHost["run"]>[0],
  ): Promise<Ran> {
    const seconds = Math.min(asked ?? defaultSeconds, Math.max(1, Math.ceil(deps.secondsLeft())));
    open.mayRun = true;
    const answer = await sandboxOperation.run({
      resource: deps.activity().sandbox,
      id,
      invocation: deps.invocation,
      argv: ["bash", "-c", 'exec bash -c "$1" 2>&1', "bash", command],
      cwd: deps.workingDirectory(),
      seconds,
      maxOutputBytes,
    });
    if (isSilent(answer)) {
      await reportSilence();
      // It may go on there: told to try again, the agent would have two of it.
      return lost;
    }
    open.mayRun = false;
    return toAgent(answer, seconds);
  }

  function textOf(path: string, answer: NoFile): string {
    if (answer.kind === "denied") return answer.detail;
    return answer.kind === "too-large"
      ? `The file has ${answer.bytes} bytes, and read takes up to ${maxReadBytes}. Use bash to see a part of it.`
      : `${path} is a folder. Use bash to list it.`;
  }

  async function askOwner({
    call,
    tool,
    input,
  }: Parameters<AgentHost["factoryTool"]>[0]): Promise<Answered> {
    const { sandbox, ...activity } = deps.activity();
    // The agent process checked its form.
    const { reference, offset = 0 } = input as { reference: string; offset?: number };
    awaited += 1;
    try {
      const { kind, text } = await (tool === "readTracker"
        ? deps.ticketReading.read({ ...activity, call, reference, offset })
        : deps.changeTools.requestPreservation({ ...activity, call, sandbox }));
      return kind === "answered" ? { kind, text } : failed(text);
    } finally {
      awaited -= 1;
      if (awaited === 0) deps.onAnswered();
    }
  }

  return {
    isAwaiting: () => awaited > 0,
    host: {
      async run(request) {
        const open = openCall(request.call);
        if (!open) return deps.unavailable;
        return await runCommand(open, request);
      },
      async readFile({ call, path }) {
        if (!openCall(call)) return deps.unavailable;
        const { sandbox: resource } = deps.activity();
        const answer = await sandboxOperation.readFile({ resource, path, maxBytes: maxReadBytes });
        if (isSilent(answer)) return await reportSilence();
        if (answer.kind === "read") return answer;
        return answer.kind === "missing" ? { kind: "missing" } : failed(textOf(path, answer));
      },
      async writeFile({ call, path, content }) {
        if (!openCall(call)) return deps.unavailable;
        const { sandbox: resource } = deps.activity();
        const answer = await sandboxOperation.writeFile({ resource, path, content });
        if (isSilent(answer)) return await reportSilence();
        return answer.kind === "written" ? answer : failed(answer.detail);
      },
      async factoryTool(request) {
        const open = openCall(request.call);
        if (!open) return deps.unavailable;
        open.answered ??= askOwner(request);
        return await open.answered;
      },
      async cancelCall(id) {
        // Also after the end was asked for: to stop it twice changes nothing.
        if (!deps.calls.has(id)) return;
        const { sandbox: resource } = deps.activity();
        const answer = await sandboxOperation.interrupt({ resource, id });
        if (isSilent(answer)) await reportSilence();
      },
    },
  };
}
