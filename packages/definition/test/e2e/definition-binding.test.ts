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
  const { module, restart, keep, apply, damage, neighbors } = await definitionFor(t);
  const { configurationHold } = neighbors;
  const hold = { ...configurationHold };
  /** Once the last version that was asked for only has to wait for who holds the applied one. */
  let arrived = Promise.resolve();
  await keep(versions[0].version, example);
  await keep(versions[1].version, changed("prompts/build.md", "Implemente", "Faça"));
  return {
    async open() {
      const { definitionBinding } = await restart();
      return {
        async whileApplied(work) {
          await arrived;
          return await definitionBinding.whileApplied(work);
        },
      };
    },
    versions,
    async apply({ version }) {
      const { promise, resolve } = Promise.withResolvers<void>();
      arrived = promise;
      configurationHold.whileUnchanged = async (work) => {
        resolve();
        return await hold.whileUnchanged(work);
      };
      return await apply(version);
    },
    async current() {
      await arrived;
      const answer = await module().definitionContent.applied();
      return answer.kind === "applied" ? answer.version : null;
    },
    damage: () => damage(versions[0].version, "prompts/build.md"),
  };
});
