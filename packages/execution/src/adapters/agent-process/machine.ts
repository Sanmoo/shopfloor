import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ProcessIdentity } from "../../application/agent-port.ts";

/** The value that every process of an invocation has in this variable. */
export const markVariable = "FACTORY_AGENT";

type Found = {
  readonly processes: ProcessIdentity["processes"];
  /** false: there may be one more. */
  readonly isWhole: boolean;
};

const hasEnded = ["ENOENT", "ESRCH"];
const isDenied = ["EACCES", "EPERM"];

/** What the machine says about the processes of an invocation. `proc`: `/proc`, except in a test. */
export function machineProcesses(proc: string) {
  function readUnless(codes: readonly (string | undefined)[], path: string): Buffer | undefined {
    try {
      return readFileSync(join(proc, path));
    } catch (error) {
      if (codes.includes((error as NodeJS.ErrnoException).code)) return undefined;
      throw error;
    }
  }

  /** undefined: it ended, also when only its parent has not collected it yet. */
  function startOf(pid: number): string | undefined {
    const stat = readUnless(hasEnded, `${pid}/stat`)?.toString() ?? "";
    // The name of the program comes before, in parentheses, and may have anything in it.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" ? undefined : fields[19];
  }

  function marked(mark: string): Found {
    const processes: { pid: number; startedAt: string }[] = [];
    let isWhole = true;
    for (const pid of readdirSync(proc).map(Number)) {
      if (Number.isNaN(pid)) continue;
      // Denied: it belongs to another user, and no agent does.
      const environment = readUnless([...hasEnded, ...isDenied], `${pid}/environ`);
      const startedAt = startOf(pid);
      if (environment === undefined || startedAt === undefined) continue;
      // It is ending, and no longer says whose it is. One that somebody began without any variable still has its command.
      if (environment.length === 0 && readUnless(hasEnded, `${pid}/cmdline`)?.length === 0)
        isWhole = false;
      const variables = environment.toString().split("\0");
      if (variables.includes(`${markVariable}=${mark}`)) processes.push({ pid, startedAt });
    }
    return { processes, isWhole };
  }

  const boot = () => readFileSync(join(proc, "sys/kernel/random/boot_id"), "utf8").trim();

  function find(mark: string, identity: ProcessIdentity | null): Found {
    const current = boot();
    if (identity === null) return marked(mark);
    const processes = identity.processes.filter(({ pid, startedAt }) => startOf(pid) === startedAt);
    return { processes: identity.boot === current ? processes : [], isWhole: true };
  }

  return {
    identify(mark: string): ProcessIdentity {
      const { processes } = marked(mark);
      // Without any, the identity would later prove an end that nobody saw.
      if (processes.length === 0) throw new Error("O processo de agente não aparece em /proc");
      return { boot: boot(), processes };
    },

    read(mark: string, identity: ProcessIdentity | null): "gone" | "alive" | "unknown" {
      try {
        const { processes, isWhole } = find(mark, identity);
        if (processes.length > 0) return "alive";
        return isWhole ? "gone" : "unknown";
      } catch {
        // What the machine does not let us read proves nothing, and who asks repeats.
        return "unknown";
      }
    },

    kill(mark: string, identity: ProcessIdentity | null): void {
      // Nothing waits between finding a number and using it: the system has no time to give it to another program.
      for (const { pid } of find(mark, identity).processes) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // It ended with one killed just before.
        }
      }
    },
  };
}
