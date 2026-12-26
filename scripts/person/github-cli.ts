import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

export const owner = "Sanmoo";

/**
 * Runs `gh` as the person and returns what it printed. A secret goes in `stdin`: the arguments of a process are
 * visible to the whole machine.
 */
export async function gh(args: readonly string[], stdin = ""): Promise<string> {
  const child = spawn("gh", args);
  const exit = new Promise<number | null>((resolve, reject) => {
    child.on("error", () => {
      reject(new Error("não consegui rodar o programa `gh`: instale-o e rode `gh auth login`"));
    });
    child.on("close", resolve);
  });
  child.stdin.on("error", () => {
    // `gh` may leave without reading its input; the exit code tells what happened.
  });
  child.stdin.end(stdin);
  const [code, printed, complaint] = await Promise.all([
    exit,
    text(child.stdout),
    text(child.stderr),
  ]);
  if (code !== 0) throw new Error(`\`gh ${args.join(" ")}\` falhou: ${complaint.trim()}`);
  return printed;
}
