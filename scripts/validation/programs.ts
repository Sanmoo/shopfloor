import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Output = {
  /** Null when a signal killed the program. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

export type Programs = Disposable & {
  /** A temporary folder that leaves with the programs. */
  readonly folder: string;
  run(
    command: string,
    args: readonly string[],
    options: {
      readonly cwd: string;
      readonly env?: NodeJS.ProcessEnv;
      /** Nobody reads it: a test in a loop that writes would fill the disk. */
      readonly ignoreStdout?: true;
    },
  ): Promise<Output>;
};

/** Whoever inherits this variable came from a program that this command started. */
const marker = "SHOPFLOOR_VALIDATION";

/** Without a listener, a signal ends the process without its `exit` event. */
const interruptions = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const exitOnSignal = () => process.exit(1);
/** One listener for all of them: tests that run at the same time have many. */
const active = new Set<() => void>();
const disposeAll = () => {
  for (const dispose of active) dispose();
};

/**
 * The programs of one validation. The end of its scope, or of this process before that, kills every
 * process that they left. Only a SIGKILL of this process leaves them behind.
 */
export function createPrograms(): Programs {
  const folder = mkdtempSync(join(tmpdir(), "validation-"));
  const id = randomUUID();
  const running = new Set<number>();
  let count = 0;
  const dispose = () => {
    active.delete(dispose);
    if (active.size === 0) {
      process.off("exit", disposeAll);
      for (const name of interruptions) process.off(name, exitOnSignal);
    }
    killTree(running, id);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  if (active.size === 0) {
    process.on("exit", disposeAll);
    for (const name of interruptions) process.on(name, exitOnSignal);
  }
  active.add(dispose);
  return {
    folder,
    async run(command, args, { cwd, env = process.env, ignoreStdout }) {
      // Files, and not pipes: a process that a test left behind would keep a pipe open forever.
      count += 1;
      const files = [join(folder, `${count}.out`), join(folder, `${count}.err`)] as const;
      const [out, err] = [openSync(files[0], "w"), openSync(files[1], "w")];
      const child = spawn(command, args, {
        cwd,
        env: {
          ...env,
          // Forgotten in a terminal, an option such as `--test-skip-pattern` takes tests out in silence.
          NODE_OPTIONS: undefined,
          // A validation inside another belongs to both.
          [marker]: `${process.env[marker] ?? ""} ${id}`,
        },
        stdio: ["ignore", ignoreStdout ? "ignore" : out, err],
      });
      closeSync(out);
      closeSync(err);
      if (child.pid) running.add(child.pid);
      const [exitCode]: (number | null)[] = await once(child, "exit");
      if (child.pid) running.delete(child.pid);
      const [stdout, stderr] = await Promise.all(files.map((file) => readFile(file, "utf8")));
      return { exitCode: exitCode ?? null, stdout: stdout ?? "", stderr: stderr ?? "" };
    },
    [Symbol.dispose]: dispose,
  };
}

/** The roots, what descends from them, and what has the id: that one may have lost its parent. */
function killTree(roots: ReadonlySet<number>, id: string): void {
  const tree = new Set(roots);
  // Everything stops before anything dies: the child of a dead process no longer says whose it was.
  for (const pid of tree) signal(pid, "SIGSTOP");
  let size: number;
  do {
    size = tree.size;
    for (const { pid, parent, environment } of processes()) {
      if (tree.has(pid) || !(tree.has(parent) || environment.includes(id))) continue;
      tree.add(pid);
      signal(pid, "SIGSTOP");
    }
  } while (tree.size > size);
  for (const pid of tree) signal(pid, "SIGKILL");
}

function* processes() {
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const stat = readProcess(name, "stat");
    // The name of the program comes in parentheses, and may have anything inside.
    const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    yield { pid: Number(name), parent, environment: readProcess(name, "environ") };
  }
}

function readProcess(pid: string, file: "stat" | "environ"): string {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    // It ended meanwhile, or belongs to another user.
    return "";
  }
}

function signal(pid: number, name: "SIGSTOP" | "SIGKILL"): void {
  try {
    process.kill(pid, name);
  } catch {
    // It ended meanwhile, or belongs to another user.
  }
}
