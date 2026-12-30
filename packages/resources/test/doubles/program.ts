import { type Clock, textOf } from "@factory/shared/clock";
import type { SandboxLink } from "../../src/application/sandbox-link.ts";

export type Program = ReturnType<typeof programInMemory>;

/** The program of one instance. It is ready `bootSeconds` after it starts. */
export function programInMemory(clock: Clock, resource: string, bootSeconds: number) {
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
    /** The provider starts the machine again: it has its disk, and nobody started the program. */
    restartMachine: () => void (startedAt = null),
  };
  const link: SandboxLink = {
    async start() {
      if (program.isOutOfReach) return unreachable;
      startedAt ??= clock.elapsed();
      return { kind: "started" };
    },
    async hello() {
      if (program.isOutOfReach || startedAt === null) return unreachable;
      program.hellos.push(textOf(clock.now()));
      if (clock.elapsed() - startedAt < bootSeconds * 1000) return { kind: "running" };
      return { kind: "ready", version: "0.1.0", resource };
    },
    async run({ id }) {
      if (program.isOutOfReach) return unreachable;
      program.commands.push(id);
      const output = { stdout: new Uint8Array(), stderr: new Uint8Array() };
      return { kind: "finished", exitCode: 0, ...output, omittedStdout: 0, omittedStderr: 0 };
    },
    interrupt: unasked,
    read: unasked,
    write: unasked,
    place: unasked,
    unpack: unasked,
    take: unasked,
    verify: unasked,
  };
  return Object.assign(program, { link });
}
