import { isDeepStrictEqual } from "node:util";
import { folders, isContext, positionOf } from "./parts.ts";
import type { Accusation, Refusal, Tree } from "./tree.ts";

/** The other folders with code. Each one is checked whole, except for the mistakes on purpose. */
const tooling: Readonly<Record<string, object>> = {
  "scripts/tsconfig.json": {
    extends: "../tsconfig.base.json",
    include: ["."],
    exclude: ["validation/example"],
  },
  "test/architecture/tsconfig.json": {
    extends: "../../tsconfig.base.json",
    include: ["."],
    exclude: ["violations"],
  },
  "acceptance/tsconfig.json": { extends: "../tsconfig.base.json", include: ["."] },
};

/** Every `tsconfig.json` has the decided form, and a part only lists what it may use. */
export function permissionListsLimit(tree: Tree): readonly Accusation[] {
  const lists = tree.files.filter((file) => /(^|\/)tsconfig\.json$/.test(file));
  return lists.flatMap((file) => refusalsOf(tree, file).map((refusal) => ({ file, ...refusal })));
}

function refusalsOf(tree: Tree, file: string): readonly Refusal[] {
  const part = /^src\/([^/]+)\/tsconfig\.json$/.exec(file)?.[1];
  if (part !== undefined) {
    // A folder that is not a part is already refused, whatever its list has.
    if (positionOf(part) === undefined) return [];
    const form = refusedForm(tree, file, part);
    return form ? [form] : listOf(tree, part).flatMap((entry) => refusedEntry(part, entry) ?? []);
  }
  const expected = tooling[file];
  if (!expected) return [refusedAs("form", "só uma parte ou uma pasta de ferramentas o tem")];
  if (isDeepStrictEqual(parse(tree, file), expected)) return [];
  return [refusedAs("form", `tem de ser exatamente ${JSON.stringify(expected)}`)];
}

function refusedForm(tree: Tree, file: string, part: string): Refusal | null {
  const list = parse(tree, file);
  if (!list) return refusedAs("form", "não é um objeto em JSON puro");
  if (!isDeepStrictEqual(Object.keys(list).toSorted(), ["extends", "include"])) {
    return refusedAs("form", "só tem extends e include: as opções ficam em tsconfig.base.json");
  }
  if (list["extends"] !== "../../tsconfig.base.json") {
    return refusedAs("form", "extends tem de ser ../../tsconfig.base.json");
  }
  const { include } = list;
  if (!Array.isArray(include) || !include.every((entry) => typeof entry === "string")) {
    return refusedAs("form", "include tem de ser uma lista de textos");
  }
  if (part === "assembly") {
    if (isDeepStrictEqual(include, [".."])) return null;
    return refusedAs("form", 'o include da montagem é exatamente [".."]');
  }
  return include.includes(".") ? null : refusedAs("form", "falta a própria pasta, «.»");
}

/** The first problem of an entry of a list. The assembly, which takes everything, has none. */
function refusedEntry(part: string, entry: string): Refusal | null {
  if (entry === "." || part === "assembly") return null;
  if (/[*?]/.test(entry)) return refusedAs("wildcard", `${entry}: uma entrada não tem curinga`);
  const [, other = "", path = ""] = /^\.\.\/([^/]+)(?:\/(.*))?$/.exec(entry) ?? [];
  const position = positionOf(other);
  if (position === undefined) {
    return refusedAs("unknown-part", `${entry}: não aponta para uma parte de src/`);
  }
  return refusedPath(other, path, entry) ?? refusedPosition(part, other, entry, position);
}

function refusedPath(other: string, path: string, entry: string): Refusal | null {
  if (other === "shared") {
    if (/^[^/.]+$/.test(path)) return null;
    return refusedAs("mechanism", `${entry}: de shared/, só se lista a pasta de um mecanismo`);
  }
  if (/^api(-test)?\/[^/]+\.ts$/.test(path)) return null;
  if (/^api(-test)?\/?$/.test(path)) {
    return refusedAs("api-folder", `${entry}: lista-se cada arquivo, e não a pasta`);
  }
  return refusedAs("internal", `${entry}: é interno de ${other}, fora de api/ e de api-test/`);
}

function refusedPosition(
  part: string,
  other: string,
  entry: string,
  position: number,
): Refusal | null {
  const own = positionOf(part) ?? 0;
  if (position >= own) {
    const reason = `${entry}: ${other} tem posição ${position}, que não é menor que ${own}, a de ${part}`;
    return refusedAs("position", reason);
  }
  // The dashboard only reads, and every reading goes through the queries.
  if (part === "dashboard" && isContext(other)) {
    return refusedAs("dashboard-context", `${entry}: dashboard não lista api/ de contexto`);
  }
  return null;
}

function refusedAs(rule: string, reason: string): Refusal {
  return { rule: `list/${rule}`, reason };
}

/** The entries of a part. A list that cannot be read has none, and the form already refuses it. */
export function listOf(tree: Tree, part: string): readonly string[] {
  const file = `src/${part}/tsconfig.json`;
  const include = tree.files.includes(file) ? parse(tree, file)?.["include"] : null;
  return Array.isArray(include) ? include.filter((entry) => typeof entry === "string") : [];
}

/** The parts that list this path of `src/`. The assembly takes everything, so it lists nothing. */
export function listersOf(tree: Tree, path: string): readonly string[] {
  return folders(tree).filter((part) => listOf(tree, part).includes(`../${path}`));
}

function parse(tree: Tree, file: string): Readonly<Record<string, unknown>> | null {
  try {
    const list: unknown = JSON.parse(tree.read(file));
    return typeof list === "object" && list ? { ...list } : null;
  } catch {
    // Who asks says that it is not JSON.
    return null;
  }
}
