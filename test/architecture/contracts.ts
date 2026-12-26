import {
  isCallSignatureDeclaration,
  isConstructorTypeNode,
  isConstructSignatureDeclaration,
  isExportDeclaration,
  isFunctionTypeNode,
  isImportDeclaration,
  isInterfaceDeclaration,
  isMethodSignatureDeclaration,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
  type Node,
  type SourceFile,
} from "typescript/ast";
import { nodesOf, type Accusation, type Tree } from "./tree.ts";

/** A file of `api/` only has types, and every function there returns a promise. */
export function contractsLimit(tree: Tree): readonly Accusation[] {
  const files = tree.files.filter((file) => /^src\/(?!shared\/)[^/]+\/api\/.*\.ts$/.test(file));
  return files.flatMap((file) => {
    const source = tree.parse(file);
    const code = source.statements.filter((statement) => !isOnlyTypes(statement, source));
    const functions = functionsOf(source).filter((node) => !returnsPromise(node, source));
    return [
      ...code.map((node) => ({
        file,
        rule: "contract/executable-code",
        reason: `api/ só tem tipos: ${firstLine(node, source)}`,
      })),
      ...functions.map((node) => ({
        file,
        rule: "contract/function-without-promise",
        reason: `toda função de api/ devolve Promise: ${firstLine(node, source)}`,
      })),
    ];
  });
}

/** Node erases the whole statement. An import with only `type` names inside still runs the file. */
function isOnlyTypes(statement: Node, source: SourceFile): boolean {
  if (isTypeAliasDeclaration(statement) || isInterfaceDeclaration(statement)) return true;
  if (!isImportDeclaration(statement) && !isExportDeclaration(statement)) return false;
  return /^(import|export)\s+type\b(?!\s+from\b)/.test(statement.getText(source));
}

/** The types of function, wherever they are: also the ones that a function receives. */
export function functionsOf(source: SourceFile) {
  return [...nodesOf(source)].filter(
    (node) =>
      isMethodSignatureDeclaration(node) ||
      isFunctionTypeNode(node) ||
      isCallSignatureDeclaration(node) ||
      isConstructSignatureDeclaration(node) ||
      isConstructorTypeNode(node),
  );
}

function returnsPromise(node: ReturnType<typeof functionsOf>[number], source: SourceFile) {
  const { type } = node;
  return type && isTypeReferenceNode(type) && type.typeName.getText(source) === "Promise";
}

function firstLine(node: Node, source: SourceFile): string {
  return node.getText(source).split("\n")[0] ?? "";
}
