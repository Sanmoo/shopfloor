import {
  definitionBindingContractTests,
  definitionBindingStandIn,
} from "../../api-test/definition-binding.ts";
import type { Applied } from "../../src/api/definition-binding.ts";
import { changed, example } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

const versionAt = (commit: string): Applied => ({
  version: `acme/factory-definition@${commit}`,
  commit,
});
const versions = [versionAt("1".repeat(40)), versionAt("2".repeat(40))] as const;

definitionBindingContractTests("stand-in", async () => {
  const binding = definitionBindingStandIn();
  let applied: Applied["version"] | null = null;
  return {
    open: async () => binding,
    versions,
    apply: async (version) => {
      await binding.apply(version);
      applied = version.version;
    },
    current: async () => applied,
    damage: () => binding.apply(null),
  };
});

definitionBindingContractTests("real", async (t) => {
  const { module, restart, keep, apply, damage } = await definitionFor(t);
  await keep(versions[0].version, example);
  await keep(versions[1].version, changed("prompts/build.md", "Implemente", "Faça"));
  return {
    open: async () => (await restart()).definitionBinding,
    versions,
    apply: ({ version }) => apply(version),
    async current() {
      const answer = await module().definitionContent.applied();
      return answer.kind === "applied" ? answer.version : null;
    },
    damage: () => damage(versions[0].version, "prompts/build.md"),
  };
});
