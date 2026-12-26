import type { Terminal } from "./terminal.ts";

/** One thing of a stage that only a person can do. It stores its own result. */
export interface Part {
  readonly name: string;
  /** The secrets it writes to the `release` environment. */
  readonly writes: readonly string[];
  /** What it needs and does not exist yet, in words for the person. Empty when it can run. */
  missing(): Promise<readonly string[]>;
  isDone(): Promise<boolean>;
  /** Throws, with a message for the person, when nothing usable came out. */
  run(): Promise<void>;
}

type Outcome = "done" | "waiting";

/** Runs every part, whatever happens to the others, until the person gives up. False when at least one failed. */
export async function runParts(parts: readonly Part[], terminal: Terminal): Promise<boolean> {
  const failed: string[] = [];
  const waiting: string[] = [];
  for (const part of parts) {
    terminal.givenUp.throwIfAborted();
    const secrets = part.writes.length === 0 ? "" : ` (grava ${part.writes.join(", ")})`;
    terminal.say(`\n== ${part.name}${secrets} ==`);
    try {
      if ((await runPart(part, terminal)) === "waiting") waiting.push(part.name);
    } catch (error) {
      terminal.givenUp.throwIfAborted();
      failed.push(part.name);
      terminal.say(`Falhou: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (waiting.length > 0) terminal.say(`Ainda não dá: ${waiting.join(", ")}.`);
  if (failed.length > 0) terminal.say(`Falhou: ${failed.join(", ")}.`);
  return failed.length === 0;
}

async function runPart(part: Part, terminal: Terminal): Promise<Outcome> {
  if ((await part.isDone()) && !(await terminal.confirm("Já foi feita. Refazer?"))) return "done";
  const missing = await part.missing();
  if (missing.length > 0) {
    terminal.say(`Ainda não dá. Falta: ${missing.join(", ")}.`);
    return "waiting";
  }
  await part.run();
  terminal.say("Feito.");
  return "done";
}
