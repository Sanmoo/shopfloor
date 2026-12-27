import { isDeepStrictEqual } from "node:util";
import { importsOf } from "./imports.ts";
import { folders, isContext, positionOf } from "./parts.ts";
import type { Accusation, Refusal, Tree } from "./tree.ts";

type Json = Readonly<Record<string, unknown>>;

const testScript = "node ../../scripts/validation/test-package.ts";
const scripts = { types: "tsc -p . --pretty false", test: testScript };

/** What a part may show to the others. Everything else in it is out of their reach. */
const publicPaths: Json = {
  "./api/*": "./src/api/*.ts",
  "./api-test/*": "./api-test/*.ts",
  "./module": "./src/module.ts",
  "./test/doubles/*": "./test/doubles/*.ts",
};

const tsconfig = { extends: "../../tsconfig.base.json", include: ["."] };

/**
 * The only packages with a `turbo.json` of their own, which could hide a change from the validation.
 * The whole `src/` of `shared` is public. The assembly sees the inside of everyone, and reads two
 * things from outside its folder.
 */
const turboFiles: Readonly<Record<string, Json>> = {
  "packages/shared/turbo.json": {
    extends: ["//"],
    tasks: {
      api: { inputs: ["package.json", "src/**"] },
      cases: { inputs: ["src/**"] },
    },
  },
  "packages/assembly/turbo.json": {
    extends: ["//"],
    tasks: {
      types: { dependsOn: ["^source", "^cases", "^doubles"] },
      test: {
        inputs: [
          "$TURBO_EXTENDS$",
          "$TURBO_ROOT$/model-definition/**",
          "$TURBO_ROOT$/docs/guides/installation.md",
        ],
      },
    },
  },
};

/** Who depends on whom, and the form of the files that say it. */
export function dependenciesLimit(tree: Tree): readonly Accusation[] {
  const parts = folders(tree).filter((part) => positionOf(part) !== undefined);
  return [
    ...parts.flatMap((part) => refusedManifest(tree, part)),
    ...parts.flatMap((part) => undeclaredLibraries(tree, part)),
    ...tree.files.flatMap((file) =>
      refusedFile(tree, file).map((refusal) => ({ file, ...refusal })),
    ),
  ];
}

function refusedManifest(tree: Tree, part: string): readonly Accusation[] {
  const file = `packages/${part}/package.json`;
  if (!tree.files.includes(file)) return [];
  const manifest = parse(tree, file);
  const form = refusedForm(part, manifest);
  const refusals = [
    ...(form ? [refusedAs("form", form)] : []),
    ...namesIn(manifest, "dependencies").flatMap((name) => refusedDependency(part, name) ?? []),
    ...namesIn(manifest, "devDependencies")
      .filter((name) => name.startsWith("@factory/"))
      .map((name) => refusedAs("form", `${name} fica em dependencies, e não em devDependencies`)),
  ];
  return refusals.map((refusal) => ({ file, ...refusal }));
}

function refusedForm(part: string, manifest: Json): string | null {
  const { exports } = manifest;
  const expected = {
    name: `@factory/${part}`,
    version: "0.0.0",
    private: true,
    type: "module",
    scripts: part === "assembly" ? { ...scripts, "test:main": `${testScript} --main` } : scripts,
  };
  const free = ["exports", "dependencies", "devDependencies"];
  const others = Object.entries(manifest).filter(([name]) => !free.includes(name));
  if (!isDeepStrictEqual(Object.fromEntries(others), expected)) {
    return `além de ${free.join(", ")}, tem de ter exatamente ${JSON.stringify(expected)}`;
  }
  const allowed = part === "shared" ? { "./*": "./src/*/index.ts" } : publicPaths;
  const wrong = Object.entries(exports ?? {}).find(([name, path]) => allowed[name] !== path);
  return wrong ? `exports só pode ter ${JSON.stringify(allowed)}` : null;
}

