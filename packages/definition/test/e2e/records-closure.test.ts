import { recordsClosureContractTests } from "@factory/administration/api-test/records-closure";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { example } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

const version: DefinitionVersion = `acme/factory-definition@${"1".repeat(40)}`;
const reason = "Definition has no external effect to wait for";

recordsClosureContractTests(
  "real",
  async (t) => {
    const { restart, keep, apply } = await definitionFor(t);
    return {
      open: async () => (await restart()).recordsClosure,
      begin: () => keep(version, example),
      end: async () => {
        await apply(version);
      },
      leaveUnpublished: null,
      cannotRead: async () => {},
    };
  },
  { check: { pending: reason, inconclusive: reason } },
);
