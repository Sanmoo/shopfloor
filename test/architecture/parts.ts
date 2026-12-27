import type { Accusation, Tree } from "./tree.ts";

type Part = {
  /** A part only depends on the ones with a smaller position. */
  readonly position: number;
  /** The module of a context, with the folders of a module. */
  readonly context?: true;
};

/** Every package that `packages/` may have. A new one, or another position, is a decision of architecture. */
const parts: Readonly<Record<string, Part>> = {
  shared: { position: 0 },
  administration: { position: 1, context: true },
  definition: { position: 2, context: true },
  resources: { position: 3, context: true },
  execution: { position: 4, context: true },
  engineering: { position: 5, context: true },
  steering: { position: 6, context: true },
  retrospective: { position: 7, context: true },
  experimentation: { position: 8, context: true },
  queries: { position: 9 },
  cli: { position: 10 },
  dashboard: { position: 10 },
  assembly: { position: 11 },
};

export function positionOf(part: string): number | undefined {
  return partOf(part)?.position;
}

export function isContext(part: string): boolean {
  return partOf(part)?.context === true;
}

function partOf(name: string): Part | undefined {
  return Object.hasOwn(parts, name) ? parts[name] : undefined;
}

/** The folders of `packages/`, also the ones that the table does not have. */
export function folders({ files }: Tree): readonly string[] {
  return [...new Set(files.flatMap((file) => /^packages\/([^/]+)\//.exec(file)?.[1] ?? []))];
}

/** Every folder of `packages/` is in the table and is a package, and no code is loose. */
export function partsLimit(tree: Tree): readonly Accusation[] {
  const accusations = folders(tree).flatMap((part): readonly Accusation[] => {
    const file = `packages/${part}`;
    if (positionOf(part) === undefined) {
      const reason = "a pasta não está na tabela de partes";
      return [{ file, rule: "parts/unknown-folder", reason }];
    }
    return ["package.json", "tsconfig.json"]
      .filter((name) => !tree.files.includes(`${file}/${name}`))
      .map((name) => ({ file, rule: "parts/missing-file", reason: `a parte não tem ${name}` }));
  });
  const loose = tree.files.filter((file) => /^packages\/[^/]+$/.test(file) && isCode(file));
  return [
    ...accusations,
    ...loose.map((file) => ({
      file,
      rule: "parts/loose-file",
      reason: "não há código solto na raiz de packages/",
    })),
  ];
}

export function isCode(file: string): boolean {
  return /\.([cm]?[jt]sx?|go|c|rs|py|rb|pl|sh|bash|sql|wasm|node)$/.test(file);
}
