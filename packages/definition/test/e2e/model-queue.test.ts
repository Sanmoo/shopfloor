import { modelQueueContractTests, modelQueueStandIn } from "../../api-test/model-queue.ts";
import type { DefinitionVersion, Profile } from "../../src/api/types.ts";
import { changed, example, type ExampleFiles, withFile } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

modelQueueContractTests("stand-in", async () => {
  const queue = modelQueueStandIn();
  const apply = async (profile: Profile) => void (queue.queues = { builder: [profile] });
  return {
    open: async () => queue,
    apply,
    applyWithOtherText: apply,
    damage: async () => void (queue.queues = null),
  };
});

/** The example, with this profile in the place of its only one. */
function withProfile({ name, ...fields }: Profile): ExampleFiles {
  const written = Object.entries(fields).map(([key, value]) => `${key}: ${value}`);
  const factory = String(example["factory.yaml"]!.content);
  const content = factory.replace(/sonnet: \{.*\}/, `${name}: { ${written.join(", ")} }`);
  const files = withFile("factory.yaml", { content });
  return ["agents/builder.yaml", "agents/spec-reviewer.yaml"].reduce(
    (all, path) => changed(path, "models: [sonnet]", `models: [${name}]`, all),
    files,
  );
}

modelQueueContractTests("real", async (t) => {
  const { restart, keep, apply, damage } = await definitionFor(t);
  let commits = 0;
  let applied: DefinitionVersion;
  async function applyFiles(files: ExampleFiles) {
    commits += 1;
    applied = `acme/factory-definition@${String(commits).padStart(40, "0")}`;
    await keep(applied, files);
    await apply(applied);
  }
  return {
    open: async () => (await restart()).modelQueue,
    apply: (profile) => applyFiles(withProfile(profile)),
    applyWithOtherText: (profile) => {
      const commented = changed(
        "factory.yaml",
        "version: 1",
        "version: 1 # v1",
        withProfile(profile),
      );
      return applyFiles(
        changed("skills/tdd/SKILL.md", "Escreva o teste", "Escreva um teste", commented),
      );
    },
    damage: () => damage(applied, "prompts/build.md"),
  };
});
