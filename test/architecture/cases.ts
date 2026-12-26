import {
  isCallExpression,
  isExportDeclaration,
  isFunctionDeclaration,
  isImportDeclaration,
  isStringLiteral,
  isVariableStatement,
  type Expression,
  type SourceFile,
} from "typescript/ast";
import { functionsOf } from "./contracts.ts";
import { folders } from "./parts.ts";
import { listersOf, listOf } from "./permission-lists.ts";
import { nodesOf, type Accusation, type Tree } from "./tree.ts";

type Direction = "provided" | "inverted";

/** Every contract with a function has its cases and its stand-in, and who must run them does. */
export function casesLimit(tree: Tree): readonly Accusation[] {
  const contracts = tree.files.filter((file) =>
    /^src\/(?!shared\/)[^/]+\/api\/[^/]+\.ts$/.test(file),
  );
  const cases = tree.files.filter((file) =>
    /^src\/(?!shared\/)[^/]+\/api-test\/[^/]+\.ts$/.test(file),
  );
  return [
    ...contracts.flatMap((file) => refusedContract(tree, file)),
    ...repeatedSubjects(contracts),
    ...cases.flatMap((file) => refusedCases(tree, file)),
    ...cases.flatMap((file) => otherContracts(tree, file)),
    ...folders(tree).flatMap((part) => casesListedAlone(tree, part)),
  ];
}

function hasFunction(tree: Tree, contract: string): boolean {
  return tree.files.includes(contract) && functionsOf(tree.parse(contract)).length > 0;
}

function refusedContract(tree: Tree, file: string): readonly Accusation[] {
  if (!hasFunction(tree, file)) return [];
  if (file.endsWith("/types.ts")) {
    const reason = "types.ts não é um assunto: uma função ali ficaria sem casos";
    return [{ file, rule: "cases/function-in-types", reason }];
  }
  const cases = file.replace("/api/", "/api-test/");
  if (tree.files.includes(cases)) return [];
  const reason = `o assunto tem função, e falta ${cases}`;
  return [{ file, rule: "cases/function-without-cases", reason }];
}

function repeatedSubjects(contracts: readonly string[]): readonly Accusation[] {
  const owners = new Map<string, string>();
  return contracts.flatMap((file) => {
    const subject = file.split("/").at(-1) ?? "";
    const owner = owners.get(subject);
    if (subject === "types.ts") return [];
    owners.set(subject, owner ?? file);
    if (!owner) return [];
    return [{ file, rule: "cases/repeated-subject", reason: `${owner} já tem este nome` }];
  });
}

function refusedCases(tree: Tree, file: string): readonly Accusation[] {
  const contract = file.replace("/api-test/", "/api/");
  if (!hasFunction(tree, contract)) {
    const reason = `${contract} não existe ou não tem função`;
    return [{ file, rule: "cases/cases-without-function", reason }];
  }
  const name = camelCase(contract.replace(/^.*\/|\.ts$/g, ""));
  const accuse = (rule: string, reason: string) => ({ file, rule: `cases/${rule}`, reason });
  const names = exportsOf(tree.parse(file));
  const cases = names.findIndex((exported) => exported.name === `${name}Cases`);
  const standIn = names.findIndex((exported) => exported.name === `${name}StandIn`);
  const accusations: Accusation[] = [];
  if (standIn === -1 || standIn < cases) {
    const reason = `falta exportar ${name}StandIn, depois dos casos`;
    accusations.push(accuse("missing-stand-in", reason));
  }
  if (cases === -1) {
    return [...accusations, accuse("missing-cases", `falta exportar ${name}Cases`)];
  }
  const direction = directionOf(names[cases]?.value);
  if (!direction) {
    const reason = `${name}Cases é contractCases(…), com 'provided' ou 'inverted' por extenso`;
    return [...accusations, accuse("direction-not-spelled-out", reason)];
  }
  return [...accusations, ...refusedCalls(tree, contract, `${name}Cases`, direction)];
}

