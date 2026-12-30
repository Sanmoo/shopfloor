import {
  definitionContentContractTests,
  definitionContentStandIn,
} from "../../api-test/definition-content.ts";
import { withFile } from "../domain/example.ts";
import { temporaryFolder } from "../folder.ts";
import { definitionFor } from "./definition.ts";

definitionContentContractTests("stand-in", async (t) => {
  const content = definitionContentStandIn();
  return {
    open: async () => content,
    keep: async (definition) => content.keep(definition),
    apply: async (version) => content.apply(version),
    damage: async (version) => content.damage(version),
    repair: async (version) => content.repair(version),
    into: await temporaryFolder(t),
  };
});

definitionContentContractTests("real", async (t) => {
  const { restart, keep, apply, damage, check } = await definitionFor(t);
  return {
    open: async () => (await restart()).definitionContent,
    keep: ({ version, prompts }) =>
      keep(version, withFile("prompts/build.md", { content: prompts["build"]! })),
    apply,
    damage,
    repair: check,
    into: await temporaryFolder(t),
  };
});
