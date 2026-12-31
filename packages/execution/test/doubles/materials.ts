import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { onTestFinished } from "vitest";
import type { AgentMaterials } from "../../src/application/ports.ts";

type Request = Parameters<AgentMaterials["assemble"]>[0];

/** `assembled`: what was asked for. `handed`: the invocations that got a folder, whose paths say so. `trouble`: what it answers instead. The folders exist, without the files: only a sandbox reads them. */
export function materialsInMemory(): AgentMaterials & {
  readonly assembled: Request[];
  readonly handed: string[];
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
    handed: [],
    trouble: null,
    folder,
    async assemble(request) {
      this.assembled.push(request);
      if (this.trouble) return { kind: this.trouble };
      return {
        kind: "assembled",
        copies: request.code.map((_, index) => folder(`copies-${index}`)),
        inputs: folder("inputs"),
        skills: request.skills.flatMap(({ agent, names }) =>
          names.length > 0 ? [{ agent, path: folder(agent) }] : [],
        ),
      };
    },
    async hand({ invocation }) {
      this.handed.push(invocation);
      return (path) => `${invocation}:${relative(root, path)}`;
    },
  };
}
