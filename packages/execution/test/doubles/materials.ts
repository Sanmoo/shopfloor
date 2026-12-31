import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { onTestFinished } from "vitest";
import type { AgentMaterials } from "../../src/application/ports.ts";

type Request = Parameters<AgentMaterials["assemble"]>[0];

/** It stays there: the files of tests share the process, and no one of them knows that it is the last. */
const root = join(tmpdir(), "factory-empty-materials");
const made = new Set<string>();
/** Always empty, and the same one for every test: to make them again takes longer than most of what is proved. */
function empty(name: string): string {
  const path = join(root, name);
  if (!made.has(name)) mkdirSync(path, { recursive: true });
  made.add(name);
  return path;
}

/** `assembled`: what was asked for. `handed`: the invocations that got a folder, whose paths say so. `trouble`: what it answers instead. The folders exist, without the files: only a sandbox reads them. `folder`: one only of this test, which may put something there. */
export function materialsInMemory(): AgentMaterials & {
  readonly assembled: Request[];
  readonly handed: string[];
  trouble: "unreadable" | "inconclusive" | null;
  folder(name: string): string;
} {
  const own = new Map<string, string>();
  const folder = (name: string) => own.get(name) ?? empty(name);
  return {
    assembled: [],
    handed: [],
    trouble: null,
    folder(name) {
      const path = mkdtempSync(join(tmpdir(), "materials-"));
      onTestFinished(() => rmSync(path, { recursive: true }));
      own.set(name, path);
      return path;
    },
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
