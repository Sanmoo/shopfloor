import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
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
  const outgoing = (run: string, folder: string) => join(directory, "outgoing", run, folder);
  return {
    async assemble({ run, unit, folder, inputs, version, skills, code }) {
      const root = outgoing(run, folder);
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
      const copies: string[] = [];
      for (const [index, { repository, commit }] of code.entries()) {
        const into = join(root, "copies", String(index));
        copies.push(into);
        await mkdir(into, { recursive: true });
        const answer = await copyOfCode(engineering, { unit, repository, commit, into });
        if (answer.kind === "inconclusive") return answer;
      }
      return {
        kind: "assembled",
        inputs: join(root, "inputs"),
        skills: withSkills.map(({ agent }) => ({ agent, path: ofAgent(agent) })),
        copies,
      };
    },
    async hand({ run, folder, invocation }) {
      const from = outgoing(run, folder);
      const to = join(directory, "agents", invocation);
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
      await rename(from, to);
      return (path) => join(to, relative(from, path));
    },
  };
}
