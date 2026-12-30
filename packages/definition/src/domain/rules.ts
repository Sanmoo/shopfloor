import type { Finding, Named } from "../api/types.ts";
import { type Capabilities, futureCapabilities } from "./capabilities.ts";
import { checkCitations } from "./citations.ts";
import type { Content, WrittenAgent } from "./content.ts";
import { errorIn, isInside, warningIn } from "./diagnostic.ts";
import { checkLimits } from "./limits.ts";
import { declared } from "./names.ts";
import { followPaths, type Paths, type Visit } from "./paths.ts";
import { checkReferences } from "./references.ts";

/** Every credential that is cited, with its place. */
export const credentialsIn = (content: Content) =>
  (["profiles", "mcpServers"] as const).flatMap((group) =>
    Object.entries(content[group]).flatMap(([name, { credential }]) =>
      credential === null ? [] : { credential, path: `${group}.${name}.credential` },
    ),
  );

/** The credentials that are of the Factory itself. */
const checkCredentials = (content: Content, reserved: readonly string[]): Finding[] =>
  credentialsIn(content)
    .filter(({ credential }) => reserved.includes(credential))
    .map(({ credential, path }) =>
      errorIn(
        "reserved-credential",
        path,
        `\`${credential}\` é da própria Factory, e nenhum agente pode usá-la.`,
        "Use outro nome, com outro arquivo em `credentials/`.",
      ),
    );

type NamedItem = { readonly name: string; readonly key: string; readonly path: string };

/** The ones whose key one before them already has. */
function checkRepeated(
  items: readonly NamedItem[],
  message: (item: NamedItem, first: NamedItem) => string,
): Finding[] {
  const firsts = new Map<string, NamedItem>();
  return items.flatMap((item) => {
    const first = firsts.get(item.key);
    if (first) return errorIn("duplicate-name", item.path, message(item, first), "Deixe um só.");
    firsts.set(item.key, item);
    return [];
  });
}

const checkRepositories = ({ targets }: Content) =>
  checkRepeated(
    Object.entries(targets).map(([name, { repository }]) => ({
      name,
      key: repository.toLowerCase(),
      path: `targets.${name}.repository`,
    })),
    ({ key }, { name }) => `O repositório \`${key}\` já é do alvo \`${name}\`.`,
  );

const checkSources = ({ sources }: Content) =>
  checkRepeated(
    Object.entries(sources).map(([name, { target }]) => ({
      name,
      key: target,
      path: `sources.${name}.target`,
    })),
    ({ key }, { name }) => `O alvo \`${key}\` já tem a fonte \`${name}\`.`,
  );

const nameFields = { agent: "activity", choose: "choose", end: "end" } as const;
const checkStepNames = (visits: readonly Visit[]) =>
  checkRepeated(
    visits.flatMap(({ step, path }) =>
      step.kind === "publish"
        ? []
        : { name: step.name, key: step.name, path: `${path}.${nameFields[step.kind]}` },
    ),
    ({ key }) => `\`${key}\` já é de outro passo.`,
  );

/** What `agent` cannot give to `other`, because it does not have it. */
function excessOf(agent: WrittenAgent, other: WrittenAgent, { mcpServers }: Content): string[] {
  // A name of a server that does not exist is already an error, and correcting it may be enough.
  const areKnown = [agent, other].every(({ mcp }) =>
    Object.keys(mcp).every((server) => declared(mcpServers, server)),
  );
  const missing = [
    ...other.tools
      .filter((tool) => !agent.tools.includes(tool))
      .map((tool) => `a ferramenta \`${tool}\``),
    ...Object.entries(areKnown ? other.mcp : {}).flatMap(([server, tools]) =>
      tools
        .filter((tool) => !declared(agent.mcp, server)?.includes(tool))
        .map((tool) => `a ferramenta \`${tool}\`, do servidor \`${server}\``),
    ),
  ];
  return missing.map((what) => `tem ${what}`);
}

