import type { Diagnostic, Finding } from "../api/types.ts";
import type { Place, Position } from "./yaml.ts";

/** `targets.shop.base`, when it is only in `targetDefaults`, is there. */
function writtenPath(path: string, places: ReadonlyMap<string, Place>): string {
  const [field, kind, name] = /^(target|source)s\.[^.[]+\.([^.[]+)/.exec(path) ?? [];
  const inherited = `${kind}Defaults.${name}`;
  if (field === undefined || places.has(field) || !places.has(inherited)) return path;
  return path.replace(field, inherited);
}

/** What is not in the file is where it should be: in the block around it. */
function positionOf(
  path: string,
  at: keyof Place,
  places: ReadonlyMap<string, Place>,
): Position | null {
  const place = places.get(path);
  if (place) return place[at];
  const around = path.replace(/\[\d+\]$|\.[^.[/]+$|^[^.[/]+$/, "");
  return around === path ? null : positionOf(around, "key", places);
}

function fileOf(path: string): string {
  const [component] = /^\w+\/[^.[]+/.exec(path) ?? [];
  if (component === undefined) return "factory.yaml";
  if (/^(agents|processes)\//.test(path)) return `${component}.yaml`;
  if (path.startsWith("prompts/")) return `${component}.md`;
  return component === path ? component : `${component}/SKILL.md`;
}

/** Where the `path` of a finding is in the files. `places`: of all of them. */
export function locate(
  finding: Finding,
  places: ReadonlyMap<string, Place>,
  at: keyof Place = "value",
): Diagnostic {
  const { path } = finding;
  if (path === null) return { ...finding, file: null, line: null, column: null };
  const isWhole = /^\w+\/[^.[]+$/.test(path);
  const position = isWhole ? null : positionOf(writtenPath(path, places), at, places);
  return { ...finding, file: fileOf(path), ...(position ?? { line: null, column: null }) };
}
