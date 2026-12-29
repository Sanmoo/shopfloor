import type { Field, Finding, Reference, Shown } from "../api/types.ts";
import type { WrittenStep } from "./content.ts";
import { errorIn } from "./diagnostic.ts";
import { declared } from "./names.ts";
import type { Visit } from "./paths.ts";

type Activity = Extract<WrittenStep, { kind: "agent" }>;

/** What a reference gives. `fact`: of the Change, as `change.exists`. */
type Given = Field | "fact";
/** `judge`: what is wrong with what the reference gives there. */
type Use = {
  readonly reference: Reference;
  readonly path: string;
  readonly judge: (given: Given, text: string) => Finding[];
};

const textOf = (reference: Reference) =>
  reference.from === "result"
    ? `${reference.step}.result.${reference.field}`
    : `${reference.step}.change.${reference.fact}`;

const mismatch = (path: string, text: string, what: string, fits: string) =>
  errorIn(
    "type-mismatch",
    path,
    `\`${text}\` é ${what}, e aqui cabe ${fits}.`,
    "Cite outro campo ou mude o tipo dele.",
  );

/** Why it cannot be the title or the body of a PR. Only one that already exists goes without them. */
function whyNotText(given: Given, maxLength: number): string | null {
  if (given === "fact") return "um fato da Mudança";
  if (given.type === "alerts") return "uma lista de alertas";
  if (given.presence === "optional" || given.presence === "noNewVersion")
    return "um texto que pode faltar";
  return given.maxLength > maxLength ? `um texto de até ${given.maxLength} caracteres` : null;
}

const asText = (reference: Reference, path: string, maxLength: number): Use => ({
  reference,
  path,
  judge: (given, text) => {
    const why = whyNotText(given, maxLength);
    const fits = `um texto de até ${maxLength} caracteres, que só falte com \`requiredWhen: noPullRequest\``;
    return why === null ? [] : [mismatch(path, text, why, fits)];
  },
});

const asShown = (show: readonly Shown[], path: string): Use[] =>
  show.map(({ title, value }, index) => {
    const item = `${path}.show[${index}]`;
    const judge = (given: Given, text: string) => {
      if (given === "fact")
        return [mismatch(`${item}.value`, text, "um fato da Mudança", "um campo do resultado")];
      if (given.type === "text" && title === null) {
        const fix = "Acrescente `title`: o título que o time lê acima do texto.";
        return [errorIn("missing-field", `${item}.title`, `Falta \`${item}.title\`.`, fix)];
      }
      if (given.type === "alerts" && title !== null) {
        const message = `\`${item}.title\` não aceita este valor.`;
        const fix = "Tire o título: um campo `alerts` vai sem ele.";
        return [errorIn("invalid-value", `${item}.title`, message, fix)];
      }
      return [];
    };
    return { reference: value, path: `${item}.value`, judge };
  });

function usesIn({ step, path }: Visit): Use[] {
  switch (step.kind) {
    case "agent":
      return [];
    case "publish":
      return [
        asText(step.title, `${path}.title`, 256),
        asText(step.body, `${path}.body`, 60_000),
        ...asShown(step.show, path),
      ];
    case "choose":
      // The form only takes a fact here.
      return step.cases.map(({ when }, index) => ({
        reference: when.value,
        path: `${path}.cases[${index}].when.value`,
        judge: () => [],
      }));
    case "end":
      return asShown(step.show, path);
  }
}

/** What the activity gives by that reference, or what is missing in it. */
function givenBy(
  reference: Reference,
  activity: Activity | undefined,
): { readonly given: Given } | { readonly missing: string; readonly fix: string } {
  const { step } = reference;
  if (!activity)
    return { missing: `Não existe a atividade \`${step}\`.`, fix: "Corrija o nome da atividade." };
  if (reference.from === "result") {
    const given = declared(activity.result, reference.field);
    if (given) return { given };
    return {
      missing: `Não existe o campo \`${reference.field}\` no resultado de \`${step}\`.`,
      fix: "Declare o campo em `result` ou corrija o nome.",
    };
  }
  if (activity.modifiesChange) return { given: "fact" };
  return {
    missing: `\`${step}\` não altera a Mudança, e por isso não tem \`change\`.`,
    fix: "Cite uma atividade com `modifiesChange: true`.",
  };
}

const maxShown = 5;
function checkCount({ step, path }: Visit): Finding[] {
  const count = "show" in step ? step.show.length : 0;
  if (count <= maxShown) return [];
  const message = `\`show\` tem ${count} itens, e o limite é ${maxShown}.`;
  return [errorIn("too-many-selected", `${path}.show`, message, `Tire ${count - maxShown}.`)];
}

/** Every reference of an entry: what it cites exists, is certain at that point, and fits there. */
export function checkReferences(visits: readonly Visit[]): Finding[] {
  const activities = visits.map(({ step }) => step).filter((step) => step.kind === "agent");
  const found = visits.flatMap((visit) =>
    usesIn(visit).flatMap(({ reference, path, judge }) => {
      const source = givenBy(
        reference,
        activities.find(({ name }) => name === reference.step),
      );
      if ("missing" in source)
        return [errorIn("unknown-reference", path, source.missing, source.fix)];
      const text = textOf(reference);
      const judged = judge(source.given, text);
      if (!visit.ran || visit.ran.always.has(reference.step)) return judged;
      const message = `\`${text}\` não é certo neste ponto: \`${reference.step}\` não rodou em todo caminho até aqui.`;
      const fix = "Cite uma atividade que sempre roda antes.";
      return [errorIn("value-not-available", path, message, fix), ...judged];
    }),
  );
  return [...found, ...visits.flatMap(checkCount)];
}
