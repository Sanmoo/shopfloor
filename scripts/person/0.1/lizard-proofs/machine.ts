import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { ProcessResult } from "@lizard-build/sdk";
import { run } from "../../program.ts";
import type { Created } from "./account.ts";

const source = fileURLToPath(
  new URL("../../../../packages/resources/src/adapters/sandbox-program", import.meta.url),
);
/** An argument that only the server and its watcher have. */
export const socket = "/run/factory.sock";

/**
 * One process per line: its number and its arguments, with a tab between them. Only with what the `tr` of busybox also
 * has. It fails if it cannot read a process that still exists: otherwise that would pass for no process.
 */
const argumentsOfAll = String.raw`
cd /proc || exit 1
for process in [0-9]*; do
  if arguments=$(tr '\0\t\n' '\t  ' <$process/cmdline); then
    printf '%s\t%s\n' $process "$arguments"
  elif [ -e $process ]; then
    exit 1
  fi
done`;

/** The program of the Sandbox, as the Release compiles it. */
export async function compile(folder: string): Promise<Buffer> {
  const target = join(folder, "factory-sandbox");
  const env = { ...process.env, CGO_ENABLED: "0", GOOS: "linux", GOARCH: "amd64" };
  const { code, stderr } = await run("go", ["build", "-o", target, "."], { cwd: source, env });
  if (code !== 0) throw new Error(`o programa da Sandbox não compila: ${stderr.trim()}`);
  return readFileSync(target);
}

/** What the proofs use of an answer, whose forms are in `PROTOCOL.md`. */
export interface Reply {
  readonly kind: string;
  readonly detail?: string;
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly pieces?: number;
  readonly items?: readonly { id: string; state: string; detail: string | null }[];
}

export interface Ended {
  readonly kind: string;
  /** Why the program did not start it. */
  readonly detail: string;
  readonly exitCode: number | undefined;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}

/** The program did not answer, or its answer did not arrive whole. */
export class NoAnswer extends Error {}

export type Machine = Awaited<ReturnType<typeof start>>;

/** Starts the server, and returns when it is ready. With `root`, that folder is the / of the commands. */
export async function start({ sandbox, labels }: Created, signal: AbortSignal, root = "") {
  const program = `${root}/factory/program`;

  /** In the machine, outside the root and without the program. */
  const shell = async (script: string): Promise<string> => {
    const result = await sandbox.process.exec(["sh", "-c", script], { timeoutMs: 60_000 });
    const { exitCode, stdout, stderr } = result;
    if (isCut(result)) throw new Error(`a Lizard cortou a saída de \`${script}\``);
    if (exitCode !== 0) throw new Error(`\`${script}\` saiu com ${exitCode}: ${stderr.trim()}`);
    return stdout;
  };

  const exchangeOnce = async (request: object): Promise<Reply> => {
    const result = await sandbox.process.exec([program, "call", "--socket", socket], {
      envs: { FACTORY_REQUEST: JSON.stringify(request) },
      timeoutMs: 90_000,
    });
    const { exitCode, stdout, stderr } = result;
    if (isCut(result))
      throw new NoAnswer(`a Lizard cortou a resposta do programa em ${stdout.length} caracteres`);
    if (exitCode !== 0) throw new NoAnswer(`o programa não respondeu: ${stderr.trim()}`);
    const reply = JSON.parse(stdout) as Reply;
    if (reply.kind === "error") throw new Error(`o programa recusou o pedido: ${reply.detail}`);
    return reply;
  };

  /** As the client of the Factory: the program knows a repeated request, and does not do it again. */
  const exchange = async (request: object): Promise<Reply> => {
    for (const seconds of [1, 5, 15])
      try {
        return await exchangeOnce(request);
      } catch (error) {
        if (!(error instanceof NoAnswer)) throw error;
        await sleep(seconds * 1000, undefined, { signal });
      }
    return exchangeOnce(request);
  };

  /** Short calls, until the answer is not `running`. */
  const ask = async (request: object): Promise<Reply> => {
    for (let waitSeconds = 20; ; waitSeconds = 50) {
      const reply = await exchange({ ...request, waitSeconds });
      if (reply.kind !== "running") return reply;
      await sleep(1000, undefined, { signal });
    }
  };

  const serve = [program, "serve", "--socket", socket, "--resource", labels["resource"]];
  const within = root === "" ? "" : ` --root ${root}`;
  await shell(`chmod 755 ${program} && ${serve.join(" ")}${within} --detach`);
  await ask({ op: "hello" });

  return {
    sandbox,
    labels,
    shell,
    ask,

    /** The processes of the machine, in every namespace, that have these arguments. The oldest first. */
    processesWith: async (...args: readonly string[]): Promise<readonly number[]> => {
      const listed = await shell(argumentsOfAll);
      return listed
        .split("\n")
        .map((line) => line.split("\t"))
        .filter(([, ...own]) => args.every((argument) => own.includes(argument)))
        .map(([id]) => Number(id))
        .toSorted((a, b) => a - b);
    },
  };
}

/** As the user of the image. Without `group`, it ends with the command. */
export function commandOf(argv: readonly string[], seconds: number, group?: string) {
  const id = randomUUID();
  return {
    op: "run",
    id,
    group: group ?? id,
    single: group === undefined,
    argv,
    cwd: "/",
    seconds,
    maxOutputBytes: 131_072,
  };
}

export const endedOf = ({
  kind,
  detail = "",
  exitCode,
  stdout = "",
  stderr = "",
}: Reply): Ended => ({
  kind,
  detail,
  exitCode,
  stdout: Buffer.from(stdout, "base64"),
  stderr: Buffer.from(stderr, "base64"),
});

/** Then the exit code is not the one of the command. */
export const isCut = ({ exitCode, truncated = false }: ProcessResult): boolean =>
  truncated || exitCode === -1;

export const succeeded = ({ kind, exitCode }: Ended): boolean =>
  kind === "finished" && exitCode === 0;

export const outputOf = ({ stdout, stderr }: Ended): string =>
  stdout.toString() + stderr.toString();

/** How a command ended, and the end of what it wrote. */
export const tailOf = (ended: Ended): string =>
  `${ended.kind}${ended.exitCode === undefined ? "" : `, com código ${ended.exitCode}`}: ${ended.detail || outputOf(ended).trim().slice(-600)}`;

export const base = "debian:trixie-slim";

/** Apart from the rest: Docker Hub that does not answer says nothing about Lizard. */
export async function pull(machine: Machine): Promise<void> {
  const pulled = endedOf(await machine.ask(commandOf(["docker", "pull", base], 600)));
  if (!succeeded(pulled)) throw new Error(`não consegui baixar ${base}: ${tailOf(pulled)}`);
}
