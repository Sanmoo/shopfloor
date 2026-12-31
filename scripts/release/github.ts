import { execFileSync } from "node:child_process";
import type { Release } from "./publication.ts";

/** Asks through `gh`, which has the token: it never comes here. What `gh` says of an error goes to the log. */
export function ask<Answer>(options: readonly string[], input?: object): Answer {
  const body = input === undefined ? [] : ["--input", "-"];
  try {
    const answer = execFileSync("gh", ["api", ...options, ...body], {
      input: input === undefined ? "" : JSON.stringify(input),
      encoding: "utf8",
      maxBuffer: Infinity,
      stdio: ["pipe", "pipe", "inherit"],
    });
    return (answer === "" ? undefined : JSON.parse(answer)) as Answer;
  } catch (error) {
    // Without an answer, the Release may be out: a new request could publish the next one.
    console.error(
      `${(error as Error).message}\nEste pedido ao GitHub falhou. Repita o job: ele não publica duas vezes. Se falhar de novo, veja se a Release saiu antes de pedir outra.`,
    );
    process.exit(1);
  }
}

/** The drafts only come to who can write in the repository. */
export const releasesOf = (repository: string): Release[] =>
  ask<Release[][]>(["--paginate", "--slurp", `repos/${repository}/releases?per_page=100`]).flat();
