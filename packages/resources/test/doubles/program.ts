import { existsSync, readFileSync } from "node:fs";
import { type Clock, textOf } from "@factory/shared/clock";
import type { GoesOn, SandboxLink } from "../../src/application/sandbox-link.ts";
import type { ContractItem } from "../../src/api/types.ts";

export type Program = ReturnType<typeof programInMemory>;

/** What runs in an auxiliary instance, and how it goes. */
export type Work = {
  readonly script: string;
  scriptSeconds: number;
  exitCode: number;
  verificationSeconds: number;
  /** What the report says of each item. */
  states: Record<string, ContractItem["state"]>;
};

const context = "/build/context";

/** The program of one instance. It is ready `bootSeconds` after it starts. */
export function programInMemory(
  clock: Clock,
  resource: string,
  bootSeconds: number,
  work: Work,
  isRunning: () => boolean,
) {
  const unreachable = { kind: "unreachable", detail: "the connection fell" } as const;
  let startedAt: number | null = null;
  const unasked = async () => {
    throw new Error("the program does not know this request yet");
  };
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
    /** The provider starts the machine again: it has its disk, and nobody started the program. */
    restartMachine: () => void (startedAt = null),
  };
  const isLost = () => program.isOutOfReach || !isRunning();
  const ends = new Map<string, number>();
  /** The same `id` is the same work. False: who asked gave it up, or lost the contact. */
  async function isDone(id: string, seconds: number, goesOn: GoesOn = async () => true) {
    const end = ends.get(id) ?? clock.elapsed() + seconds * 1000;
    ends.set(id, end);
    for (;;) {
      if (isLost() || !(await goesOn())) return false;
      if (clock.elapsed() >= end) return true;
      await clock.sleep(Math.min(50_000, end - clock.elapsed()));
    }
  }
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
    async run({ id, argv }, goesOn) {
      if (isLost()) return unreachable;
      const isScript = argv.includes(work.script);
      if (isScript && !ends.has(id)) program.scripts += 1;
      program.commands.push(id);
      if (!(await isDone(id, isScript ? work.scriptSeconds : 0, goesOn))) return unreachable;
      const output = { stdout: new Uint8Array(), stderr: new Uint8Array() };
      const isMissing = isScript && !program.folders.has(context);
      const exitCode = isMissing ? 1 : isScript ? work.exitCode : 0;
      return { kind: "finished", exitCode, ...output, omittedStdout: 0, omittedStderr: 0 };
    },
    interrupt: unasked,
    read: unasked,
    write: unasked,
    place: unasked,
    async unpack({ from, path }) {
      if (isLost()) return unreachable;
      if (!program.folders.has(path)) {
        program.folders.set(path, existsSync(from) ? readFileSync(from) : null);
      }
      return { kind: "placed" };
    },
    take: unasked,
    async verify(_limit, goesOn) {
      if (!ends.has("verify")) program.reports += 1;
      if (!(await isDone("verify", work.verificationSeconds, goesOn))) return unreachable;
      const items = Object.entries(work.states).map(([id, state]) => ({
        id,
        state,
        found: null,
        required: "",
        detail: null,
      }));
      return { kind: "report", items };
    },
  };
  return Object.assign(program, { link });
}
