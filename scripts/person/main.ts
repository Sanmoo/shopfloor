import { anthropic } from "./0.1/anthropic.ts";
import { githubApp } from "./0.1/github-app.ts";
import { lizard } from "./0.1/lizard.ts";
import { personToken } from "./0.1/person-token.ts";
import { recordsKey } from "./0.1/records-key.ts";
import { repositories } from "./0.1/repositories.ts";
import { type Part, runParts } from "./run-parts.ts";
import { openTerminal, type Terminal } from "./terminal.ts";

/** In the order in which they run: the repositories come before what depends on them. */
const stages = new Map<string, (terminal: Terminal) => readonly Part[]>([
  [
    "0.1",
    (terminal) => [
      repositories(terminal),
      githubApp(terminal, fetch),
      personToken(terminal, fetch),
      lizard(terminal, fetch),
      anthropic(terminal),
      recordsKey(),
    ],
  ],
]);

const partsOf = stages.get(process.argv[2] ?? "");
if (partsOf === undefined) {
  console.error(`Uso: npm run person -- <etapa>. Etapas: ${[...stages.keys()].join(", ")}.`);
  process.exitCode = 1;
} else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("Este roteiro conversa com uma pessoa: rode-o num terminal.");
  process.exitCode = 1;
} else {
  using terminal = openTerminal(process.stdin, process.stdout);
  try {
    process.exitCode = (await runParts(partsOf(terminal), terminal)) ? 0 : 1;
  } catch (error) {
    if (!terminal.givenUp.aborted) throw error;
    // As the shell says that Ctrl+C ended a program.
    process.exitCode = 130;
  }
}
