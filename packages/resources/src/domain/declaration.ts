import type { DeclarationFile, DeclarationProblem } from "../api/types.ts";

const maxFiles = 64;
const maxBytes = 262_144;

const isAccepted = (segment: string) =>
  /^[A-Za-z0-9._+@-]+$/.test(segment) && segment !== "." && segment !== "..";

function problemsOfFile({ path, content }: DeclarationFile): DeclarationProblem[] {
  const problems: DeclarationProblem[] = [];
  if (content === null)
    problems.push({
      path,
      code: "not-a-file",
      text: `\`${path}\` não é um arquivo comum: link e submódulo não são aceitos.`,
    });
  const segments = path.split("/");
  if (!segments.every(isAccepted))
    problems.push({
      path,
      code: "bad-path",
      text: `\`${path}\` tem um nome que a Factory não aceita. Use letras sem acento, números e \`. _ + @ -\`.`,
    });
  if (segments[0] === ".factory-sandbox")
    problems.push({
      path,
      code: "reserved-name",
      text: `\`${path}\` usa \`.factory-sandbox/\`, que é da Factory.`,
    });
  return problems;
}

/** Empty: the Declaration serves. */
export function problemsOf(files: readonly DeclarationFile[]): DeclarationProblem[] {
  const problems = files.flatMap(problemsOfFile);
  if (!files.some(({ path }) => path === "Dockerfile"))
    problems.push({
      path: "Dockerfile",
      code: "no-dockerfile",
      text: "Falta o `Dockerfile` na raiz da Declaração.",
    });
  if (files.length > maxFiles)
    problems.push({
      path: "",
      code: "too-many-files",
      text: `A Declaração tem ${files.length} arquivos, e o limite é ${maxFiles}.`,
    });
  const bytes = files.reduce((sum, { content }) => sum + (content?.length ?? 0), 0);
  if (bytes > maxBytes)
    problems.push({
      path: "",
      code: "too-large",
      text: `A Declaração tem ${bytes} bytes, e o limite é ${maxBytes}.`,
    });
  return problems;
}

/** Of a Declaration without problems. The accepted paths are ASCII: `<` compares them by their bytes. */
export function declarationDigest(
  files: readonly (DeclarationFile & { readonly content: Uint8Array })[],
  sha256: (content: string | Uint8Array) => string,
): string {
  return sha256(
    files
      .toSorted((one, other) => (one.path < other.path ? -1 : 1))
      .map(
        ({ path, content, executable }) => `${sha256(content)}  ${executable ? "*" : ""}${path}\n`,
      )
      .join(""),
  );
}
