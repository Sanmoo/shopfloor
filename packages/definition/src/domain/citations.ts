import type { Finding } from "../api/types.ts";
import type { Content } from "./content.ts";
import { errorIn, warningIn } from "./diagnostic.ts";
import type { Visit } from "./paths.ts";

/** What a part of the Definition can cite in another: how the team calls it, and what is around its name, in its path and in its file. */
const kinds = {
  profiles: ["o perfil", "profiles.", ""],
  mcpServers: ["o servidor", "mcpServers.", ""],
  targets: ["o alvo", "targets.", ""],
  agents: ["o agente", "agents/", ".yaml"],
  processes: ["o processo", "processes/", ".yaml"],
  prompts: ["o prompt", "prompts/", ".md"],
  skills: ["a skill", "skills/", "/SKILL.md"],
  environments: ["o ambiente", "environments/", "/"],
} as const;
type Kind = keyof typeof kinds;
type Component = { readonly kind: Kind; readonly name: string };
/** `path`: where it is cited. */
type Citation = Component & { readonly path: string };

const pathOfComponent = ({ kind, name }: Component) => `${kinds[kind][1]}${name}`;

const componentsIn = (content: Content): Component[] =>
  (Object.keys(kinds) as Kind[]).flatMap((kind) => {
    const items = content[kind];
    const names: readonly string[] = Array.isArray(items) ? items : Object.keys(items);
    return names.map((name) => ({ kind, name }));
  });

const cite = (kind: Kind, name: string, path: string): Citation => ({ kind, name, path });
const citeAll = (kind: Kind, names: readonly string[], path: string) =>
  names.map((name, index) => cite(kind, name, `${path}[${index}]`));

function citationsIn({ agents, targets, sources }: Content, visits: readonly Visit[]): Citation[] {
  return [
    ...Object.entries(agents).flatMap(([own, agent]) => [
      ...citeAll("profiles", agent.models, `agents/${own}.models`),
      ...citeAll("skills", agent.skills, `agents/${own}.skills`),
      ...citeAll("agents", agent.delegates, `agents/${own}.delegates`),
      ...Object.keys(agent.mcp).map((name) =>
        cite("mcpServers", name, `agents/${own}.mcp.${name}`),
      ),
      ...(agent.systemPrompt === null
        ? []
        : [cite("prompts", agent.systemPrompt, `agents/${own}.systemPrompt`)]),
    ]),
    ...Object.entries(targets).flatMap(([own, { implementation, environment }]) => [
      cite("processes", implementation, `targets.${own}.implementation`),
      ...(environment.from === "target"
        ? []
        : [cite("environments", environment.name, `targets.${own}.environment.name`)]),
    ]),
    ...Object.entries(sources).map(([own, { target }]) =>
      cite("targets", target, `sources.${own}.target`),
    ),
    ...visits.flatMap(({ step, path }) =>
      step.kind === "agent"
        ? [
            cite("agents", step.agent, `${path}.agent`),
            cite("prompts", step.prompt, `${path}.prompt`),
          ]
        : [],
    ),
  ];
}

/** To allow a server is not to use it. */
const permissionsIn = ({ targets }: Content): Citation[] =>
  Object.entries(targets).flatMap(([own, { allowedDestinations }]) =>
    citeAll("mcpServers", allowedDestinations ?? [], `targets.${own}.allowedDestinations`)
      .filter(({ name }) => name.startsWith("mcp:"))
      .map((citation) => ({ ...citation, name: citation.name.slice("mcp:".length) })),
  );

/** What is cited and does not exist, and what exists and nothing cites. */
export function checkCitations(content: Content, visits: readonly Visit[]): Finding[] {
  const { broken } = content;
  const components = componentsIn(content);
  const existing = new Set([...components.map(pathOfComponent), ...broken]);
  const citations = citationsIn(content, visits);

  const unknown = [...citations, ...permissionsIn(content)]
    .filter((citation) => !existing.has(citation.kind) && !existing.has(pathOfComponent(citation)))
    .map(({ kind, name, path }) => {
      const [called, before, after] = kinds[kind];
      const fix = `Crie \`${before}${name}${after}\` ou corrija o nome.`;
      return errorIn("unknown-reference", path, `Não existe ${called} \`${name}\`.`, fix);
    });
  // Nobody knows what a broken component cites.
  if (broken.size > 0) return unknown;

  const used = new Set(citations.map(pathOfComponent));
  const unused = components
    .filter((component) => component.kind !== "targets" && !used.has(pathOfComponent(component)))
    .map((component) => {
      const message = `Nada nesta Definição usa ${kinds[component.kind][0]} \`${component.name}\`.`;
      return warningIn(
        "unused-component",
        pathOfComponent(component),
        message,
        "Use-o ou retire-o.",
      );
    });
  return [...unknown, ...unused];
}
