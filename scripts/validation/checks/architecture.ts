import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRepositoryCode, type Check } from "../check.ts";
import type { Programs } from "../programs.ts";

// Of the repository of this file, and not of the one under validation, which may be an example.
const program = join(import.meta.dirname, "../../../test/architecture/main.ts");

export type Site = {
  readonly root: string;
  /** By paths from `root`. */
  readonly files: readonly string[];
};

/** The same fields that `test/architecture/` writes. */
export type Accusation = {
  readonly file: string;
  readonly rule: string;
  readonly reason: string;
};

export const architecture: Check = {
  name: "arquitetura",
  full: true,
  jobs({ selection, root, files, programs }) {
    if (!selection.checks.architecture) return [];
    return [
      {
        name: "arquitetura",
        async run() {
          const site = { root, files: files.filter(isRepositoryCode) };
          const accusations = await accuse(programs, [site]);
          return {
            failures: accusations.flat().map(({ file, rule, reason }) => ({
              where: file,
              reason: `${reason} (arquitetura: ${rule})`,
            })),
          };
        },
      },
    ];
  },
};

/** What the architecture test says about each site, in one process: most of its time is the start. */
export async function accuse(
  programs: Programs,
  sites: readonly Site[],
): Promise<readonly (readonly Accusation[])[]> {
  const folder = await mkdtemp(join(programs.folder, "architecture-"));
  const list = join(folder, "sites.json");
  await writeFile(list, JSON.stringify(sites));
  const { exitCode, stdout, stderr } = await programs.run(process.execPath, [program, list], {
    cwd: folder,
  });
  if (exitCode !== 0) throw new Error(`o teste de arquitetura saiu com ${exitCode}: ${stderr}`);
  return JSON.parse(stdout);
}
