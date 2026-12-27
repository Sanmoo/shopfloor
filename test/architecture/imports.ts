import {
  isCallExpression,
  isExportDeclaration,
  isImportDeclaration,
  isStringLiteral,
  SyntaxKind,
  type Node,
  type SourceFile,
} from "typescript/ast";
import { nodesOf } from "./tree.ts";

/** Everything that a file imports, types included, as it is written there. */
export function importsOf(source: SourceFile): readonly string[] {
  return [...nodesOf(source)].flatMap((node) => {
    const path = pathOf(node);
    return path && isStringLiteral(path) ? path.text : [];
  });
}

function pathOf(node: Node): Node | undefined {
  if (isImportDeclaration(node) || isExportDeclaration(node)) return node.moduleSpecifier;
  const isImport = isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword;
  return isImport ? node.arguments[0] : undefined;
}
