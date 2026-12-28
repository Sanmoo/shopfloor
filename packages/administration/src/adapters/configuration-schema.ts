import { z } from "zod";
import type { Fault } from "../domain/check.ts";
import { pathOf } from "../domain/document.ts";

// The message of each rule is what the team may write there.
const text = (serves: string, accepts: (value: string) => boolean) =>
  z.string(serves).refine(accepts, serves);
const integer = (serves: string, min: number, max = Number.MAX_SAFE_INTEGER) =>
  z.int(serves).min(min, serves).max(max, serves);
const block = "o bloco inteiro, como no guia de instalação";
const providers = "uma lista com ao menos um Provedor de Sandbox";

const quoted = "entre aspas, se só tiver números";

const reference = text(
  `o nome de um arquivo de \`credentials/\`, sem a pasta, com até 64 caracteres, ${quoted}`,
  (name) => /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/.test(name),
);

function isTimeZone(name: string): boolean {
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(name);
    return true;
  } catch {
    // It only throws for a name that it does not know.
    return false;
  }
}

const lizard = z.strictObject({
  name: text("um nome com letras minúsculas, números e `-`, que comece por letra", (name) =>
    /^[a-z][a-z0-9-]{0,62}$/.test(name),
  ),
  type: z.literal("lizard"),
  capacity: integer("um número inteiro, de 0 em diante", 0),
  key: reference,
  project: text(`o identificador do projeto na Lizard, ${quoted}`, (id) =>
    /^[A-Za-z0-9_-]{1,64}$/.test(id),
  ),
  region: text("o nome de uma região da Lizard, como `us-east-1`", (name) =>
    /^[a-z0-9-]{2,32}$/.test(name),
  ).optional(),
  size: z
    .enum(["small", "medium", "large", "big"], "`small`, `medium`, `large` ou `big`")
    .optional(),
});

const schema = z.strictObject({
  version: z.literal(1),
  definition: z.strictObject(
    {
      repository: text(
        "`dono/nome`, de um repositório do GitHub, ou o caminho absoluto de um repositório Git local",
        (name) => /^(\/.*|(?!\.\.?\/)[\w.-]+\/(?!\.\.?$)[\w.-]+)$/.test(name),
      ),
      // What Git refuses.
      branch: text(
        `o nome de uma branch, como \`main\`, ${quoted}`,
        (name) =>
          !/[ \p{Cc}~^:?*[\\]|\.\.|@\{|\/\/|^[-/]|[/.]$|^@?$|(^|\/)\.|\.lock(\/|$)/u.test(name),
      ),
      apply: z.literal("explicit", "`explicit`"),
    },
    block,
  ),
  githubApp: z.strictObject(
    { id: integer("o número do GitHub App, sem aspas", 1), privateKey: reference },
    block,
  ),
  sandboxProviders: z
    .array(
      z.discriminatedUnion("type", [lizard], {
        error: ({ code }) => (code === "invalid_union" ? "`lizard`" : block),
      }),
      providers,
    )
    .min(1, providers),
  pollingSeconds: integer("um número inteiro de 60 a 900", 60, 900).optional(),
  piRetries: integer("um número inteiro de 0 a 10", 0, 10).optional(),
  simultaneousDelegations: integer("um número inteiro de 1 a 16", 1, 16).optional(),
  timeZone: text("um nome como `America/Sao_Paulo`", isTimeZone).optional(),
});

/** What the schema refuses in what the file says. */
export function faultsOf(value: unknown): Fault[] {
  const issues = schema.safeParse(value).error?.issues ?? [];
  return issues.flatMap((issue): Fault[] => {
    const path = issue.path.reduce<string>((parent, part) => pathOf(parent, part), "");
    return issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => ({ path: pathOf(path, key), serves: null }))
      : [{ path, serves: issue.message }];
  });
}
