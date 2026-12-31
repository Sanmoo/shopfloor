import { mkdir, mkdtempDisposable, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import type { DeclarationFile } from "@factory/resources/api/types";
import type { DefinitionFiles } from "../application/ports.ts";

/** `incoming`: where the copy is while it is read. */
export function createDefinitionFiles({
  incoming,
  definitionContent,
}: {
  incoming: string;
  definitionContent: Pick<DefinitionContent, "copyFolder">;
}): DefinitionFiles {
  return {
    async read({ version, folder }) {
      // Without the Controller, nobody has made it yet.
      await mkdir(incoming, { recursive: true, mode: 0o700 });
      await using copy = await mkdtempDisposable(join(incoming, "declaration-"));
      const into = copy.path;
      const asked = { version: version as DefinitionVersion, folder, into };
      const { kind } = await definitionContent.copyFolder(asked);
      if (kind === "unreadable") return { kind };
      const files: DeclarationFile[] = [];
      // A Definition has only common files, and is small.
      for (const path of await readdir(into, { recursive: true })) {
        const place = join(into, path);
        const found = await stat(place);
        if (!found.isFile()) continue;
        const executable = (found.mode & 0o100) !== 0;
        files.push({ path, content: await readFile(place), executable });
      }
      return { kind: "read", files };
    },
  };
}
