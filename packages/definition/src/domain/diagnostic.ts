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

/** It may exist: `git` does not tell what is not there from what the Factory may not see. */
export type NotRead = { readonly kind: "not-read"; readonly problem: Diagnostic };

/** What could not be read from the source, or is not what was kept. */
export function notRead(message: string, fix: string): NotRead {
  const nowhere = { path: null, file: null, line: null, column: null, affected: [] };
  return {
    kind: "not-read",
    problem: { severity: "inconclusive", code: "not-read", message, fix, ...nowhere },
  };
}
