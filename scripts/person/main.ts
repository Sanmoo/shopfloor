import { anthropic } from "./0.1/anthropic.ts";
import { githubApp } from "./0.1/github-app.ts";
import { githubProofs } from "./0.1/github-proofs.ts";
import { lastGithubProofs } from "./0.1/last-github-proofs.ts";
import { lizard } from "./0.1/lizard.ts";
import { lizardAdapter } from "./0.1/lizard-adapter.ts";
import { lizardProofs } from "./0.1/lizard-proofs.ts";
import { personToken } from "./0.1/person-token.ts";
import { recordsKey } from "./0.1/records-key.ts";
import { repositories } from "./0.1/repositories.ts";
import { subscription } from "./0.1/subscription.ts";
import { twoAgents } from "./0.1/two-agents.ts";
import { type Part, runParts } from "./run-parts.ts";
import { GaveUp } from "./terminal.ts";

/** In the order in which they run: the repositories come before what depends on them. */
const stages = new Map<string, readonly Part[]>([
  [
    "0.1",
    [
      repositories,
      githubApp,
      personToken,
      lizard,
      anthropic,
      recordsKey,
      githubProofs,
      lizardProofs,
      lizardAdapter,
      subscription,
      lastGithubProofs,
      twoAgents,
    ],
  ],
]);

const parts = stages.get(process.argv[2] ?? "");
if (parts === undefined) {
  console.error(`Uso: npm run person -- <etapa>. Etapas: ${[...stages.keys()].join(", ")}.`);
  process.exitCode = 1;
} else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("Este roteiro conversa com uma pessoa: rode-o num terminal.");
  process.exitCode = 1;
} else {
  try {
    process.exitCode = (await runParts(parts)) ? 0 : 1;
  } catch (error) {
    if (!(error instanceof GaveUp)) throw error;
    // As the shell says that Ctrl+C ended a program.
    process.exitCode = 130;
  }
}
