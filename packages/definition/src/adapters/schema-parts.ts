import { z } from "zod";
import { isName, nameRule } from "../domain/names.ts";

// The message of each rule is what the team should do. It never has the value, which may be a credential.

export type Block = Readonly<Record<string, unknown>>;
export const isMap = (value: unknown): value is Block =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const quoted = (names: readonly string[]) => names.map((name) => `\`${name}\``).join(", ");
export const characters = (text: string) => Array.from(text).length;

/** For a field that exists, and not with what is around it. */
export const refused = (fix: string) => z.never(fix).exactOptional();

/** A block with these fields and no other. */
export function object<Shape extends z.ZodRawShape>(shape: Shape) {
  const fits = Object.entries(shape).filter(
    ([, schema]) =>
      !(schema instanceof z.ZodExactOptional && schema.unwrap() instanceof z.ZodNever),
  );
  return z.strictObject(shape, `Aqui cabem: ${quoted(fits.map(([name]) => name))}.`);
}

/** The schema is chosen by what was written: each error then names the field, and not the whole value. */
export const chosen = <T>(choose: (value: unknown) => z.ZodType<T>): z.ZodType<T> =>
  z.unknown().transform((value, context) => {
    const { success, data, error } = choose(value).safeParse(value);
    if (success) return data;
    context.issues.push(...error.issues.map((issue) => ({ ...issue, input: undefined })));
    return z.NEVER;
  });

export const text = (fix: string, accepts: (value: string) => boolean = (value) => value !== "") =>
  z.string(fix).refine(accepts);
export const sized = (max: number) =>
  text(
    `Use um texto de 1 a ${max} caracteres.`,
    (value) => value !== "" && characters(value) <= max,
  );

export const oneOf = <const Name extends string>(names: readonly Name[]) =>
  z.enum(names, `Use ${names.map((name) => `\`${name}\``).join(" ou ")}.`);

/** A list that the language closes: another value is a name that it does not have. */
export const known = <Name extends string>(names: readonly Name[]) =>
  z.custom<Name>((value) => names.some((name) => name === value), {
    message: `Aqui cabem: ${quoted(names)}.`,
    params: { code: "unknown-field" },
    // The list around it is still checked for what is repeated.
    abort: false,
  });

export function list<Item extends z.ZodType>(item: Item, fix: string, min = 0, max = Infinity) {
  return z
    .array(item, fix)
    .min(min)
    .max(max)
    .superRefine((values, context) => {
      for (const [index, value] of values.entries()) {
        if (values.indexOf(value) === index) continue;
        context.addIssue({ code: "custom", path: [index], message: "Tire o item repetido." });
      }
    });
}

export function named<Value extends z.ZodType>(
  isKey: (key: string) => boolean,
  keyFix: string,
  value: Value,
  fix: string,
) {
  return z.record(z.string().refine(isKey), value, {
    error: ({ code }) => (code === "invalid_key" ? keyFix : fix),
  });
}

export const nameFix = `Use ${nameRule}.`;
export const name = text(nameFix, isName);
