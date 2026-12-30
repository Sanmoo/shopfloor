import type { AgentHost, CountedMessage } from "../../src/application/agent-port.ts";

/** The Controller and the sandbox of an agent. A test changes `host` to give another answer. */
export function agentHost() {
  /** What the sandbox has, by path. */
  const files = new Map<string, Uint8Array>();
  /** What was asked, in order. */
  const asked: string[] = [];
  const counted: (CountedMessage & { delegation: string | null })[] = [];
  let calls = 0;
  let delegations = 0;
  const host: AgentHost = {
    async beginCall({ tool, delegation, inScript }) {
      const call = `i1/${++calls}`;
      const from = delegation === null ? "" : ` from ${delegation}`;
      asked.push(`begin ${call} ${tool}${inScript ? " in a script" : ""}${from}`);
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
    async beginDelegation({ agent }) {
      const delegation = `d${++delegations}`;
      asked.push(`delegate ${delegation} ${agent}`);
      return { kind: "begun", delegation };
    },
    // A queue of one profile.
    async nextProfile({ delegation, failure }) {
      asked.push(`profile ${delegation} ${failure?.category}`);
      return failure === null
        ? { kind: "use", index: 0 }
        : { kind: "over", text: `it answered: ${failure.text}` };
    },
    async endDelegation({ delegation, outcome }) {
      asked.push(`end ${delegation} ${outcome}`);
    },
  };
  return { host, files, asked, counted };
}