const checkDelegation = (content: Content): Finding[] =>
  Object.entries(content.agents).flatMap(([name, agent]) =>
    agent.delegates.flatMap((delegate, index) => {
      const other = declared(content.agents, delegate);
      if (!other) return [];
      const excess = excessOf(agent, other, content);
      const problems: { why: string; fix: string }[] = [];
      if (excess.length > 0)
        problems.push({
          why: `${excess.join(", ")}, que \`${name}\` não tem`,
          fix: `Dê a \`${name}\` o que falta, ou tire-o de \`${delegate}\`.`,
        });
      if (other.delegates.length > 0)
        problems.push({
          why: "também delega",
          fix: `Tire \`delegates\` de \`${delegate}\`: quem é delegado não delega.`,
        });
      if (problems.length === 0) return [];
      return errorIn(
        "invalid-delegation",
        `agents/${name}.delegates[${index}]`,
        `\`${name}\` não pode delegar a \`${delegate}\`: ${problems.map(({ why }) => why).join("; ")}.`,
        problems.map(({ fix }) => fix).join(" "),
      );
    }),
  );

/** An agent in an activity whose commits nobody takes. */
function checkUnchanging({ step, path }: Visit, agents: Named<WrittenAgent>): Finding[] {
  if (step.kind !== "agent" || step.modifiesChange) return [];
  const { agent: name } = step;
  const tools = declared(agents, name)?.tools ?? [];
  const found: Finding[] = [];
  if (tools.includes("requestPreservation")) {
    const message = `\`${path}.agent\` não aceita este valor: \`${name}\` tem a ferramenta \`requestPreservation\`, e esta atividade não tem \`modifiesChange\`.`;
    const fix = "Ponha `modifiesChange: true`, ou use um agente sem `requestPreservation`.";
    found.push(errorIn("invalid-value", `${path}.agent`, message, fix));
  }
  if (tools.includes("edit") || tools.includes("write")) {
    const message = `\`${name}\` pode alterar arquivos, e esta atividade não tem \`modifiesChange\`: uma alteração versionada interrompe o Trabalho.`;
    const fix = "Ponha `modifiesChange: true`, ou use um agente sem `edit` nem `write`.";
    found.push(warningIn("edit-without-change", `${path}.agent`, message, fix));
  }
  return found;
}

function checkEnds({ leftover, isOpen }: Paths, entry: string): Finding[] {
  const found = leftover.map((path) => {
    const message = "Este passo nunca roda, porque vem depois de um `end`.";
    return errorIn("path-without-end", path, message, "Tire o passo.");
  });
  if (!isOpen) return found;
  const fix = "Acrescente um `end` no fim da lista.";
  return [...found, errorIn("path-without-end", entry, "Um caminho termina sem `end`.", fix)];
}

/** An activity that runs after another one in some path. */
function checkSecondActivities(visits: readonly Visit[], capabilities: Capabilities): Finding[] {
  const stage = capabilities["path.activity[1]"];
  if (stage === undefined) return [];
  return visits
    .filter(({ step, ran }) => step.kind === "agent" && ran && ran.sometimes.size > 0)
    .map(({ path }) => {
      const message = `Outra atividade no mesmo caminho, em \`${path}\`, só entra na etapa ${stage}.`;
      return errorIn("capability-not-in-release", path, message, "Retire-a desta Definição.");
    });
}

/**
 * What is wrong between the files, and between them and the Configuration. What is broken already has its own errors: it is not
 * judged, and citing it is not another error. `reserved`: the references that no agent may cite.
 */
export function checkRules(
  content: Content,
  reserved: readonly string[],
  capabilities: Capabilities = futureCapabilities,
): Finding[] {
  const processes = Object.entries(content.processes).map(([name, process]) => {
    const own = `processes/${name}`;
    const entry = `${own}.entries.implement`;
    return { own, entry, process, paths: followPaths(process.entries.implement, entry) };
  });
  const visits = processes.flatMap(({ paths }) => paths.visits);
  const refused = checkSecondActivities(visits, capabilities);
  const found = [
    ...checkCredentials(content, reserved),
    ...checkRepositories(content),
    ...checkSources(content),
    ...checkDelegation(content),
    ...checkCitations(content, visits),
    ...visits.flatMap((visit) => checkUnchanging(visit, content.agents)),
    ...processes.flatMap(({ own, entry, process, paths }) => [
      ...checkStepNames(paths.visits),
      ...checkReferences(paths.visits),
      ...checkLimits(own, process.limits, paths.visits),
      ...checkEnds(paths, entry),
    ]),
  ];
  // Nothing else is said of what is inside a construction that was refused.
  return [
    ...refused,
    ...found.filter(({ path }) => !refused.some((whole) => isInside(path!, whole.path!))),
  ];
}
