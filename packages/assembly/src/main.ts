import { userInfo } from "node:os";
import { openInstallation } from "@factory/administration/module";
import { runCli } from "@factory/cli/module";
import { systemClock } from "@factory/shared/clock";
import { openForCli } from "./for-cli.ts";

/** What `factory.mjs` calls, on a Node that serves. */
export async function main(installed: { root: string; release: string }): Promise<void> {
  // A line that cannot be written, on a full disk or without a reader, is lost. The Factory goes on.
  for (const output of [process.stdout, process.stderr]) output.on("error", () => undefined);
  const clock = systemClock;
  const installation = openInstallation({ ...installed, clock });
  const write = (text: string) => process.stderr.write(`${text}\n`);
  const deps = { ...installed, clock, installation, write };

  const ended = await runCli({
    ...installed,
    args: process.argv.slice(2),
    author: userInfo().username,
    folder: () => process.cwd(),
    preparation: installation.preparation,
    open: (request) => openForCli(deps, request),
    out: (text) => process.stdout.write(`${text}\n`),
    err: write,
    // 0 is of a terminal that does not know its own.
    widths: { out: process.stdout.columns || null, err: process.stderr.columns || null },
  });
  if (ended.kind === "done") {
    // Without `process.exit`, which would cut what a slow reader did not receive yet.
    process.exitCode = ended.code;
    return;
  }

  const { runController } = await import("./controller.ts");
  const code = await runController({
    ...deps,
    onStop: (listener) => {
      process.on("SIGTERM", listener);
      process.on("SIGINT", listener);
    },
    onCrash: (listener) => process.on("uncaughtException", listener),
  });
  // An operation that did not end in time would hold the process.
  process.exit(code);
}
