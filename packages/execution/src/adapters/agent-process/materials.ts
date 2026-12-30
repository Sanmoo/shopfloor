import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { ChangeAroundActivity } from "../../api/change-around-activity.ts";
import type { AgentMaterials } from "../../application/ports.ts";
import { copyOfCode } from "./code-copy.ts";

/** `directory`: `records/execution`. */
export function agentMaterials({
  directory,
  definitionContent,
  changeAroundActivity: { engineering },
}: {
  readonly directory: string;
  readonly definitionContent: DefinitionContent;
  readonly changeAroundActivity: { readonly engineering: ChangeAroundActivity };
}): AgentMaterials {
  return {
    async assemble({ run, unit, folder, inputs, version, skills, code }) {
      const root = join(directory, "outgoing", run, folder);
      await rm(root, { recursive: true, force: true });
      for (const { path, text } of inputs) {
        const file = join(root, "inputs", path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text);
      }
      const withSkills = skills.filter(({ names }) => names.length > 0);
      const ofAgent = (agent: string) => join(root, "skills", agent);
      for (const { agent, names } of withSkills) {
        for (const name of names) {
          const into = join(ofAgent(agent), name);
          await mkdir(into, { recursive: true });
          const answer = await definitionContent.copyFolder({
            version: version as DefinitionVersion,
            folder: `skills/${name}`,
            into,
          });
          if (answer.kind === "unreadable") return answer;
        }
      }
      for (const [index, { repository, commit }] of code.entries()) {
        const into = join(root, "copies", String(index));
        await mkdir(into, { recursive: true });
        const answer = await copyOfCode(engineering, { unit, repository, commit, into });
        if (answer.kind === "inconclusive") return answer;
      }
      return {
        kind: "assembled",
        inputs: join(root, "inputs"),
        skills: withSkills.map(({ agent }) => ({ agent, path: ofAgent(agent) })),
      };
    },
  };
}
