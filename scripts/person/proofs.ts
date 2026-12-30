import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gh, owner } from "./github-cli.ts";
import { messageOf } from "./run-parts.ts";
import type { Samples } from "./samples.ts";
import { confirm, GaveUp } from "./terminal.ts";

export interface Proof {
  readonly name: string;
  /** What to do when it does not pass. */
  readonly otherwise: string;
  /** The result, in words for the person. Throws when it does not pass. */
  run(): Promise<string>;
}

export const passed = "passou";

/** What was seen contradicts the spec. Any other error proves nothing. */
export class Refuted extends Error {}

/** The issue that receives the result. It is public. */
export interface Destination {
  readonly issue: number;
  /** The first line of the result, by which the next execution knows that it was published. */
  readonly title: string;
  /** Names the folder of the samples. */
  readonly mark: string;
}

const addressOf = ({ issue }: Destination) => [String(issue), "--repo", `${owner}/shopfloor`];

export async function isPublished(destination: Destination): Promise<boolean> {
  const comments = await gh(["issue", "view", ...addressOf(destination), "--json", "comments"]);
  return comments.includes(destination.title);
}

/** Ctrl+C, the terminal that closes, and a polite `kill`. */
const interruptions = ["SIGINT", "SIGHUP", "SIGTERM"] as const;

/**
 * An interruption aborts the signal, and `work` still has the time to undo what it did. Another one ends the
 * program. Gives up at the end if there was one.
 */
export async function interruptible<Result>(
  notice: string,
  work: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const interruption = new AbortController();
  const stopListening = (): void => {
    for (const name of interruptions) process.off(name, interrupt);
  };
  const interrupt = (): void => {
    // `npm run` repeats the Ctrl+C that the terminal already sent to everybody.
    if (interruption.signal.aborted) return;
    process.stdout.on("error", () => {
      // The terminal closed, and what is left to undo does not need it.
    });
    console.log(`\nInterrompido: ${notice}`);
    interruption.abort();
    setTimeout(stopListening, 1000).unref();
  };
  for (const name of interruptions) process.on(name, interrupt);
  try {
    const result = await work(interruption.signal);
    interruption.signal.throwIfAborted();
    return result;
  } catch (error) {
    // After it, what fails is only the work that it cut.
    if (interruption.signal.aborted) throw new GaveUp();
    throw error;
  } finally {
    stopListening();
  }
}

/** The rows of the result. One that fails does not prevent the others. */
export async function runProofs(
  proofs: readonly Proof[],
  { clean }: Samples,
  signal: AbortSignal,
): Promise<readonly string[]> {
  const rows: string[] = [];
  for (const proof of proofs) {
    if (signal.aborted) throw new GaveUp();
    console.log(`- ${proof.name}`);
    let result: string;
    try {
      result = await proof.run();
    } catch (error) {
      if (error instanceof GaveUp || signal.aborted) throw new GaveUp();
      result = `${error instanceof Refuted ? "reprovou" : "falhou"}: ${messageOf(error)}`;
    }
    result = clean(result);
    console.log(`  ${result}`);
    rows.push(rowOf(proof.name, result, proof.otherwise));
  }
  return rows;
}

export const rowOf = (...cells: readonly string[]): string => `| ${cells.map(cell).join(" | ")} |`;

const cell = (text: string): string => text.replaceAll(/\s+/g, " ").replaceAll("|", "\\|");

/** Shows the result and the samples to the person, who decides if they go to the issue. */
export async function publish(
  destination: Destination,
  rows: readonly string[],
  wanted: readonly string[],
  { commentsWith, isKept }: Samples,
): Promise<void> {
  const comments = commentsWith(
    [
      destination.title,
      "",
      "| Prova | Resultado | Se contraria a spec |",
      "| --- | --- | --- |",
      ...rows,
      "",
      ...(wanted.length === 0 ? [] : ["| Amostra pedida | |", "| --- | --- |"]),
      ...wanted.map(
        (name) => `| \`${name}\` | ${isKept(name) ? "gravada" : "não consegui provocar"} |`,
      ),
      "",
    ].join("\n"),
  );
  const folder = mkdtempSync(join(tmpdir(), `${destination.mark}-amostras-`));
  for (const [index, comment] of comments.entries())
    writeFileSync(join(folder, `${index + 1}.md`), comment);
  console.log(`
O que vai ser publicado está em ${folder}. Cada arquivo vira um comentário na issue ${destination.issue}, que é
pública: olhe se há algo que não pode aparecer.`);
  if (!(await confirm(`Publicar ${comments.length} comentários?`)))
    throw new Error(`nada foi publicado, e os arquivos continuam em ${folder}`);
  for (const [index, comment] of comments.entries())
    try {
      await gh(["issue", "comment", ...addressOf(destination), "--body-file", "-"], comment);
    } catch (error) {
      throw new Error(
        `publiquei ${index} de ${comments.length} comentários, e os outros continuam em ${folder}: ${messageOf(error)}`,
      );
    }
  rmSync(folder, { recursive: true });
}
