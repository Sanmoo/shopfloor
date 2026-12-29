import { readDefinition } from "../../src/adapters/definition.ts";
import type { Diagnostic, DiagnosticCode } from "../../src/api/types.ts";
import type { Capabilities } from "../../src/domain/capabilities.ts";
import { checkFiles } from "../../src/domain/files.ts";
import type { ExampleFiles } from "./example.ts";

/** What a conference of the text says: the list and, only if it is right, the contents. */
export function diagnosticsOf(
  files: ExampleFiles,
  capabilities?: Capabilities,
): readonly Diagnostic[] {
  const list = Object.entries(files).map(([path, { content, kind = "file", size }]) => ({
    path,
    kind,
    size: size ?? Buffer.byteLength(content),
  }));
  const ofTheList = checkFiles(list);
  return ofTheList.length > 0 ? ofTheList : read(files, capabilities).diagnostics;
}

export const read = (files: ExampleFiles, capabilities?: Capabilities) =>
  readDefinition(
    new Map(Object.entries(files).map(([path, { content }]) => [path, Buffer.from(content)])),
    capabilities,
  );

/** `at`: a part of the file, with `▮` at the place. Without it, the diagnostic is of the whole file. */
export type Expected = {
  readonly path: string | null;
  readonly file: string | null;
  readonly at?: string;
  readonly onlyLine?: true;
  /** Without it, the one of the row. */
  readonly code?: DiagnosticCode;
  readonly severity?: Diagnostic["severity"];
};

function positionOf(content: string, at: string): { line: number; column: number } {
  const [before = "", after = ""] = at.split("▮");
  if (content.split(before + after).length !== 2)
    throw new Error(`the file does not have one ${at}`);
  const lines = content.slice(0, content.indexOf(before + after) + before.length).split("\n");
  return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

/** What a diagnostic has to be, without its texts. */
export function expectedIn(files: ExampleFiles, code: DiagnosticCode, expected: Expected) {
  const { path, file, at, onlyLine } = expected;
  const position =
    at === undefined
      ? { line: null, column: null }
      : positionOf(Buffer.from(files[file!]!.content).toString(), at);
  return {
    code: expected.code ?? code,
    severity: expected.severity ?? "error",
    path,
    file,
    line: position.line,
    column: onlyLine ? null : position.column,
  };
}

export const withoutTexts = ({ code, severity, path, file, line, column }: Diagnostic) => ({
  code,
  severity,
  path,
  file,
  line,
  column,
});
