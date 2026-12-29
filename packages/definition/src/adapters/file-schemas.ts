import { z } from "zod";
import type { Condition, Field, Reference, Shown } from "../api/types.ts";
import { kindOf } from "../domain/capabilities.ts";
import type { WrittenAgent, WrittenProcess, WrittenStep } from "../domain/content.ts";
import { isName } from "../domain/names.ts";
import {
  characters,
  chosen,
  isMap,
  known,
  list,
  name,
  named,
  nameFix,
  object,
  oneOf,
  refused,
  sized,
  text,
} from "./schema-parts.ts";

const stepName = text(
  `${nameFix} \`inputs\` não é nome de passo.`,
  (value) => isName(value) && value !== "inputs",
);

const promptPath = text(
  "Use um arquivo de `prompts/`, na forma `prompts/<nome>.md`.",
  (value) => /^prompts\/.*\.md$/.test(value) && isName(value.slice(8, -3)),
).transform((value) => value.slice(8, -3));

const count = z
  .number("Use um número inteiro a partir de 1.")
  .refine((value) => Number.isSafeInteger(value) && value >= 1);
const cost = z
  .number("Use um valor em dólares maior que zero, com até duas casas.")
  .refine((value) => value > 0 && Number(value.toFixed(2)) === value)
  .transform((value) => Math.round(value * 1_000_000));
const flag = z.boolean("Use `true` ou `false`.");
const description = sized(500);

// ---- agents/<name>.yaml

const tools = ["read", "bash", "edit", "write", "readTracker", "requestPreservation"] as const;

export const agent: z.ZodType<WrittenAgent> = object({
  description,
  models: list(name, "Use uma lista com um perfil.", 1, 1),
  tools: list(known(tools), "Use uma lista com ao menos uma ferramenta.", 1),
  skills: list(name, "Use uma lista de skills.").default([]),
  mcp: named(
    isName,
    nameFix,
    list(text("Use o nome exato da ferramenta."), "Use uma lista com ao menos uma ferramenta.", 1),
    "Use um bloco, com a lista de ferramentas de cada servidor.",
  ).default({}),
  delegates: list(name, "Use uma lista de agentes.").default([]),
  systemPrompt: promptPath.exactOptional(),
}).transform(({ systemPrompt = null, ...fields }) => ({ ...fields, systemPrompt }));

// ---- processes/<name>.yaml

const referencePattern =
  /^([a-z][a-z0-9-]{0,62})\.(?:result\.([a-z][a-zA-Z0-9]{0,62})|change\.exists)$/;
/** Both forms are read everywhere. `fix`: the one that fits there. */
const reference = (fix: string) =>
  text(fix, (value) => referencePattern.test(value)).transform((value): Reference => {
    const [step, from, field] = value.split(".") as [string, "result" | "change", string];
    return from === "result" ? { from, step, field } : { from, step, fact: "exists" };
  });
const resultField = reference("Use `<atividade>.result.<campo>`.");

const show: z.ZodType<readonly Shown[]> = z
  .array(
    object({ title: sized(120).exactOptional(), value: resultField }).transform(
      ({ title = null, value }) => ({ title, value }),
    ),
    "Use uma lista de `{ title, value }`.",
  )
  .default([]);

const condition: z.ZodType<Condition> = object({
  value: reference("Use `<atividade>.change.exists`."),
  is: z.custom<boolean>((value) => typeof value === "boolean", {
    message: "Use `true` ou `false`.",
    params: { code: "type-mismatch" },
  }),
}).transform(({ value, is }) => ({ kind: "is", value, expected: is }));

const totalLimits = { minutes: count.exactOptional(), costUsd: cost.exactOptional() };
const inMicroUsd = <Limits extends { costUsd?: number }>({ costUsd, ...others }: Limits) => ({
  ...others,
  ...(costUsd !== undefined && { costMicroUsd: costUsd }),
});
const activityLimits = object({ attempts: count.exactOptional(), ...totalLimits })
  .transform(inMicroUsd)
  .default({});
const onlyAttempts = refused("Tire este limite: `publish` só tem `attempts`.");

const fieldTypes = ["text", "alerts"] as const;
const alerts = object({ type: z.literal("alerts") });
const textField = (changes: boolean, isConditional: boolean) =>
  object({
    type: z.literal("text"),
    maxLength: count,
    optional: isConditional
      ? refused("Deixe só `optional` ou só `requiredWhen`.")
      : flag.exactOptional(),
    requiredWhen: changes
      ? oneOf(["noPullRequest", "noNewVersion"]).exactOptional()
      : refused("Tire `requiredWhen` ou ponha `modifiesChange: true` na atividade."),
  });

