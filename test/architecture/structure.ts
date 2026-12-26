import { isCode, isContext } from "./parts.ts";
import type { Accusation, Refusal, Tree } from "./tree.ts";

const moduleFolders = ["api", "api-test", "domain", "application", "adapters", "test"];

/** The code of a context is in the folders of a module, and the code of `src/` is TypeScript. */
export function structureLimit({ files }: Tree): readonly Accusation[] {
  return files.filter(isCode).flatMap((file) => {
    const [, part, path] = /^src\/([^/]+)\/(.+)$/.exec(file) ?? [];
    if (!part || !path) return [];
    return [refusedLanguage(file), refusedPlace(part, path), refusedSubfolder(part, path)].flatMap(
      (refusal) => (refusal ? { file, ...refusal } : []),
    );
  });
}

function refusedLanguage(file: string): Refusal | null {
  const isAllowed =
    file.endsWith(".ts") ||
    file === "src/assembly/factory.mjs" ||
    /^src\/resources\/adapters\/sandbox-program\/.*\.go$/.test(file);
  if (isAllowed) return null;
  const reason = "em src/, só há código .ts, factory.mjs na montagem e o programa em Go";
  return { rule: "structure/not-typescript", reason };
}

function refusedPlace(part: string, path: string): Refusal | null {
  if (!isContext(part) || path === "module.ts") return null;
  if (moduleFolders.some((folder) => path.startsWith(`${folder}/`))) return null;
  const reason = `fora de module.ts e de ${moduleFolders.join("/, ")}/`;
  return { rule: "structure/outside-structure", reason };
}

function refusedSubfolder(part: string, path: string): Refusal | null {
  const [folder] = /^api(-test)?(?=\/.*\/)/.exec(path) ?? [];
  if (!folder || part === "shared") return null;
  const reason = `${folder}/ não tem subpasta: cada arquivo é um assunto`;
  return { rule: "structure/contract-subfolder", reason };
}
