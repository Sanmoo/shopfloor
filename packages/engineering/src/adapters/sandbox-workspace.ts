import { randomUUID } from "node:crypto";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { Log } from "@factory/shared/log";
import type { InSandbox, SandboxWorkspace } from "../application/ports.ts";
import { looseRef } from "../domain/delivery.ts";
import { unitRef } from "./repositories.ts";
import { checkProgram, fillProgram } from "./sandbox-programs.ts";

const root = "/workspace";
const checkout = `${root}/checkout`;
const bundlePath = `${root}/transfer/code.bundle`;
const probePath = `${root}/transfer/probe`;

const programSeconds = 5 * 60;
const putSeconds = 30 * 60;
const largestOutput = 128 * 1024;
const longestDetail = 500;

type RunAnswer = Awaited<ReturnType<SandboxOperation["run"]>>;

/** What it said about it. It is of the sandbox: it only goes to the log, short. */
function detailOf(answer: object): string | undefined {
  if ("detail" in answer) return String(answer.detail);
  if ("reason" in answer) return (answer.reason as { text: string }).text;
  if (!("stderr" in answer)) return undefined;
  const text = Buffer.from(answer.stderr as Uint8Array).toString();
  return text.trim().slice(-longestDetail);
}

export function createSandboxWorkspace({
  sandboxOperation,
  log,
}: {
  readonly sandboxOperation: Pick<SandboxOperation, "run" | "putFile" | "interrupt">;
  readonly log: Log;
}): SandboxWorkspace {
  /** The team reads only that the sandbox refused. The cause stays in the log. */
  function refused(sandbox: string, act: string, why: Record<string, unknown>): InSandbox {
    log({ code: "sandbox-refused", sandbox, act, ...why });
    return { kind: "refused" };
  }

  async function ask<Answer extends { readonly kind: string }>(
    sandbox: string,
    act: string,
    call: () => Promise<Answer>,
    isDone: (answer: Answer) => boolean,
  ): Promise<InSandbox> {
    let answer: Answer;
    try {
      answer = await call();
    } catch (error) {
      // Of the disk or of the database, here. Without a code, what the sandbox answered has another form, or another size.
      if (error instanceof Error && "code" in error) throw error;
      return refused(sandbox, act, { error });
    }
    if (isDone(answer)) return { kind: "done" };
    if (answer.kind === "unreachable") return { kind: "silent" };
    return refused(sandbox, act, { answer: answer.kind, detail: detailOf(answer) });
  }

  /** It worked only if this line, and nothing else, is what it wrote. */
  const isLine = (line: string) => (answer: RunAnswer) =>
    answer.kind === "finished" &&
    answer.exitCode === 0 &&
    Buffer.from(answer.stdout).toString() === `${line}\n`;

  const run = (sandbox: string, id: string, program: string, args: readonly string[]) =>
    sandboxOperation.run({
      resource: sandbox,
      id,
      invocation: null,
      argv: ["sh", "-c", program, "factory", ...args],
      cwd: root,
      seconds: programSeconds,
      maxOutputBytes: largestOutput,
    });

  return {
    checkout,

    async fill({ sandbox, command, bundle, unit, branch, base, commit, startCommit, loose }) {
      const file = { resource: sandbox, from: bundle, to: bundlePath, seconds: putSeconds };
      const put = await ask(
        sandbox,
        "put",
        () => sandboxOperation.putFile(file),
        ({ kind }) => kind === "put",
      );
      if (put.kind !== "done") return put;
      const from = (each: string) => unitRef({ unit, commit: each });
      const refs = [
        `${from(commit)}:refs/heads/${branch}`,
        `${from(startCommit)}:refs/remotes/origin/${base}`,
        ...loose.map((each) => `${from(each)}:${looseRef(each)}`),
      ];
      const args = [checkout, bundlePath, branch, ...refs];
      return await ask(
        sandbox,
        "fill",
        () => run(sandbox, command, fillProgram, args),
        isLine(commit),
      );
    },

    end: ({ sandbox, command }) =>
      ask(
        sandbox,
        "end",
        () => sandboxOperation.interrupt({ resource: sandbox, id: command }),
        ({ kind }) => kind === "stopped",
      ),

    check: ({ sandbox }) =>
      ask(
        sandbox,
        "check",
        () => run(sandbox, randomUUID(), checkProgram, [checkout, probePath]),
        isLine("there"),
      ),
  };
}
