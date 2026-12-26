import { cpSync, mkdtempSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { testFiles, type Check, type Context } from "../check.ts";
import { filesAllowedTo } from "../select.ts";
import { runGroup } from "./tests.ts";
import { checkTypes } from "./types.ts";

/** Each part alone with what its permission list allows: a hidden dependency fails, since the file is not there. */
export const isolation: Check = {
  name: "execução isolada",
  full: true,
  jobs(context) {
    if (context.mode !== "full") return [];
    return context.selection.tests.flatMap(({ part }) => {
      const folder = `src/${part}`;
      let isolated: Context | undefined;
      // Whichever job comes first makes the copy.
      const isolatedContext = () => (isolated ??= { ...context, root: isolate(context, part) });
      const name = `execução isolada: tipos: ${folder}`;
      return [
        { name, run: () => checkTypes(isolatedContext(), name, folder) },
        ...testFiles(context, folder).map((file) => ({
          name: `execução isolada: ${file}`,
          run() {
            const own = isolatedContext();
            return runGroup(own, { name: file, root: own.root, files: [file] });
          },
        })),
      ];
    });
  },
};

/** The root of the copy. */
function isolate({ root, files, programs }: Context, part: string): string {
  const copy = mkdtempSync(join(programs.folder, `${part}-`));
  for (const file of ["package.json", "tsconfig.base.json", ...filesAllowedTo(part, files, root)]) {
    // A link stays as it is: resolved, it would lead back to the repository.
    cpSync(join(root, file), join(copy, file), { verbatimSymlinks: true });
  }
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
  return copy;
}
