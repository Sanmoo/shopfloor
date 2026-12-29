import { z } from "zod";
import type { McpServer, Profile, Source, Target } from "../api/types.ts";
import { isName } from "../domain/names.ts";
import { chosen, isMap, list, name, object, oneOf, text } from "./schema-parts.ts";

const isCredential = (value: string) => /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/.test(value);
const credential = text(
  "Use o nome de um arquivo ou de uma pasta de `credentials/`, sem caminho, com até 64 caracteres.",
  isCredential,
);

export const profile = (own: string): z.ZodType<Profile> =>
  object({
    harness: oneOf(["pi"]),
    provider: text("Use o nome de um provider, como `claude-bridge`."),
    model: text("Use o nome de um modelo."),
    reasoning: text("Use o nível de raciocínio, como `high`."),
    credential,
  }).transform((fields) => ({ name: own, ...fields }));

function isServerUrl(value: string): boolean {
  if (!/^https?:\/\/[^\s#]+$/.test(value) || !URL.canParse(value)) return false;
  const { username, password } = new URL(value);
  return username === "" && password === "";
}

export const mcpServer: z.ZodType<McpServer> = object({
  url: text("Use um endereço `http` ou `https`, sem usuário, sem senha e sem `#`.", isServerUrl),
  credential: credential.exactOptional(),
}).transform(({ url, credential = null }) => ({ url, credential }));

// What Git refuses.
const isBranch = (value: string) =>
  !/[ \p{Cc}~^:?*[\\]|\.\.|@\{|\/\/|^[-/]|[/.]$|^@?$|(^|\/)\.|\.lock(\/|$)/u.test(value);
const isBranchPrefix = (value: string) =>
  /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(value) &&
  !/\.\.|\/\/|\/\.|\.$|\.lock(\/|$)/.test(value);

const environmentFix = "Use `{ from: target }` ou `{ from: definition, name: <pasta> }`.";
const environment = chosen<Target["environment"]>((value) => {
  const from = isMap(value) ? value["from"] : undefined;
  if (from === "target") return object({ from: z.literal("target") });
  if (from === "definition") return object({ from: z.literal("definition"), name });
  // What else it may have depends on `from`.
  return z.looseObject({ from: z.never(environmentFix) }, environmentFix);
});

/** The fields that `targetDefaults` may give. */
const targetFields = {
  base: text("Use o nome de uma branch, como `main`.", isBranch),
  implementation: name,
  environment,
  branchPrefix: text(
    "Use até 40 letras, dígitos, `.`, `_`, `/` e `-`, como `factory/`.",
    isBranchPrefix,
  ).default("factory/"),
  openPullRequestAs: oneOf(["draft", "ready"]).default("draft"),
  allowedDestinations: list(
    text("Use o nome de um provider ou `mcp:<servidor>`.", (value) =>
      isName(value.replace(/^mcp:/, "")),
    ),
    "Use uma lista de providers e de `mcp:<servidor>`.",
  ).exactOptional(),
  changesWorkflows: z.boolean("Use `true` ou `false`.").default(false),
};
export const targetDefaults = object(targetFields).partial();
export const target: z.ZodType<Target> = object({
  repository: text("Use `dono/nome`, de um repositório do GitHub.", (value) =>
    /^(?!\.\.?\/)[\w.-]+\/(?!\.\.?$)[\w.-]+$/.test(value),
  ),
  ...targetFields,
}).transform(({ allowedDestinations = null, ...fields }) => ({ ...fields, allowedDestinations }));

/** The fields that `sourceDefaults` may give. */
const sourceFields = { admissionLabel: text("Use o nome de uma label.") };
export const sourceDefaults = object(sourceFields).partial();
export const source: z.ZodType<Source> = object({
  tracker: oneOf(["github"]),
  target: name,
  ...sourceFields,
});

const block = "Use um bloco, com um nome por item.";
const group = z.record(z.string(), z.unknown(), block);
const defaults = z.record(
  z.string(),
  z.unknown(),
  "Use um bloco, com os campos que valem para todos.",
);
const filledGroup = group.refine((value) => Object.keys(value).length > 0, "Declare ao menos um.");
/** Only what is around the components: each one has its own schema. */
export const factory = object({
  version: z.unknown(),
  profiles: filledGroup,
  mcpServers: group.exactOptional(),
  targets: filledGroup,
  targetDefaults: defaults.exactOptional(),
  sources: filledGroup,
  sourceDefaults: defaults.exactOptional(),
});
