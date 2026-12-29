import type { Diagnostic, DiagnosticCode, Finding } from "../api/types.ts";

/** The path of a field, as the team reads it: `targets.shop.base`, `entries.implement[2]`. */
export function pathOf(parent: string, part: PropertyKey): string {
  if (typeof part === "number") return `${parent}[${part}]`;
  return parent === "" ? String(part) : `${parent}.${String(part)}`;
}

/** Whether it is `parent`, or a field inside it. */
export const isInside = (path: string, parent: string): boolean =>
  path === parent || path.startsWith(`${parent}.`);

export function errorIn(
  code: DiagnosticCode,
  path: string | null,
  message: string,
  fix: string,
): Finding {
  return { severity: "error", code, path, message, fix, affected: [] };
}

/** The same, for what does not refuse the Definition. */
export const warningIn = (...given: Parameters<typeof errorIn>): Finding => ({
  ...errorIn(...given),
  severity: "warning",
});

const compare = (a: string | number, b: string | number) => Number(a > b) - Number(a < b);

/** By file, line and code. The ones without a file come last, and a whole file comes before its lines. */
export function inOrder(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const keysOf = ({ file, line, code }: Diagnostic) => [file ?? "\uFFFF", line ?? 0, code] as const;
  return diagnostics.toSorted((left, right) => {
    const [a, b] = [keysOf(left), keysOf(right)];
    return compare(a[0], b[0]) || compare(a[1], b[1]) || compare(a[2], b[2]);
  });
}