function refusedDependency(part: string, name: string): Refusal | null {
  const other = /^@factory\/(.*)$/.exec(name)?.[1];
  // A library: the ticket names it, and the review of the pull request checks that.
  if (other === undefined) return null;
  const [own = 0, position] = [positionOf(part), positionOf(other)];
  if (position === undefined) return refusedAs("unknown-part", `${name} não é uma parte`);
  if (position >= own) {
    const reason = `${name} tem posição ${position}, que não é menor que ${own}, a de ${part}`;
    return refusedAs("position", reason);
  }
  // The dashboard only reads, and every reading goes through the queries.
  if (part !== "dashboard" || !isContext(other)) return null;
  return refusedAs("dashboard-context", `dashboard não depende de contexto: ${name}`);
}

/** The tools of the root are in reach of every package, and they do not go in the Release. */
function undeclaredLibraries(tree: Tree, part: string): readonly Accusation[] {
  const file = `packages/${part}/package.json`;
  const manifest = tree.files.includes(file) ? parse(tree, file) : {};
  const declared = namesIn(manifest, "dependencies");
  const inTests = [...declared, ...namesIn(manifest, "devDependencies")];
  const code = tree.files.filter((path) => path.startsWith(`packages/${part}/src/`));
  return code
    .filter((path) => path.endsWith(".ts"))
    .flatMap((path) => {
      const isOnlyForTests =
        /^packages\/shared\/src\/(contract-cases|controlled-clock|provider-double)\//.test(path);
      const allowed = isOnlyForTests ? inTests : declared;
      return importsOf(tree.parse(path))
        .filter((name) => !/^(\.|node:|@factory\/)/.test(name))
        .map((name) => name.split("/", name.startsWith("@") ? 2 : 1).join("/"))
        .filter((name) => !allowed.includes(name))
        .map((name) => ({
          file: path,
          rule: "dependencies/undeclared-library",
          reason: `${name} não está em dependencies de ${file}`,
        }));
    });
}

/** Of the files that say what runs, and of the tests that would not run. */
function refusedFile(tree: Tree, file: string): readonly Refusal[] {
  if (/(^|\/)tsconfig\.json$/.test(file)) return refusedJson(tree, file, tsconfigOf(file));
  if (/\/turbo\.jsonc?$/.test(file)) return refusedJson(tree, file, turboFiles[file]);
  if (file.endsWith(".feature") && !file.startsWith("packages/assembly/test/")) {
    return [refusedAs("forgotten-test", "só os cenários de packages/assembly/test/ rodam")];
  }
  if (!file.endsWith(".test.ts") || /^packages\/[^/]+\/test\//.test(file)) return [];
  // In the tools, the tests are beside the code.
  const [folder = ""] = /^(scripts|test)\/[^/]+/.exec(file) ?? [];
  const own = parse(tree, `${folder}/package.json`)["scripts"];
  if (isDeepStrictEqual({ ...scripts, ...Object(own) }, { ...Object(own) })) return [];
  return [refusedAs("forgotten-test", "nenhuma tarefa roda os testes desta pasta")];
}

function tsconfigOf(file: string): Json | undefined {
  if (file === "test/architecture/tsconfig.json") return { ...tsconfig, exclude: ["violations"] };
  if (file === "acceptance/tsconfig.json") return { ...tsconfig, extends: "../tsconfig.base.json" };
  return /^(packages|scripts)\/[^/]+\/tsconfig\.json$/.test(file) ? tsconfig : undefined;
}

function refusedJson(tree: Tree, file: string, expected: Json | undefined): readonly Refusal[] {
  if (!expected) return [refusedAs("form", "este arquivo não pode existir aqui")];
  if (isDeepStrictEqual(parse(tree, file), expected)) return [];
  return [refusedAs("form", `tem de ser exatamente ${JSON.stringify(expected)}`)];
}

function refusedAs(rule: string, reason: string): Refusal {
  return { rule: `dependencies/${rule}`, reason };
}

function namesIn(manifest: Json, field: "dependencies" | "devDependencies"): readonly string[] {
  return Object.keys(manifest[field] ?? {});
}

/** Empty when it is not an object in plain JSON: no file has that form. */
function parse(tree: Tree, file: string): Json {
  try {
    const value: unknown = JSON.parse(tree.read(file));
    return typeof value === "object" && value ? { ...value } : {};
  } catch {
    return {};
  }
}
