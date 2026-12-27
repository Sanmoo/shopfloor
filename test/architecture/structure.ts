import { isCode, isContext } from "./parts.ts";
import type { Accusation, Refusal, Tree } from "./tree.ts";

const moduleFolders = ["api", "domain", "application", "adapters"];

/** The code of a part is in the folders of the structure, and it is TypeScript. */
export function structureLimit({ files }: Tree): readonly Accusation[] {
  return files.filter(isCode).flatMap((file) => {
    const [, part, path] = /^packages\/([^/]+)\/(.+)$/.exec(file) ?? [];
    if (!part || !path) return [];
    return [refusedLanguage(file), refusedPlace(part, path), refusedSubfolder(path)].flatMap(
      (refusal) => (refusal ? { file, ...refusal } : []),
    );
  });
}

function refusedLanguage(file: string): Refusal | null {
  const isAllowed =
    file.endsWith(".ts") ||
    file === "packages/assembly/src/factory.mjs" ||
    /^packages\/resources\/src\/adapters\/sandbox-program\/.*\.go$/.test(file);
  if (isAllowed) return null;
  const reason = "em packages/, só há código .ts, factory.mjs na montagem e o programa em Go";
  return { rule: "structure/not-typescript", reason };
}

/** What is outside `src/` does not go in the Release, and nobody measures its coverage. */
function refusedPlace(part: string, path: string): Refusal | null {
  if (/^(api-test|test)\//.test(path)) return null;
  const [folder, inside = "", rest] = path.split("/");
  const isInModule = path === "src/module.ts" || (moduleFolders.includes(inside) && rest);
  if (folder === "src" && (!isContext(part) || isInModule)) return null;
  const reason = isContext(part)
    ? `fora de src/module.ts, de src/{${moduleFolders.join(",")}}/, de api-test/ e de test/`
    : "fora de src/, de api-test/ e de test/";
  return { rule: "structure/outside-structure", reason };
}

function refusedSubfolder(path: string): Refusal | null {
  const [folder] = /^(src\/api|api-test)(?=\/.*\/)/.exec(path) ?? [];
  if (!folder) return null;
  const reason = `${folder}/ não tem subpasta: cada arquivo é um assunto`;
  return { rule: "structure/contract-subfolder", reason };
}
