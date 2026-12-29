import type { Finding } from "../api/types.ts";
import { errorIn, pathOf } from "./diagnostic.ts";

/**
 * What a later Release accepts, and the stage it comes in. It wins over the schema. The key is the place and the name: a field
 * (`targets.*.stacking`), or a value after `: `. What `targetDefaults` has is a field of a target.
 */
export const futureCapabilities: Capabilities = {
  "case.when.all": "0.2",
  "case.when.any": "0.2",
  "case.when.not": "0.2",
  "reference: <passo>.change.produced": "0.2",
  "reference: <passo>.change.hasPullRequest": "0.2",
  "processes.entries.repair": "0.2",
  "field.type: repair-entries": "0.2",
  "agents.tools[]: fetchBase": "0.2",
  "targets.*.requiredChecks": "0.2",
  "targets.*.checkWarningMinutes": "0.2",

  "field.type: integer": "0.3",
  "field.type: number": "0.3",
  "field.type: boolean": "0.3",
  "field.type: choice": "0.3",
  "field.type: list": "0.3",
  "field.type: object": "0.3",
  // Not a place of the text: an activity that runs after another one.
  "path.activity[1]": "0.3",
  "step.command": "0.3",
  "step.parallel": "0.3",
  "step.repeat": "0.3",
  "step.call": "0.3",
  "processes.subprocesses": "0.3",
  "targets.*.commands": "0.3",
  "choose.outputs": "0.3",
  "activity.inputs": "0.3",
  "activity.session": "0.3",
  "activity.exclusive": "0.3",
  "reference: <passo>.result": "0.3",
  "reference: <passo>.delegations.*": "0.3",
  "reference: <passo>.outputs.*": "0.3",
  "reference: inputs.*": "0.3",
  "case.when.value: <passo>.result.*": "0.3",
  "case.when.atLeast": "0.3",
  "case.when.atMost": "0.3",
  "case.when.in": "0.3",
  "show.template": "0.3",

  "sources.*.priority": "0.4",

  "agents.tools[]: askQuestion": "0.5",

  "agents.models[1]": "0.6",
  "profiles.*.provider: openai": "0.6",
  "profiles.*.provider: anthropic": "0.6",
  "profiles.*.provider: opencode-go": "0.6",

  "targets.*.base: null": "0.7",
  "targets.*.implementation: null": "0.7",
  "targets.*.environment: null": "0.7",
  "targets.*.branchPrefix: null": "0.7",
  "targets.*.openPullRequestAs: null": "0.7",
  "targets.*.allowedDestinations: null": "0.7",
  "targets.*.changesWorkflows: null": "0.7",
  "sources.*.admissionLabel: null": "0.7",
  "processes.entries.triage": "0.7",
  "sources.*.triage": "0.7",
  "factory.sourceDefaults.triage": "0.7",
  "factory.triage": "0.7",
  "processes.autoAdmit": "0.7",
  "end.deliver": "0.7",
  "field.type: triage-verdict": "0.7",
  "activity.sandbox: light": "0.7",
  "agents.tools[]: readPublicPage": "0.7",
  "agents.publicPageHosts": "0.7",
  "targets.*.allowedDestinations[]: public-web": "0.7",

  "targets.*.stacking": "0.8",

  "field.type: visual-collection": "0.9",
  "publish.evidence": "0.9",

  "processes.entries.retro": "0.10",
  "processes.limits.retro": "0.10",
  "field.type: retro-report": "0.10",
  "targets.*.retro": "0.10",
  "targets.*.retroPublishesTo": "0.10",
  "sources.*.retroLabel": "0.10",
  "factory.retro": "0.10",

  "sources.*.tracker: jira": "0.11",
  "sources.*.site": "0.11",
  "sources.*.project": "0.11",
  "sources.*.routes": "0.11",
  "sources.*.relations": "0.11",
  "sources.*.retroCardType": "0.11",

  "targets.*.sensitivePaths": "0.12",
  "targets.*.ephemeralEnvironment": "0.12",
  "step.await": "0.12",
  "publish.as": "0.12",
  "publish.requestValidation": "0.12",
  "field.type: validation-verdict": "0.12",
  "field.type: control-assessment": "0.12",
  "reference: <passo>.validationDue": "0.12",
  "reference: <passo>.controlsAffected": "0.12",
  "reference: <passo>.validation.verdict": "0.12",

  "step.integrate": "0.13",
  "targets.*.mergeMethod": "0.13",
  "processes.autoIntegrate": "0.13",

  "processes.entries.judge": "0.14",
};

