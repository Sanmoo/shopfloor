import { randomUUID } from "node:crypto";
import { lines, type Line, type Typed } from "./commands.ts";
import {
  defect,
  nothingSent,
  notAnswered,
  notOpened,
  readingFailed,
  unknownResult,
  type Unknown,
} from "./failures.ts";
import { readLine, written } from "./line.ts";
import { reply, replyToCommand, replyToDeclared, replyToPrepare } from "./replies.ts";
import { render } from "./terminal.ts";
import type { CliDeps, ExitCode, Reply } from "./types.ts";

export type { CliDeps, Contracts, ExitCode, Need, Opened } from "./types.ts";
export { recordsRefused } from "./failures.ts";
export { configurationNotRead, rootTooLong } from "./replies.ts";
export { NoAnswer } from "./types.ts";

/** `out`: what a context answered, and what the line only asked to read. `err`: everything else that is of the CLI. */
function say(deps: CliDeps, where: "out" | "err", { code, blocks }: Reply): ExitCode {
  deps[where](render(blocks, deps.widths[where]));
  return code;
}

/** `run`: the line asks for the Controller, and the assembly starts it. */
export async function runCli(
  deps: CliDeps,
): Promise<{ readonly kind: "done"; readonly code: ExitCode } | { readonly kind: "run" }> {
  const done = (code: ExitCode) => ({ kind: "done", code }) as const;
  const read = readLine(deps.args);
  switch (read.kind) {
    case "version":
      return done(say(deps, "out", reply(0, deps.release)));
    case "help":
      return done(say(deps, "out", { code: 0, blocks: read.blocks }));
    case "invalid":
      return done(say(deps, "err", { code: 2, blocks: read.blocks }));
    case "line": {
      const { line, typed } = read;
      if (line.kind === "run") return { kind: "run" };
      const broken = (error: unknown) => say(deps, "err", defect(error));
      return done(await answered(line, typed, deps).catch(broken));
    }
  }
}

const secondsOf = (line: Line) => ("function" in line && line.seconds) || 30;

async function answered(
  line: Exclude<Line, { kind: "run" }>,
  typed: Typed,
  deps: CliDeps,
): Promise<ExitCode> {
  const { root, release, author, preparation } = deps;
  const seconds = secondsOf(line);
  const failed = (error: unknown, whenUnknown: Unknown) => {
    const asked = { typed: written(line, typed), root, release, seconds };
    return say(deps, "err", notAnswered(error, { ...asked, whenUnknown }));
  };

  /** `ask` calls a context. */
  async function told(ask: () => Promise<Reply>, whenUnknown: Unknown): Promise<ExitCode> {
    let answer: Reply;
    try {
      answer = await ask();
    } catch (error) {
      return failed(error, whenUnknown);
    }
    return say(deps, "out", answer);
  }

  if (line.kind === "setup") {
    const ask = async () => replyToPrepare(await preparation.prepare(), root);
    return await told(ask, unknownResult());
  }

  const opened = await deps.open({ needs: line.needs, seconds });
  if (opened.kind === "declared") return say(deps, "out", replyToDeclared(opened));
  // In a new Installation, it is what `factory status` has to say.
  if (opened.kind === "no-records" && line.noun === "status") {
    return say(deps, "out", { ...notOpened(opened, root, line.noun), code: 0 });
  }
  if (opened.kind !== "open") return say(deps, "err", notOpened(opened, root, line.noun));
  const { contracts } = opened;
  try {
    if (line.kind === "reading") {
      return await told(() => line.ask(contracts, typed, deps.folder), readingFailed);
    }
    if (line.kind === "without-identity") {
      return await told(() => line.ask(contracts, typed), unknownResult());
    }

    let { id } = typed;
    if (id === null) {
      try {
        const { epoch } = await contracts.epoch.current();
        id = `${epoch}-${randomUUID()}`;
      } catch (error) {
        return failed(error, nothingSent);
      }
      // Before it is sent: if the answer is lost, it is already here.
      deps.err(`Identidade do comando: ${id}`);
    }
    const command = { id, author };
    const ask = async () =>
      replyToCommand(await line.ask(contracts, command, typed), {
        id: command.id,
        isTyped: typed.id !== null,
      });
    return await told(ask, unknownResult(`factory ${written(line, { ...typed, id })}`));
  } finally {
    // What was answered holds, and so does its code.
    await opened.close().catch((error: unknown) => say(deps, "err", defect(error)));
  }
}

/** '<subject>.<function>' of everything the CLI calls after `open`. The server of the socket exposes only these. */
export const usedFunctions: readonly string[] = [
  ...new Set([
    "epoch.current",
    "unit-reference.work",
    ...lines.flatMap((line) => ("function" in line ? [line.function] : [])),
  ]),
];
