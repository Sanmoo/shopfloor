import { openInstallation } from "@factory/administration/module";
import { systemClock } from "@factory/shared/clock";
import { runController } from "./controller.ts";

/** What `factory.mjs` calls, on a Node that serves. */
export async function main(installed: { root: string; release: string }): Promise<void> {
  if (process.argv.slice(2).join(" ") !== "run") {
    process.stderr.write("Uso: `factory run`.\n");
    process.exitCode = 2;
    return;
  }
  // A line that cannot be written, on a full disk or without a reader, is lost. The Controller goes on.
  process.stderr.on("error", () => undefined);
  const code = await runController({
    ...installed,
    clock: systemClock,
    installation: openInstallation({ ...installed, clock: systemClock }),
    write: (line) => process.stderr.write(`${line}\n`),
    onStop: (listener) => {
      process.on("SIGTERM", listener);
      process.on("SIGINT", listener);
    },
    onCrash: (listener) => process.on("uncaughtException", listener),
  });
  // An operation that did not end in time would hold the process.
  process.exit(code);
}
