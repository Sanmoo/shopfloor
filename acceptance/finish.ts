import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { clean } from "./clean.ts";
import { takeCredentials } from "./credentials.ts";
import { encryptedRecords, environment, folder, installation } from "./machine.ts";
import { encrypt, pack } from "./records.ts";
import { conduct, detailOf, Failure, note, say } from "./report.ts";

/** All that goes in the file. The credentials are not here, and by now they are not even in the machine. */
const kept = [
  "acceptance.log",
  "controller.log",
  "installation/config.yaml",
  "installation/records",
];

// It runs after every script, also after one that somebody cancelled. What costs comes first.
await conduct(async () => {
  await rm(join(installation, "credentials"), { recursive: true, force: true });

  let failure: unknown;
  try {
    await clean(takeCredentials("ACCEPTANCE_PERSON_TOKEN", "LIZARD_API_KEY"));
    say("A limpeza do fim acabou.");
  } catch (error) {
    failure = error;
    note(detailOf(error));
  }

  // Also after a success: a wrong key would only show itself in the first failure, and lose its records.
  const { RECORDS_ENCRYPTION_KEY } = takeCredentials("RECORDS_ENCRYPTION_KEY");
  if (Buffer.from(RECORDS_ENCRYPTION_KEY, "base64").length !== 32)
    throw new Failure("RECORDS_ENCRYPTION_KEY não tem 32 bytes em base64: nada foi cifrado");

  if (failure !== undefined || process.env["OUTCOME"] !== "success") {
    const paths = kept.filter((path) => existsSync(join(folder, path)));
    const records = pack(folder, paths, environment);
    await writeFile(encryptedRecords, encrypt(records, RECORDS_ENCRYPTION_KEY));
    say("Os registros estão cifrados.");
  }
  if (failure !== undefined) throw failure;
});
