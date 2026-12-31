import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TextContent } from "@earendil-works/pi-ai";
import {
  type BashOperations,
  createBashToolDefinition,
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  defineTool,
  detectSupportedImageMimeTypeFromFile,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { AgentHost } from "../../application/agent-port.ts";

const maxSeconds = 86_400;
const maxWrittenBytes = 1_048_576;
/** Linux runs no program with a longer argument. */
const maxCommandBytes = 131_071;

type Place = {
  readonly host: AgentHost;
  readonly workingDirectory: string;
  /** The home folder of this process, which Pi puts in the place of `~`. */
  readonly home: string;
  /** Each call that the host began, by the id that Pi gives to it. */
  readonly calls: ReadonlyMap<string, string>;
};

/** The four tools of Pi, which act where the host does, and not in this machine. */
export function redirectedTools({ host, workingDirectory, home, calls }: Place): ToolDefinition[] {
  const redirect = <Input extends ToolDefinition["parameters"], Details, State>(
    create: (call: string) => ToolDefinition<Input, Details, State>,
  ) =>
    defineTool({
      ...create(""),
      // The door begins each call before its tool runs.
      execute: (id, ...rest) => create(calls.get(id) as string).execute(id, ...rest),
    });
  const files = (call: string) => ({ operations: hostFiles(host, home, call) });
  return [
    redirect((call) => createReadToolDefinition(workingDirectory, files(call))),
    redirect((call) => createEditToolDefinition(workingDirectory, files(call))),
    redirect((call) => createWriteToolDefinition(workingDirectory, files(call))),
    redirect((call) => hostBash(host, workingDirectory, call)),
  ];
}

/** What Pi asks of the files, in one call. It always asks `access` before it reads. */
function hostFiles(host: AgentHost, home: string, call: string) {
  const isHome = (path: string) => path === home || path.startsWith(`${home}/`);
  const notHome = new Error("Use an absolute path, or one relative to the working directory.");
  let found: Buffer | Error;
  async function readFile(): Promise<Buffer> {
    if (found instanceof Error) throw found;
    return found;
  }

  return {
    readFile,
    async access(path: string): Promise<void> {
      if (isHome(path)) {
        found = notHome;
        return;
      }
      const answer = await host.readFile({ call, path });
      if (answer.kind === "missing") {
        const text = `ENOENT: no such file or directory, access '${path}'`;
        throw Object.assign(new Error(text), { code: "ENOENT" });
      }
      // From here, `edit` would show another text in the place of this one.
      found = answer.kind === "read" ? Buffer.from(answer.content) : new Error(answer.text);
    },
    async detectImageMimeType(): Promise<string | null> {
      // Pi only knows how to tell it from a file, and looks at no more than these bytes.
      const file = join(home, randomUUID());
      try {
        await writeFile(file, (await readFile()).subarray(0, 4100));
        return await detectSupportedImageMimeTypeFromFile(file);
      } finally {
        await rm(file, { force: true });
      }
    },
    async mkdir(): Promise<void> {
      // The host creates the folders when it writes.
    },
    async writeFile(path: string, text: string): Promise<void> {
      if (isHome(path)) throw notHome;
      const content = Buffer.from(text);
      if (content.length > maxWrittenBytes) {
        throw new Error(
          `The content has ${content.length} bytes, and the limit is ${maxWrittenBytes}. Use bash to write it in parts.`,
        );
      }
      const answer = await host.writeFile({ call, path, content });
      if (answer.kind === "failed") throw new Error(answer.text);
    },
  };
}

function hostBash(host: AgentHost, workingDirectory: string, call: string) {
  let notice = "";
  const exec: BashOperations["exec"] = async (command, _, { onData, signal, timeout }) => {
    const bytes = Buffer.byteLength(command);
    if (bytes > maxCommandBytes) {
      throw new Error(
        `The command has ${bytes} bytes, and the limit is ${maxCommandBytes}. Put the content in a file, in parts, and use the file.`,
      );
    }
    const cancel = () => host.cancelCall(call);
    signal?.addEventListener("abort", cancel);
    try {
      const answer = await host.run({ call, command, seconds: secondsOf(timeout) });
      if (answer.kind === "failed") throw new Error(answer.text);
      if (answer.dropped > 0) {
        notice = `[The first ${answer.dropped} bytes were dropped. To keep everything, send the output to a file.]\n`;
      }
      onData(Buffer.from(answer.output));
      // Pi changes these two for its own texts.
      if (answer.kind === "timed-out") throw new Error(`timeout:${answer.seconds}`);
      if (answer.kind === "interrupted") throw new Error("aborted");
      return { exitCode: answer.exitCode };
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  };
  const bash = createBashToolDefinition(workingDirectory, {
    exposeSessionEnvironment: false,
    operations: { exec },
  });
  const execute: typeof bash.execute = async (...given) => {
    try {
      const result = await bash.execute(...given);
      // Pi only keeps the end of a long output: the notice comes after its cut.
      const [{ text }] = result.content as [TextContent];
      const structured = result.structuredContent as { output: string };
      return {
        ...result,
        content: [{ type: "text", text: notice + text }],
        // What a script reads.
        structuredContent: { ...structured, output: notice + structured.output },
      };
    } catch (error) {
      throw new Error(notice + (error as Error).message, { cause: error });
    }
  };
  const description = `${bash.description} Without a timeout, the command stops after 120 seconds.`;
  return { ...bash, description, execute };
}

function secondsOf(timeout: number | undefined): number | null {
  if (timeout === undefined) return null;
  if (timeout <= 0) throw new Error("timeout must be greater than 0 seconds.");
  return Math.min(Math.ceil(timeout), maxSeconds);
}
