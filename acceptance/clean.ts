import { join } from "node:path";
import { filesIn } from "./files.ts";
import { closeEverything, openRepository, replaceMain } from "./github.ts";
import { endSandboxes } from "./lizard.ts";
import { detailOf, Failure, messageOf } from "./report.ts";

const target = join(import.meta.dirname, "0.1/target");

async function restoreTarget(token: string): Promise<void> {
  const repository = await openRepository("shopfloor-acceptance", token);
  await closeEverything(repository);
  await replaceMain(repository, await filesIn(target));
}

/** The starting point of every script, whatever the last one left. */
export async function clean(credentials: {
  readonly ACCEPTANCE_PERSON_TOKEN: string;
  readonly LIZARD_API_KEY: string;
}): Promise<void> {
  // One that fails does not leave the other undone.
  const results = await Promise.allSettled([
    endSandboxes(credentials.LIZARD_API_KEY),
    restoreTarget(credentials.ACCEPTANCE_PERSON_TOKEN),
  ]);
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason as unknown] : [],
  );
  if (errors.length > 0)
    throw new Failure(
      `a limpeza não acabou: ${errors.map(messageOf).join("; ")}`,
      errors.map(detailOf).join("\n"),
    );
}
