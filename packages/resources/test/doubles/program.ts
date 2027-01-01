import { existsSync, readFileSync } from "node:fs";
import { type Clock, textOf } from "@factory/shared/clock";
import type { GoesOn, Outputs, SandboxLink } from "../../src/application/sandbox-link.ts";
import type { ContractItem } from "../../src/api/types.ts";
import type { sandboxOperationStandIn } from "../../api-test/sandbox-operation.ts";

export type Program = ReturnType<typeof programInMemory>;

/** What runs in an auxiliary instance, and how it goes. */
export type Work = {
  readonly script: string;
  scriptSeconds: number;
  exitCode: number;
  /** What the script printed in each output. */
  output: string;
  errors: string;
  verificationSeconds: number;
  /** What the report says of each item. */
  states: Record<string, ContractItem["state"]>;
  details: Record<string, string>;
  /** What the machine does with the files, the script and the report. `forged`: its answers are out of form. */
  trouble: "no room for the files" | "no room for the script" | "forged" | "interrupted" | null;
};

/** Folders that play the sandboxes, in which real programs run. */
export type Disk = ReturnType<typeof sandboxOperationStandIn>;

const context = "/build/context";

/** The program of one instance. It is ready `bootSeconds` after it starts. `disk`: what it does there. null: it does nothing. */
export function programInMemory(
  clock: Clock,
  resource: string,
  bootSeconds: number,
  work: Work,
  isRunning: () => boolean,
  disk: Disk | null = null,
) {
  const unreachable = { kind: "unreachable", detail: "the connection fell" } as const;
  let startedAt: number | null = null;
  disk?.open(resource);
  /** From the disk, if the request gets there. An answer that is lost is `unreachable`, in the form of this side. */
  async function onDisk<Answer extends { readonly kind: string }>(
    act: (on: Disk) => Promise<Answer>,
  ) {
    if (disk === null) throw new Error("the program has no disk to do this");
    if (isMute()) return unreachable;
    const answer = await act(disk);
    if (answer.kind === "refused") throw new Error(`${resource} was not opened in the disk`);
    return isMute() || answer.kind === "unreachable"
      ? unreachable
      : (answer as Exclude<Answer, { kind: "refused" | "unreachable" }>);
  }
  const program = {
    isOutOfReach: false,
    /** When each `hello` arrived. */
    hellos: [] as string[],
    /** The identities of the commands that arrived. */
    commands: [] as string[],
    /** Each folder that was put, and the tar with what is in it. Null: the test does not pass through the disk. */
    folders: new Map<string, Buffer | null>(),
    /** How many times the script ran, and the report was made. */
    scripts: 0,
    reports: 0,
    /** The provider starts the machine again: it has its disk, and nobody started the program. What was under way is lost. */
    restartMachine() {
      startedAt = null;
      for (const id of ends.keys()) lost.add(id);
    },
    /** The sandbox ended, with everything that runs there. */
    eraseDisk: () => disk?.end(resource),
  };
  const isLost = () => program.isOutOfReach || !isRunning();
  const isMute = () => isLost() || startedAt === null;
  const ends = new Map<string, number>();
  const lost = new Set<string>();
  /** The same `id` is the same work. False: who asked gave it up, or lost the contact. */
  async function isDone(id: string, seconds: number, goesOn: GoesOn = async () => true) {
    const end = ends.get(id) ?? clock.elapsed() + seconds * 1000;
    ends.set(id, end);
    for (;;) {
      if (isMute() || !(await goesOn())) return false;
      if (clock.elapsed() >= end) return true;
      await clock.sleep(Math.min(50_000, end - clock.elapsed()));
    }
  }
  const outputs = (output: string, errors: string): Outputs => ({
    stdout: Buffer.from(output),
    stderr: Buffer.from(errors),
    omittedStdout: 0,
    omittedStderr: 0,
  });
  const runScript: SandboxLink["run"] = async ({ id, seconds, maxOutputBytes }, goesOn) => {
    if (work.trouble === "no room for the script") {
      return { kind: "not-started", detail: "no space left" };
    }
    if (work.trouble === "forged") throw new Error("the sandbox answered out of form");
    if (!ends.has(id)) program.scripts += 1;
    const isOver = await isDone(id, Math.min(work.scriptSeconds, seconds), goesOn);
    if (!isOver) return unreachable;
    const output = outputs(work.output, work.errors.slice(-maxOutputBytes));
    if (work.trouble === "interrupted") return { kind: work.trouble, ...output };
    if (work.scriptSeconds > seconds) return { kind: "timed-out", ...output };
    const exitCode = program.folders.has(context) ? work.exitCode : 1;
    return { kind: "finished", exitCode, ...output };
  };
  const link: SandboxLink = {
    async start() {
      if (isLost()) return unreachable;
      startedAt ??= clock.elapsed();
      return { kind: "started" };
    },
    async hello() {
      if (isLost() || startedAt === null) return unreachable;
      program.hellos.push(textOf(clock.now()));
      if (clock.elapsed() - startedAt < bootSeconds * 1000) return { kind: "running" };
      return { kind: "ready", version: "0.1.0", resource };
    },
    async run(command, goesOn) {
      if (isMute()) return unreachable;
      const { id, argv } = command;
      if (lost.has(id)) return { kind: "lost" };
      program.commands.push(id);
      if (disk !== null) return await onDisk((on) => on.run({ resource, ...command }));
      if (argv.includes(work.script)) return await runScript(command, goesOn);
      const isOver = await isDone(id, 0, goesOn);
      return isOver ? { kind: "finished", exitCode: 0, ...outputs("", "") } : unreachable;
    },
    interrupt: (id) => onDisk((on) => on.interrupt({ resource, id })),
    read: (file) => onDisk((on) => on.readFile({ resource, ...file })),
    write: (file) => onDisk((on) => on.writeFile({ resource, ...file })),
    async place({ path: to, ...file }) {
      const answer = await onDisk((on) => on.putFile({ resource, to, ...file }));
      return answer.kind === "put" ? { kind: "placed" } : answer;
    },
    async unpack({ from, path }) {
      if (isLost()) return unreachable;
      if (work.trouble === "no room for the files")
        return { kind: "denied", detail: "no space left" };
      if (!program.folders.has(path)) {
        program.folders.set(path, existsSync(from) ? readFileSync(from) : null);
      }
      return { kind: "placed" };
    },
    take: (file) => onDisk((on) => on.takeFile({ resource, ...file })),
    async verify({ seconds }, goesOn) {
      if (isMute() || seconds <= 0) return unreachable;
      if (work.trouble === "forged") throw new Error("the sandbox answered out of form");
      if (!ends.has("verify")) program.reports += 1;
      const end = ends.get("verify") ?? clock.elapsed() + work.verificationSeconds * 1000;
      ends.set("verify", end);
      const isLate = end > clock.elapsed() + seconds * 1000;
      const waits = isLate
        ? { id: `the time to wait until ${clock.elapsed() + seconds * 1000}`, seconds }
        : { id: "verify", seconds: 0 };
      if (!(await isDone(waits.id, waits.seconds, goesOn)) || isLate) return unreachable;
      const items = Object.entries(work.states).map(([id, state]) => ({
        id,
        state,
        found: null,
        required: "",
        detail: work.details[id] ?? null,
      }));
      return { kind: "report", items };
    },
  };
  return Object.assign(program, { link });
}
