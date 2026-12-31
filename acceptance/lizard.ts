import { setTimeout as sleep } from "node:timers/promises";
import { Lizard, LizardError, Sandbox } from "@lizard-build/sdk";
import { detailOf, Failure } from "./report.ts";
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

/** Asks again after a failure: a single one would leave running what costs, and no Sandbox of a Work has an end. */
const readFrom = <Body>(ask: () => Promise<Body>): Promise<Body> =>
  waitFor("a Lizard responder", 60, () =>
    answerOf(ask()).then(
      (found) => ({ found }),
      (error: unknown) => ({ seen: detailOf(error) }),
    ),
  );

/** The identity of the only project that the key reaches. */
export async function projectOf(apiKey: string): Promise<string> {
  const lizard = new Lizard({ apiKey, apiUrl });
  const [project, ...others] = await readFrom(() => lizard.projects.list());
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
    const listed = await readFrom(() => Sandbox.list({ apiKey, apiUrl, projectId }));
    const alive = listed.filter(({ status }) => !isOver(status));
    if (alive.length === 0) return { found: undefined };
    // One that fails does not keep the others alive. The next look asks again.
    const ends = await Promise.allSettled(
      alive.map(({ sandboxId }) => answerOf(new Sandbox({ apiKey, apiUrl, sandboxId }).kill())),
    );
    const refused = ends.flatMap((end) =>
      end.status === "rejected" ? [detailOf(end.reason)] : [],
    );
    const left = alive.map(({ sandboxId, status }) => `${sandboxId}: ${status}`);
    return { seen: [...left, ...refused].join("\n") };
  });
}
