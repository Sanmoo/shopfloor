import type { DefinitionBinding } from "../api/definition-binding.ts";
import type { DefinitionContent } from "../api/definition-content.ts";
import type { ModelQueue } from "../api/model-queue.ts";
import { type Application, applicationAfter } from "../domain/installation.ts";
import { queueId } from "../domain/model-queue.ts";
import { declared } from "../domain/names.ts";
import type { KeptVersions } from "./kept-versions.ts";
import type { InstallationRepository } from "./ports.ts";

export function createAppliedVersion(deps: {
  readonly installation: InstallationRepository;
  readonly load: KeptVersions["load"];
  readonly sha256: (content: string) => string;
  /** The mutex of the applied version. */
  readonly whileUnchanged: <T>(work: () => Promise<T>) => Promise<T>;
  readonly now: () => string;
}) {
  const { installation, load, whileUnchanged } = deps;

  /** undefined: nothing is applied, or its copy is damaged. */
  async function usable() {
    const { applied } = installation.find();
    return applied ? await load(applied.version) : undefined;
  }

  const applied: DefinitionContent["applied"] = async () => {
    const loaded = await usable();
    if (loaded === undefined) return { kind: "nothing-applied" };
    return { kind: "applied", version: loaded.kept.version };
  };

  const modelQueue: ModelQueue = {
    async current({ agent }) {
      const loaded = await usable();
      if (loaded === undefined) return { kind: "nothing-applied" };
      const profiles = declared(loaded.offer.queues, agent);
      if (profiles === undefined) return { kind: "agent-missing" };
      return { kind: "offered", id: queueId(profiles, deps.sha256), profiles };
    },
  };

  const definitionBinding: DefinitionBinding = {
    async whileApplied(work) {
      // The files are read before the mutex, which nobody holds during something slow.
      if ((await usable()) === undefined) return { kind: "nothing-applied" };
      // Another version may be the applied one by now: it was read before being applied.
      return await whileUnchanged(async () => ({
        kind: "done",
        result: await work(installation.find().applied!),
      }));
    },
  };

  return {
    applied,
    modelQueue,
    definitionBinding,
    /** Makes a kept version the applied one, after who is writing a binding. */
    promote: (act: Pick<Application, "version" | "configurationRevision" | "author">) =>
      whileUnchanged(async () =>
        installation.update((current) => applicationAfter(current, { ...act, at: deps.now() })),
      ),
  };
}