export type Capabilities = Readonly<Record<string, string>>;

/** `refused`: the path of the whole construction, where nothing else is checked. */
export type Refusal = {
  readonly finding: Finding;
  readonly refused: string;
  readonly at: "key" | "value";
};

/** The keys that say what a step is. */
const stepKinds = ["activity", "publish", "choose", "end"] as const;

/** The first of them that the step has. */
export const kindOf = (step: unknown) =>
  typeof step === "object" && step !== null
    ? stepKinds.find((kind) => Object.hasOwn(step, kind))
    : undefined;

type Spot = { readonly place: string; readonly path: string; readonly value: unknown };
type Child = Spot & { readonly part: string | number };

const stepLists = ["processes.entries.implement", "case.steps", "choose.otherwise.steps"];

/** The place of what is inside another, where it is not only one more name. */
const places: Readonly<Record<string, string>> = {
  "factory.profiles": "profiles.*",
  "factory.targets": "targets.*",
  "factory.sources": "sources.*",
  "activity.result": "field",
  "choose.cases": "case",
  "publish.show": "show",
  "end.show": "show",
};

function placeIn(parent: string, part: string | number, value: unknown): string {
  if (stepLists.includes(parent)) return kindOf(value) ?? "step";
  return places[parent] ?? (typeof part === "number" ? `${parent}[]` : pathOf(parent, part));
}

function inside({ place, path, value }: Spot): Child[] {
  if (typeof value !== "object" || value === null) return [];
  const parts = Array.isArray(value) ? [...value.entries()] : Object.entries(value);
  return parts.map(([part, item]: [string | number, unknown]) => ({
    part,
    place: placeIn(place, part, item),
    path: pathOf(path, part),
    value: item,
  }));
}

/** `build.change.produced` is `<passo>.change.produced`, as the table has it. */
function referenceForm(text: string): string {
  if (text.startsWith("inputs.")) return "inputs.*";
  return text.replace(/^[^.]+/, "<passo>").replace(/\.(result|delegations|outputs)\..+/, ".$1.*");
}

/** The rows that would speak of its value. */
function valueRows(place: string, value: unknown): string[] {
  if (value === null) return [`${place}: null`];
  if (typeof value !== "string" || value === "null") return [];
  const form = referenceForm(value);
  const isReference = /^(publish\.title|publish\.body|show\.value|case\.when\.value)$/.test(place);
  return [
    `${place}: ${value}`,
    ...(isReference ? [`${place}: ${form}`, `reference: ${form}`] : []),
  ];
}

/** These refuse what is around them: the condition, the step, the queue and the source. */
const refusesParent = /^(case\.when\.|step\.|agents\.models|sources\.\*\.tracker)/;

const inherited = "factory.targetDefaults.";

/** The rows that would speak of it: the key first, and then what the value says. */
function rowsOf(parent: Spot, { place, part, value }: Child): string[] {
  // A default has nothing to inherit, so its `null` takes nothing away.
  if (value === null && place.startsWith(inherited)) return [];
  const own = place.replace(inherited, "targets.*.");
  return [typeof part === "number" ? pathOf(parent.place, part) : own, ...valueRows(own, value)];
}

function refusalOf(parent: Spot, child: Child, table: Capabilities): Refusal | null {
  const rows = rowsOf(parent, child);
  const row = rows.find((name) => Object.hasOwn(table, name));
  if (row === undefined) return null;

  const isStep = row.startsWith("step.");
  const isKey = row === rows[0] && !isStep;
  const path = isStep ? parent.path : child.path;
  const name = row.split(": ")[1] ?? row.split(".").at(-1);
  const message = `\`${name}\`, em \`${path}\`, só entra na etapa ${table[row]}.`;
  return {
    finding: errorIn("capability-not-in-release", path, message, "Retire-o desta Definição."),
    refused: refusesParent.test(row) ? parent.path : child.path,
    at: isKey ? "key" : "value",
  };
}

/** What a file uses of a later Release. `place`: `factory`, `agents` or `processes`. */
export function futureIn(spot: Spot, table: Capabilities): Refusal[] {
  const found = inside(spot).map((child) => ({ child, refusal: refusalOf(spot, child, table) }));
  const whole = found.find(({ refusal }) => refusal?.refused === spot.path)?.refusal;
  if (whole) return [whole];
  return found.flatMap(({ child, refusal }) => refusal ?? futureIn(child, table));
}