/** Who declares runs the stand-in. The real one is of who declares or, inverted, of who lists the file. */
function refusedCalls(
  tree: Tree,
  contract: string,
  cases: string,
  direction: Direction,
): readonly Accusation[] {
  const path = contract.replace(/^src\//, "");
  const [owner = ""] = path.split("/");
  const real = direction === "provided" ? [owner] : listersOf(tree, path);
  return [
    ...(runsCases(tree, owner, cases, "stand-in")
      ? []
      : [missingCall(owner, cases, "stand-in", "not-run-with-stand-in")]),
    ...real
      .filter((part) => !runsCases(tree, part, cases, "real"))
      .map((part) => missingCall(part, cases, "real", "not-run-with-real")),
  ];
}

/** The linter compares no names: for it, every file of `api/` is the same. */
function otherContracts(tree: Tree, file: string): readonly Accusation[] {
  const own = ["types.ts", file.split("/").at(-1)];
  return tree.parse(file).statements.flatMap((statement) => {
    if (!isImportDeclaration(statement) && !isExportDeclaration(statement)) return [];
    const { moduleSpecifier } = statement;
    const path = moduleSpecifier && isStringLiteral(moduleSpecifier) ? moduleSpecifier.text : "";
    if (!path.startsWith("../api/") || own.includes(path.slice("../api/".length))) return [];
    const reason = `importa ${path}: os casos usam só o próprio assunto e types.ts`;
    return [{ file, rule: "cases/other-contract", reason }];
  });
}

function missingCall(part: string, cases: string, implementation: string, rule: string) {
  const reason = `nenhum teste da parte chama ${cases}('${implementation}', …)`;
  return { file: `src/${part}/test`, rule: `cases/${rule}`, reason };
}

/** The tests of `test/full/` do not count: they do not run on every change. */
function runsCases(tree: Tree, part: string, cases: string, implementation: string): boolean {
  const tests = tree.files.filter(
    (file) =>
      file.startsWith(`src/${part}/test/`) &&
      file.endsWith(".test.ts") &&
      !file.startsWith(`src/${part}/test/full/`),
  );
  return tests.some((file) => {
    const source = tree.parse(file);
    return [...nodesOf(source)].some((node) => {
      if (!isCallExpression(node) || node.expression.getText(source) !== cases) return false;
      const [first] = node.arguments;
      return first !== undefined && isStringLiteral(first) && first.text === implementation;
    });
  });
}

function casesListedAlone(tree: Tree, part: string): readonly Accusation[] {
  const list = listOf(tree, part);
  return list
    .filter((entry) => entry.includes("/api-test/"))
    .filter((entry) => !list.includes(entry.replace("/api-test/", "/api/")))
    .map((entry) => ({
      file: `src/${part}/tsconfig.json`,
      rule: "cases/cases-listed-alone",
      reason: `${entry}: falta ao lado a linha de api/ do mesmo assunto`,
    }));
}

type Exported = { readonly name: string; readonly value?: Expression | undefined };

/** What the file declares and exports in the same statement, in order. */
function exportsOf(source: SourceFile): readonly Exported[] {
  return source.statements
    .filter((statement) => statement.getText(source).startsWith("export "))
    .flatMap((statement): readonly Exported[] => {
      if (isFunctionDeclaration(statement)) return [{ name: statement.name?.text ?? "" }];
      if (!isVariableStatement(statement)) return [];
      return statement.declarationList.declarations.map(({ name, initializer }) => ({
        name: name.getText(source),
        value: initializer,
      }));
    });
}

function directionOf(value: Expression | undefined): Direction | null {
  if (!value || !isCallExpression(value)) return null;
  if (value.expression.getText() !== "contractCases") return null;
  const direction = value.arguments[1];
  if (!direction || !isStringLiteral(direction)) return null;
  const { text } = direction;
  return text === "provided" || text === "inverted" ? text : null;
}

function camelCase(subject: string): string {
  return subject.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());
}