const field = (changes: boolean) =>
  chosen<Field>((value) => {
    if (isMap(value) && value["type"] === "alerts") {
      return alerts.transform((fields) => ({ ...fields, presence: "required" }));
    }
    if (isMap(value) && value["type"] === "text") {
      return textField(changes, "requiredWhen" in value).transform(
        ({ type, maxLength, optional = false, requiredWhen }) => ({
          type,
          maxLength,
          presence: requiredWhen ?? (optional ? "optional" : "required"),
        }),
      );
    }
    // What else it may have depends on the type.
    return z
      .looseObject(
        { type: known(fieldTypes) },
        "Use um campo como `{ type: text, maxLength: 256 }`.",
      )
      .pipe(z.never());
  });

const steps: z.ZodType<readonly WrittenStep[]> = z.lazy(() =>
  z.array(step, "Use uma lista de passos."),
);

const activity = (changes: boolean): z.ZodType<WrittenStep> =>
  object({
    activity: stepName,
    agent: name,
    prompt: promptPath,
    sandbox: oneOf(["heavy"]),
    modifiesChange: flag.default(false),
    limits: activityLimits,
    result: named(
      (key) => /^[a-z][a-zA-Z0-9]{0,62}$/.test(key),
      "Use letras e dígitos, começando por letra minúscula, com até 63 caracteres.",
      field(changes),
      "Use um bloco com ao menos um campo.",
    ).refine((fields) => Object.keys(fields).length > 0, "Declare ao menos um campo."),
  }).transform(({ activity: own, ...fields }) => ({ kind: "agent", name: own, ...fields }));

const publish: z.ZodType<WrittenStep> = object({
  publish: oneOf(["pull-request"]),
  title: resultField,
  body: resultField,
  show,
  limits: object({
    attempts: count.exactOptional(),
    minutes: onlyAttempts,
    costUsd: onlyAttempts,
  }).default({}),
}).transform(({ publish: _publish, ...fields }) => ({ kind: "publish", ...fields }));

const choose: z.ZodType<WrittenStep> = object({
  choose: stepName,
  cases: z.array(object({ when: condition, steps }), "Use uma lista com ao menos um caso.").min(1),
  otherwise: object({ steps }),
}).transform(({ choose: own, ...fields }) => ({ kind: "choose", name: own, ...fields }));

const end: z.ZodType<WrittenStep> = object({
  end: stepName,
  outcome: oneOf(["complete", "needsIntervention"]),
  show,
}).transform(({ end: own, ...fields }) => ({ kind: "end", name: own, ...fields }));

const stepKeys = "Aqui cabem: `activity`, `publish`, `choose` ou `end`.";
/** Only its first key is wrong: nobody knows what the others would be. */
function unknownStep(value: unknown): z.ZodType<never> {
  const [first, ...others] = Object.keys(isMap(value) ? value : {});
  if (first === undefined) return z.never(stepKeys);
  const ignored = Object.fromEntries(others.map((key) => [key, z.unknown()]));
  return z.strictObject(ignored, stepKeys).transform(() => z.NEVER);
}

const step = chosen<WrittenStep>((value) => {
  switch (kindOf(value)) {
    case "activity":
      // A value that is neither is already one error.
      return activity(isMap(value) && (value["modifiesChange"] ?? false) !== false);
    case "publish":
      return publish;
    case "choose":
      return choose;
    case "end":
      return end;
    case undefined:
      return unknownStep(value);
  }
});

export const process: z.ZodType<WrittenProcess> = object({
  description,
  limits: object({
    total: object(totalLimits).transform(inMicroUsd).default({}),
    activity: activityLimits,
  }).prefault({}),
  entries: object({ implement: steps }),
});

// ---- skills/<name>/SKILL.md

/** The rest of the header is of the Pi. */
export const skill = (folder: string) =>
  z.looseObject({
    description: text(
      "Use um texto de 1 a 1.024 caracteres, que diga quando usar a skill.",
      (value) => value.trim() !== "" && characters(value) <= 1_024,
    ),
    name: text("Use o nome da pasta da skill.", (value) => value === folder).exactOptional(),
  });
