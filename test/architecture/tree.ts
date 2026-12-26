import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { API } from "typescript/sync";
import type { Node, SourceFile } from "typescript/ast";

/** The files of a repository, by paths from its root. */
export type Tree = {
  readonly files: readonly string[];
  read(file: string): string;
  parse(file: string): SourceFile;
};

/** What a limit refuses. */
export type Accusation = {
  readonly file: string;
  /** `<limit>/<rule>`, in kebab case. A planted violation names it. */
  readonly rule: string;
  /** In Portuguese, because it goes to the report. */
  readonly reason: string;
};

/** An accusation before anyone knows the file. */
export type Refusal = Omit<Accusation, "file">;

export function createTree(
  api: API,
  files: readonly string[],
  read: (file: string) => string,
): Tree {
  const parsed = new Map<string, SourceFile>();
  return {
    files,
    read,
    parse(file) {
      const source =
        parsed.get(file) ?? api.createSourceFile(join("/", file), read(file)).sourceFile;
      parsed.set(file, source);
      return source;
    },
  };
}

export function readTree(api: API, root: string, files: readonly string[]): Tree {
  return createTree(api, files, (file) => readFileSync(join(root, file), "utf8"));
}

/** The node and everything below it, in the order of the text. */
export function* nodesOf(node: Node): Generator<Node> {
  yield node;
  const children: Node[] = [];
  node.forEachChild((child) => {
    children.push(child);
  });
  for (const child of children) yield* nodesOf(child);
}
