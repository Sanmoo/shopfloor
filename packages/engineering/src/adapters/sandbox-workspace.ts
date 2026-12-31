import { randomUUID } from "node:crypto";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { Log } from "@factory/shared/log";
import type { InSandbox, NotDone, SandboxWorkspace } from "../application/ports.ts";
import { looseRef } from "../domain/delivery.ts";
import type { Listed } from "../domain/fact.ts";
import type { CheckoutState } from "../domain/inspection.ts";
import { unitRef } from "./repositories.ts";
import {
  bundleProgram,
  checkProgram,
  emergencyProgram,
  fillProgram,
  readProgram,
} from "./sandbox-programs.ts";

const root = "/workspace";
const checkout = `${root}/checkout`;
const control = `${root}/control`;
const bundlePath = `${root}/transfer/code.bundle`;
const deliveryPath = `${root}/transfer/delivery.bundle`;
const probePath = `${root}/transfer/probe`;

const programSeconds = 5 * 60;
const putSeconds = 30 * 60;
const takeSeconds = 5 * 60;
const largestDelivery = 1024 ** 3;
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

const stateForm = new RegExp(
  [
    "^head (?<head>[0-9a-f]{40}|-)",
    "branch (?<branch>[0-9a-f]{40}|-)",
    "at (?<at>[^\\n]+)",
    "stash (?<stash>yes|no)",
    "operation (?<operation>yes|no)",
    // A dot would not take every character that a name may have.
    ...["uncommitted", "untracked", "nested"].map(
      (list) => `${list} (?<${list}>\\d+)(?<${list}Names>(\\n- [^\\n]*){0,20})`,
    ),
    "end\\n$",
  ].join("\\n"),
);
function listedIn(total: string, names: string): Listed {
  return { total: Number(total), names: names.split("\n- ").slice(1) };
}
/** undefined: it is not what the program writes. */
function stateIn(output: string, branch: string): CheckoutState | undefined {
  const found = stateForm.exec(output)?.groups as Record<string, string> | undefined;
  if (found === undefined) return undefined;
  const commitOf = (value: string) => (value === "-" ? null : value);
  const [head, tip] = [commitOf(found["head"]!), commitOf(found["branch"]!)];
  return {
    head,
    branch: tip,
    isOnBranch: found["at"] === `refs/heads/${branch}` && head !== null && head === tip,
    hasStash: found["stash"] === "yes",
    isOperationPending: found["operation"] === "yes",
    uncommitted: listedIn(found["uncommitted"]!, found["uncommittedNames"]!),
    untracked: listedIn(found["untracked"]!, found["untrackedNames"]!),
    nested: listedIn(found["nested"]!, found["nestedNames"]!),
  };
}

export function createSandboxWorkspace({
  sandboxOperation,
  log,
}: {
  readonly sandboxOperation: Pick<SandboxOperation, "run" | "putFile" | "takeFile" | "interrupt">;
  readonly log: Log;
}): SandboxWorkspace {
  /** The team reads only that the sandbox refused. The cause stays in the log. */
  function refused(sandbox: string, act: string, why: Record<string, unknown>): NotDone {
    log({ code: "sandbox-refused", sandbox, act, ...why });
    return { kind: "refused" };
  }

  /** `done`: what the answer means, if it is the one of who did it. */
  async function ask<Answer extends { readonly kind: string }, Done>(
    sandbox: string,
    act: string,
    call: () => Promise<Answer>,
    done: (answer: Answer) => Done | undefined,
  ): Promise<Done | NotDone> {
    let answer: Answer;
    try {
      answer = await call();
    } catch (error) {
      // Of the disk or of the database, here. Without a code, what the sandbox answered has another form, or another size.
      if (error instanceof Error && "code" in error) throw error;
      return refused(sandbox, act, { error });
    }
    const known = done(answer);
    if (known !== undefined) return known;
    if (answer.kind === "unreachable") return { kind: "silent" };
    return refused(sandbox, act, { answer: answer.kind, detail: detailOf(answer) });
  }

  const doneIf = (isDone: boolean): InSandbox | undefined =>
    isDone ? { kind: "done" } : undefined;
  const outputOf = (answer: RunAnswer) =>
    answer.kind === "finished" && answer.exitCode === 0
      ? Buffer.from(answer.stdout).toString()
      : undefined;
  /** It worked only if this line, and nothing else, is what it wrote. */
  const isLine = (line: string) => (answer: RunAnswer) => doneIf(outputOf(answer) === `${line}\n`);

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
        ({ kind }) => doneIf(kind === "put"),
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
        ({ kind }) => doneIf(kind === "stopped"),
      ),

    check: ({ sandbox }) =>
      ask(
        sandbox,
        "check",
        () => run(sandbox, randomUUID(), checkProgram, [checkout, probePath]),
        isLine("there"),
      ),

    read: ({ sandbox, branch, accepted }) =>
      ask(
        sandbox,
        "read",
        () => run(sandbox, randomUUID(), readProgram, [checkout, control, branch, accepted]),
        (answer) => {
          const state = stateIn(outputOf(answer) ?? "", branch);
          return state && { kind: "read", state };
        },
      ),

    commitRest: ({ sandbox, base, message }) =>
      ask(
        sandbox,
        "commit",
        () => run(sandbox, randomUUID(), emergencyProgram, [checkout, control, base, message]),
        (answer) => {
          const commit = /^([0-9a-f]{40})\n$/.exec(outputOf(answer) ?? "")?.[1];
          return commit === undefined ? undefined : { kind: "committed", commit };
        },
      ),

    async take({ sandbox, commits, known, into }) {
      const args = [checkout, control, deliveryPath, commits.join(" "), ...known];
      const bundled = await ask(
        sandbox,
        "bundle",
        () => run(sandbox, randomUUID(), bundleProgram, args),
        isLine("bundled"),
      );
      if (bundled.kind !== "done") return bundled;
      const maxBytes = largestDelivery;
      const file = { resource: sandbox, path: deliveryPath, into, maxBytes, seconds: takeSeconds };
      return await ask(
        sandbox,
        "take",
        () => sandboxOperation.takeFile(file),
        ({ kind }) => (kind === "too-large" ? { kind } : doneIf(kind === "taken")),
      );
    },
  };
}
