import { patience, run } from "./program.ts";

export const owner = "Sanmoo";

/**
 * Runs `gh` as the person and returns what it printed. A secret goes in `stdin`: the arguments of a process are
 * visible to the whole machine.
 */
export async function gh(args: readonly string[], stdin = ""): Promise<string> {
  const { code, stdout, stderr } = await run("gh", args, { stdin, timeout: patience }).catch(() => {
    throw new Error("não consegui rodar o programa `gh`: instale-o e rode `gh auth login`");
  });
  if (code !== 0) throw new Error(`\`gh ${args.join(" ")}\` falhou: ${stderr.trim()}`);
  return stdout;
}
