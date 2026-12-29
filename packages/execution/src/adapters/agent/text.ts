import type { TurnMessage } from "../../application/agent-port.ts";

/** What Pi receives in a turn. `expand`: Pi changes the command of a skill for its content. */
export function textFor(
  message: TurnMessage,
  skills: readonly { readonly name: string }[],
): { readonly text: string; readonly expand: boolean } {
  const text = message.kind === "correct" ? message.text : openingText(message);
  // Only the prompt of the Definition may ask for one.
  const [command, name] = (message.kind === "begin" && /^\/skill:(\S+)\s+/.exec(text)) || [];
  if (command !== undefined && skills.some((skill) => skill.name === name)) {
    // Pi only ends the name at a space.
    return { text: `/skill:${name} ${text.slice(command.length)}`, expand: true };
  }
  // Claude Code would take it as a command of its own.
  return { text: text.trimStart().startsWith("/") ? `Task:\n\n${text}` : text, expand: false };
}

function openingText({ prompt, context }: Extract<TurnMessage, { kind: "begin" }>): string {
  const happened = [
    ...context.recovery.map((fact) => fact.text),
    ...context.unanswered.map(
      ({ tool }) =>
        `${tool} got no answer, and it may have had an effect. Check before you repeat it.`,
    ),
    ...context.interrupted.map(
      ({ agent }) =>
        `The delegation to ${agent} was interrupted. Delegate again if you still need it.`,
    ),
  ];
  const code = context.code.map(
    ({ repository, path, commit }) => `Code of ${repository}: ${path}, at commit ${commit}`,
  );
  const [start, lines] =
    context.kind === "first"
      ? [`${prompt}\n\n---\nThe factory adds:`, [...code, `Inputs: ${context.inputs}`, ...happened]]
      : ["The previous process of this task stopped. Continue from where it was.", happened];
  const text = [start, ...lines.map((line) => `- ${line}`)].join("\n");
  return context.returned === null ? text : `${text}\n\n${context.returned}`;
}
