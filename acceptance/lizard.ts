import { setTimeout as sleep } from "node:timers/promises";
import { Lizard, LizardError, Sandbox } from "@lizard-build/sdk";
import { Failure } from "./report.ts";
import { waitFor } from "./wait.ts";

/** Always given to the SDK: otherwise a variable of the environment could take the key to another address. */
const apiUrl = "https://lizard.build";
const projectName = "shopfloor-acceptance";

/** The SDK has no deadline of its own. */
async function answerOf<Body>(answer: Promise<Body>): Promise<Body> {
  try {
    const late = sleep(30_000).then(() => Promise.reject(new Error("late")));
    return await Promise.race([answer, late]);
  } catch (error) {
    if (error instanceof LizardError && error.status !== undefined)
      throw new Failure(`a Lizard respondeu ${error.status}`, error.message);
    // The cause can carry the headers of the request, and the key with them.
    throw new Failure("a Lizard não respondeu");
  }
}

/** The identity of the only project that the key reaches. */
export async function projectOf(apiKey: string): Promise<string> {
  const [project, ...others] = await answerOf(new Lizard({ apiKey, apiUrl }).projects.list());
  if (project?.name !== projectName || others.length > 0)
    throw new Failure(
      `a chave da Lizard tem de alcançar só o projeto ${projectName}: nenhuma Sandbox foi tocada`,
    );
  return project.id;
}

/** One with a status that we do not know may be running, and costing. */
const isOver = (status: string | undefined): boolean =>
  ["stopped", "failed", "error", "deleted"].includes(status ?? "");

/** Ends every Sandbox of the project. The images stay: they do not run, and the next run uses them. */
export async function endSandboxes(apiKey: string): Promise<void> {
  const projectId = await projectOf(apiKey);
  await waitFor("toda Sandbox do aceite acabar", 120, async () => {
    const listed = await answerOf(Sandbox.list({ apiKey, apiUrl, projectId }));
    const alive = listed.filter(({ status }) => !isOver(status));
    if (alive.length === 0) return { found: undefined };
    // One that fails does not keep the others alive. The next look asks again.
    await Promise.allSettled(
      alive.map(({ sandboxId }) => new Sandbox({ apiKey, apiUrl, sandboxId }).kill()),
    );
    return { seen: alive.map(({ sandboxId, status }) => `${sandboxId}: ${status}`).join("\n") };
  });
}
