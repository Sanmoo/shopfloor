import { execFileSync } from "node:child_process";
import type { Release } from "./publication.ts";

/** Asks through `gh`, which has the token: it never comes here. What `gh` says of an error goes to the log. */
export function ask<Answer>(options: readonly string[], input?: object): Answer {
  const body = input === undefined ? [] : ["--input", "-"];
  const answer = execFileSync("gh", ["api", ...options, ...body], {
    input: input === undefined ? "" : JSON.stringify(input),
    encoding: "utf8",
    maxBuffer: Infinity,
    stdio: ["pipe", "pipe", "inherit"],
  });
  return (answer === "" ? undefined : JSON.parse(answer)) as Answer;
}

/** The drafts only come to who can write in the repository. */
export const releasesOf = (repository: string): Release[] =>
  ask<Release[][]>(["--paginate", "--slurp", `repos/${repository}/releases?per_page=100`]).flat();
