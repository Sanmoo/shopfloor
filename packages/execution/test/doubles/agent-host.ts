import type { AgentHost, CountedMessage } from "../../src/application/agent-port.ts";

/** The Controller and the sandbox of an agent. A test changes `host` to give another answer. */
export function agentHost() {
  /** What the sandbox has, by path. */
  const files = new Map<string, Uint8Array>();
  /** What was asked, in order. */
  const asked: string[] = [];
  const counted: (CountedMessage & { delegation: string | null })[] = [];
  let calls = 0;
  const unused = async () => {
    throw new Error("nobody asks it yet");
  };
  const host: AgentHost = {
    async beginCall({ tool, inScript }) {
      const call = `i1/${++calls}`;
      asked.push(`begin ${call} ${tool}${inScript ? " in a script" : ""}`);
      return { kind: "begun", call };
    },
    async endCall(call) {
      asked.push(`end ${call}`);
    },
    async run({ call, command, seconds }) {
      asked.push(`run ${call} ${command} ${seconds}`);
      return { kind: "finished", exitCode: 0, output: Buffer.from("done"), dropped: 0 };
    },
    async readFile({ call, path }) {
      asked.push(`read ${call} ${path}`);
      const content = files.get(path);
      return content === undefined ? { kind: "missing" } : { kind: "read", content };
    },
    async writeFile({ call, path, content }) {
      asked.push(`write ${call} ${path}`);
      files.set(path, content);
      return { kind: "written" };
    },
    async cancelCall(call) {
      asked.push(`cancel ${call}`);
    },
    async counted(messages) {
      asked.push(`counted ${messages.length}`);
      counted.push(...messages);
    },
    async factoryTool({ call, tool, input }) {
      asked.push(`${tool} ${call} ${JSON.stringify(input)}`);
      return { kind: "answered", text: "Done." };
    },
    beginDelegation: unused,
    nextProfile: unused,
    endDelegation: unused,
  };
  return { host, files, asked, counted };
}
