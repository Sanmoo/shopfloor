import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { AgentMaterials } from "../../src/application/ports.ts";

type Request = Parameters<AgentMaterials["assemble"]>[0];

/** `assembled`: what was asked for. `trouble`: what it answers instead. The folders exist, without the files: only a sandbox reads them. */
export function materialsInMemory(): AgentMaterials & {
  readonly assembled: Request[];
  trouble: "unreadable" | "inconclusive" | null;
  folder(name: string): string;
} {
  const root = mkdtempSync(join(tmpdir(), "materials-"));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const folder = (name: string) => {
    mkdirSync(join(root, name), { recursive: true });
    return join(root, name);
  };
  return {
    assembled: [],
    trouble: null,
    folder,
    async assemble(request) {
      this.assembled.push(request);
      if (this.trouble) return { kind: this.trouble };
      return {
        kind: "assembled",
        inputs: folder("inputs"),
        skills: request.skills.flatMap(({ agent, names }) =>
          names.length > 0 ? [{ agent, path: folder(agent) }] : [],
        ),
      };
    },
  };
}
