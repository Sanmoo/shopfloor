import {
  isCallExpression,
  isElementAccessExpression,
  isImportDeclaration,
  isImportSpecifier,
  isModuleDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isStringLiteralLikeNode,
  isTemplateHead,
  isTemplateMiddle,
  isTemplateTail,
  SyntaxKind,
  type Node,
  type SourceFile,
} from "typescript/ast";
import { nodesOf, type Accusation, type Refusal, type Tree } from "./tree.ts";

/** The rules that protect the boundaries. Nobody turns them off, whatever the reason. */
const boundaryRules = [
  "no-restricted-imports",
  "no-restricted-globals",
  "no-restricted-properties",
  "no-restricted-types",
  "no-undef",
  "no-cycle",
  "no-dynamic-require",
  "no-require-imports",
  "consistent-type-imports",
  "no-import-type-side-effects",
  "triple-slash-reference",
  "no-floating-promises",
  "switch-exhaustiveness-check",
  "no-eval",
  "no-new-func",
];

/** Nothing in the code turns off a check, except for the two comments that give a reason. */
export function bypassesLimit(tree: Tree): readonly Accusation[] {
  const files = tree.files.filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  return files.flatMap((file) => {
    const source = tree.parse(file);
    const nodes = [...nodesOf(source)];
    const inTests = /(^|\/)(test|api-test)\/|^scripts\/validation\/|\.test\.ts$/.test(file);
    return [
      ...commentsOf(source, nodes).flatMap((comment) => refusedComment(comment) ?? []),
      ...nodes.flatMap((node) => refusedDeclaration(node, source) ?? []),
      ...(file.startsWith("packages/") ? nodes.flatMap((node) => refusedImport(node) ?? []) : []),
      ...(inTests ? nodes.flatMap((node) => refusedOnly(node, source) ?? []) : []),
    ].map((refusal) => ({ file, ...refusal }));
  });
}

function refusedAs(rule: string, reason: string): Refusal {
  return { rule: `bypass/${rule}`, reason };
}

function refusedDeclaration(node: Node, source: SourceFile): Refusal | null {
  if (!isModuleDeclaration(node)) return null;
  const [text] = /^(export\s+)?declare\s+(module|global)\b/.exec(node.getText(source)) ?? [];
  if (!text) return null;
  return refusedAs("ambient-declaration", `${text} muda os tipos de outros arquivos`);
}

/** The rules of the linter about paths only read a text in quotes, and not one between backticks. */
function refusedImport(node: Node): Refusal | null {
  if (!isCallExpression(node) || node.expression.kind !== SyntaxKind.ImportKeyword) return null;
  const [path] = node.arguments;
  if (path && isStringLiteral(path)) return null;
  return refusedAs("import-without-quotes", "o caminho de import() é um texto entre aspas");
}

/** The ways to make `node:test` run only some of the tests. */
function refusedOnly(node: Node, source: SourceFile): Refusal | null {
  const name = usedName(node);
  if (!name || nameOf(name, source) !== "only") return null;
  return refusedAs("only", `only deixa os outros testes sem rodar: ${node.getText(source)}`);
}

/** The name in `.name`, `["name"]`, `{ name: … }`, `{ name }` or in an import of `node:test`. */
function usedName(node: Node): Node | null {
  if (isElementAccessExpression(node)) return node.argumentExpression;
  if (isImportSpecifier(node)) {
    return isFromNodeTest(node) ? (node.propertyName ?? node.name) : null;
  }
  const hasName =
    isPropertyAccessExpression(node) ||
    isPropertyAssignment(node) ||
    isShorthandPropertyAssignment(node);
  return hasName ? node.name : null;
}

function nameOf(node: Node, source: SourceFile): string {
  return isStringLiteralLikeNode(node) ? node.text : node.getText(source);
}

function isFromNodeTest(node: Node): boolean {
  let declaration = node;
  while (!isImportDeclaration(declaration)) declaration = declaration.parent;
  const { moduleSpecifier } = declaration;
  return isStringLiteralLikeNode(moduleSpecifier) && moduleSpecifier.text === "node:test";
}

/** The text of each comment. What looks like one inside a text or a regular expression is not. */
function commentsOf(source: SourceFile, nodes: readonly Node[]): readonly string[] {
  let text = source.text;
  for (const node of nodes) {
    if (!isLiteral(node)) continue;
    const start = node.getStart(source);
    text = `${text.slice(0, start)}${" ".repeat(node.end - start)}${text.slice(node.end)}`;
  }
  return text.match(/\/\/.*|\/\*[\s\S]*?\*\//g) ?? [];
}

function isLiteral(node: Node): boolean {
  return (
    isStringLiteralLikeNode(node) ||
    isRegularExpressionLiteral(node) ||
    isTemplateHead(node) ||
    isTemplateMiddle(node) ||
    isTemplateTail(node)
  );
}

function refusedComment(comment: string): Refusal | null {
  const directive = /^[\s/*]*@ts-(ignore|expect-error|nocheck)\b/m.exec(comment);
  if (directive) return refusedAs("typescript-comment", `@ts-${directive[1]} cala o compilador`);
  if (comment.includes("jscpd:ignore")) {
    return refusedAs("duplication-ignore", "jscpd:ignore esconde a duplicação");
  }
  if (comment.includes("node:coverage")) {
    return refusedAs("node-coverage", "a exceção de cobertura é «// uncovered -- <motivo>»");
  }
  if (/^[\s/*]*uncovered\b/.test(comment) && !/^\/\/ uncovered -- \S/.test(comment)) {
    return refusedAs("uncovered-without-reason", "falta o motivo: «// uncovered -- <motivo>»");
  }
  const [, linter, text = ""] = /^[\s/*]*(oxlint|eslint)-((?:dis|en)able.*)/.exec(comment) ?? [];
  if (linter === "eslint") return refusedAs("eslint-comment", "a forma é oxlint-disable");
  return linter ? refusedLinterComment(comment, text) : null;
}

/** The only form is `// oxlint-disable-next-line <rule> -- <reason>`, or the same with `-line`. */
function refusedLinterComment(comment: string, directive: string): Refusal | null {
  const [, line] = /^disable-(?:next-)?line\b(.*)$/.exec(directive) ?? [];
  if (line === undefined || !comment.startsWith("//")) {
    const reason = "só se desliga uma regra numa linha, com «// oxlint-disable-next-line»";
    return refusedAs("linter-comment-beyond-a-line", reason);
  }
  const [names = "", reason = ""] = line.split(/\s--(?=\s|$)/);
  const rules = names.split(/[\s,]+/).filter((name) => name !== "");
  if (rules.length === 0) {
    return refusedAs("linter-comment-without-rule", "falta nomear a regra que se desliga");
  }
  if (reason.trim() === "") {
    return refusedAs("linter-comment-without-reason", "falta o motivo, depois de « -- »");
  }
  const boundary = rules.find(isBoundaryRule);
  if (!boundary) return null;
  const refused = `${boundary} é regra de fronteira: não se desliga`;
  return refusedAs("linter-comment-on-boundary-rule", refused);
}

/** With or without the plugin, as in `import/no-cycle` or `import(no-cycle)`. */
function isBoundaryRule(name: string): boolean {
  return boundaryRules.some((rule) => new RegExp(`(^|[/(])${rule}\\)?$`).test(name));
}
