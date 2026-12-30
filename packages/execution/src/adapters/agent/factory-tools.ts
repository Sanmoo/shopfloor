import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Value } from "../../api/types.ts";
import type { AgentHost, AgentOrder } from "../../application/agent-port.ts";
import type { Field } from "../../domain/process.ts";

export const deliveryTool = "deliverResult";

type Place = {
  readonly host: AgentHost;
  /** Each call that the host began, by the id that Pi gives to it. */
  readonly calls: ReadonlyMap<string, string>;
};
type Result = Pick<AgentOrder, "result" | "hasPullRequest">;

/** The tools that the host attends. */
export function factoryTools({ host, calls }: Place): ToolDefinition[] {
  const ask = (
    tool: "readTracker" | "requestPreservation",
    description: string,
    parameters: ToolDefinition["parameters"],
  ) =>
    defineTool({
      name: tool,
      label: tool,
      description,
      parameters,
      async execute(id, input) {
        // The door begins each call before its tool runs.
        const call = calls.get(id) as string;
        const answer = await host.factoryTool({ call, tool, input: input as Value });
        if (answer.kind === "failed") throw new Error(answer.text);
        return resultOf(answer.text);
      },
    });
  return [
    ask(
      "readTracker",
      "Reads one item of the tracker of this task, with its comments. It does not search. A long item comes in pages: use offset.",
      parametersOf({ reference: { type: "string" }, offset: { type: "integer", minimum: 0 } }, [
        "reference",
      ]),
    ),
    ask(
      "requestPreservation",
      "Saves the commits made so far, in case this task is interrupted.",
      parametersOf({}, []),
    ),
  ];
}

/** Pi checks what the model gives, and answers in the same turn when it is wrong. */
export const deliverResult = (order: Result, deliver: (output: Value) => void): ToolDefinition =>
  defineTool({
    name: deliveryTool,
    label: deliveryTool,
    description:
      "Hands over the result of this task and ends it. Call it alone, when nothing else is running.",
    parameters: resultParameters(order),
    prepareArguments: (given) => asWritten(given, order.result),
    async execute(_, output) {
      deliver(output as Value);
      return { ...resultOf("Received."), terminate: true };
    },
  });

export const resultOf = (text: string) => ({
  content: [{ type: "text" as const, text }],
  details: {},
});

export const parametersOf = (properties: object, required: readonly string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

/** Before it checks, Pi would turn null into the text "null", and a list that came as text into one alert. */
function asWritten(given: unknown, result: AgentOrder["result"]) {
  const output = withoutNulls(JSON.stringify(given));
  for (const [name, { type }] of Object.entries(result)) {
    const value = output[name];
    if (type !== "alerts" || typeof value !== "string") continue;
    try {
      output[name] = withoutNulls(value);
    } catch {
      // It is the text of one alert.
    }
  }
  return output;
}

const withoutNulls = (json: string) => JSON.parse(json, (_, value) => value ?? undefined);

function resultParameters({ result, hasPullRequest }: Result) {
  const fields = Object.entries(result);
  return parametersOf(
    Object.fromEntries(
      fields.map(([name, field]) => [name, { ...typeOf(field), ...noteOf(field, hasPullRequest) }]),
    ),
    fields.filter(([, { presence }]) => presence === "required").map(([name]) => name),
  );
}

const typeOf = (field: Field) =>
  field.type === "text"
    ? { type: "string", minLength: 1, maxLength: field.maxLength }
    : { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } };

/** When a field that is not always required has to come. */
function noteOf({ presence }: Field, hasPullRequest: boolean) {
  if (presence === "noNewVersion") return { description: "Required only if you changed nothing." };
  if (presence === "noPullRequest" && !hasPullRequest) {
    return { description: "Required: there is no pull request yet." };
  }
  return {};
}
