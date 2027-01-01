import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { WorkUnits } from "../api/work-units.ts";
import { ended, isRepeated, newChange } from "../domain/change.ts";
import type { ChangeRepository } from "./ports.ts";

export function createWorkUnits({
  definitionContent,
  changes,
  keepEnd,
}: {
  readonly definitionContent: DefinitionContent;
  readonly changes: ChangeRepository;
  /** Of the comment of its pull request. */
  readonly keepEnd: (unit: string) => void;
}): WorkUnits {
  return {
    async register({ unit, definition, target, ticketSlug, footer }) {
      const asked = { definition, target, ticketSlug, footer };
      const content = await definitionContent.read({ version: definition as DefinitionVersion });
      // No `await` from here on: of two requests at the same time, the second one finds the first.
      const known = changes.find(unit);
      if (known) {
        return isRepeated(known, asked)
          ? { kind: "registered", branch: known.branch }
          : { kind: "conflict" };
      }
      if (content.kind === "unreadable") return { kind: "definition-unreadable" };
      const created = newChange(unit, asked, content.definition.targets[target]);
      if (created.kind === "invalid") return created;
      const { change } = created;
      if (changes.isNameTaken(change)) return { kind: "name-taken" };
      changes.create(unit, change);
      return { kind: "registered", branch: change.branch };
    },
    async end({ unit, endedAt }) {
      // A fall between the two leaves a unit that goes on, and who ends it repeats it.
      keepEnd(unit);
      changes.update(unit, (current) => ended(current, endedAt));
      return { kind: "recorded" };
    },
  };
}
