import { mkdirSync } from "node:fs";
import { join } from "node:path";

const temporary = process.env["RUNNER_TEMP"];
if (!temporary) {
  console.error("O aceite só roda no job `acceptance`: ele gasta contas de verdade.");
  process.exit(1);
}

/** Everything that a script writes. The step that cleans up finds it here. */
export const folder = join(temporary, "acceptance");
export const installation = join(folder, "installation");
export const diary = join(folder, "acceptance.log");
export const controllerLog = join(folder, "controller.log");
/** The only file that leaves the machine. */
export const encryptedRecords = join(temporary, "acceptance-records.enc");

export const repository = join(import.meta.dirname, "..");

const home = join(folder, "home");
mkdirSync(home, { recursive: true, mode: 0o700 });

/** All that a program started here receives from this one. */
export const environment = { PATH: process.env["PATH"], HOME: home };
