import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import type { AgentOrder, AgentSetup, OfferedProfile } from "../../application/agent-port.ts";
import { markVariable } from "./machine.ts";

export const bubblewrap = "/usr/bin/bwrap";

/** The folder of the Release in use. */
export const release = join(import.meta.dirname, "../../../../..");
export const factoryNode = "/factory/node";
/** What runs inside, unless a test changes it. */
export const agentProgram = [factoryNode, "/factory/packages/execution/src/adapters/agent/main.ts"];

type Space = {
  readonly variables: Readonly<Record<string, string>>;
  /** Arguments that show folders, in the order in which they are mounted. */
  readonly folders: readonly string[];
  readonly workingDirectory: string;
  readonly program: readonly string[];
};

const readOnly = (from: string, at: string) => ["--ro-bind", from, at];
const writable = (from: string, at: string) => ["--bind", from, at];

/** `/bin` and the others are a link in one machine and a folder in another. */
function asInMachine(path: string): string[] {
  return lstatSync(path).isSymbolicLink()
    ? ["--symlink", readlinkSync(path), path]
    : readOnly(path, path);
}

function systemFolders(): string[] {
  const settings = ["resolv.conf", "hosts", "nsswitch.conf", "localtime", "ssl", "ca-certificates"];
  return [
    ...["/usr", "/bin", "/sbin", "/lib", "/lib64"].filter(existsSync).flatMap(asInMachine),
    // The ones that exist. `bwrap` follows a link before it mounts.
    ...settings.flatMap((name) => ["--ro-bind-try", `/etc/${name}`, `/etc/${name}`]),
    ..."--proc /proc --dev /dev --tmpfs /tmp".split(" "),
    ...readOnly(process.execPath, factoryNode),
  ];
}

/** The arguments of `bwrap`. The machine that the program sees is only what is here. */
export function argumentsOf({ variables, folders, workingDirectory, program }: Space): string[] {
  return [
    // The end of the Controller, by any cause, is the end of everything in here.
    ..."--unshare-user --unshare-pid --unshare-ipc --die-with-parent --new-session".split(" "),
    "--clearenv",
    ...Object.entries(variables).flatMap(([name, value]) => ["--setenv", name, value]),
    ...systemFolders(),
    ...folders,
    "--remount-ro",
    "/",
    "--chdir",
    workingDirectory,
    "--",
    ...program,
  ];
}

/** Of the machine, for one invocation. */
type Folders = {
  readonly pi: string;
  readonly projects: string;
  readonly sessions: string;
  readonly toolOutputs: string;
};

/** `directory`: `records/execution`. */
export const sessionsOf = (directory: string, invocation: string) =>
  join(directory, "agents", invocation, "sessions");
/** One folder in `sessions` for the activity, and one for each delegation. */
export const continuedSession = join("activity", "session.jsonl");

/** The space of an agent, and the order with the paths that exist inside it. */
export function spaceFor(
  order: AgentOrder,
  { pi, projects, sessions, toolOutputs }: Folders,
  program: readonly string[],
  mark: string,
): { readonly space: Space; readonly inside: AgentOrder } {
  const offers = [order.profile, ...order.delegates.flatMap(({ queue }) => queue)];
  // Every profile of an agent and of its delegates uses the same login: the Definition is refused otherwise.
  const login = offers.find(({ credential }) => credential !== null)?.credential;
  const tokens: string[] = [];
  const setup = <Setup extends AgentSetup>(agent: Setup): Setup => ({
    ...agent,
    mcp: agent.mcp.map((server) => ({
      ...server,
      token: server.token && `/keys/${tokens.push(server.token) - 1}`,
    })),
  });
  const offer = (offered: OfferedProfile): OfferedProfile => ({
    ...offered,
    credential: offered.credential && "/login",
  });
  const inside = {
    ...order,
    agent: setup(order.agent),
    profile: offer(order.profile),
    delegates: order.delegates.map((delegate) => ({
      ...setup(delegate),
      queue: delegate.queue.map(offer),
    })),
    views: order.views.map(({ at }) => ({ from: at, at })),
    session: order.session && { file: join("/sessions", continuedSession) },
  };
  const variables = {
    PATH: "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: "/pi",
    PI_CODING_AGENT_DIR: "/pi",
    TMPDIR: order.toolOutputs,
    CLAUDE_CONFIG_DIR: "/login",
    // Without it, `@/path` in a text makes Claude Code send that file to the model.
    CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
    // Without it, Claude Code repeats each request up to 10 times, below the retries of Pi.
    CLAUDE_CODE_MAX_RETRIES: "0",
    // Without it, Claude Code asks again for an answer that breaks as it begins, and only the second one is counted.
    CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
    // Claude Code continues by itself an answer that reaches the limit, and only the last part is counted.
    // It lowers this one to the most that the model accepts.
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: "128000",
    // Every script of the process takes a place, also the ones that wait for a delegation. With the 2 of Pi,
    // these leave none for the agents that they called.
    PI_CODEMODE_MAX_WORKERS: "32",
    [markVariable]: mark,
    // Node opens the channel in the third file, and takes both away from what the program sees.
    NODE_CHANNEL_FD: "3",
    NODE_CHANNEL_SERIALIZATION_MODE: "json",
  };
  const folders = [
    ...readOnly(join(release, "packages"), "/factory/packages"),
    ...readOnly(join(release, "node_modules"), "/factory/node_modules"),
    ...writable(pi, "/pi"),
    ...writable(sessions, "/sessions"),
    ...order.views.flatMap(({ from, at }) => readOnly(from, at)),
    ...writable(toolOutputs, order.toolOutputs),
    ...(login ? [...writable(login, "/login"), ...writable(projects, "/login/projects")] : []),
    ...tokens.flatMap((token, index) => readOnly(token, `/keys/${index}`)),
  ];
  const { workingDirectory } = order;
  return { space: { variables, folders, workingDirectory, program }, inside };
}
