import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { Definition, DefinitionVersion, Finding, Target } from "@factory/definition/api/types";
import type { DeclarationCheck } from "@factory/resources/api/declaration-check";
import { showInstant } from "@factory/shared/display-time";
import { quoted, toldOf, tooManyFiles } from "../domain/fact.ts";
import { folder } from "./effective-declaration.ts";
import type {
  CandidateTargets,
  DefinitionFiles,
  FolderRead,
  NotRead,
  WithDeadline,
} from "./ports.ts";

type Named = readonly [name: string, target: Target];
type Looked = Awaited<ReturnType<CandidateTargets["look"]>>;

/** What the Factory writes in a target, by the name that GitHub gives it in the answer and on the page of the App. */
const needed = { contents: "Contents", pull_requests: "Pull requests" };

const errorIn = (
  code: "target-not-usable" | "environment-invalid",
  path: string,
  message: string,
  fix: string,
): Finding => ({ severity: "error", code, path, message, fix, affected: [] });
const notRead = (path: string | null, message: string, fix: string): Finding => ({
  severity: "inconclusive",
  code: "not-read",
  path,
  message,
  fix,
  affected: [],
});

const copyNotRead = notRead(
  null,
  "A cópia guardada desta Definição não pode ser lida.",
  "Confira de novo.",
);

function targetNotRead([name, { repository }]: Named, why: NotRead): Finding {
  const what = `Não foi possível ler ${quoted(repository)}`;
  const say = (message: string, fix: string) => notRead(`targets.${name}.repository`, message, fix);
  switch (why.kind) {
    case "silent":
      return say(`${what}: o GitHub não respondeu a tempo.`, "Tente de novo.");
    case "limited": {
      const until = showInstant(why.retryAt, "UTC");
      return say(
        `${what}: o GitHub limitou as chamadas até ${until}.`,
        "Tente de novo depois dessa hora.",
      );
    }
    case "refused":
      return say(
        `${what}. ${why.reason}`,
        "Corrija o que a mensagem aponta, se for o caso, e tente de novo.",
      );
  }
}

/** What is wrong with the repository itself. The permissions are of the App, and so they are the same in every repository. */
function* inRepository(
  [name, { repository, changesWorkflows }]: Named,
  found: Looked["repositories"][number],
  permissions: Looked["permissions"],
): Iterable<Finding> {
  const path = `targets.${name}.repository`;
  const say = (message: string, fix: string) => errorIn("target-not-usable", path, message, fix);
  if (found.kind === "missing") {
    yield say(
      `A Factory não acha o repositório ${quoted(repository)}.`,
      `Confira o nome no alvo \`${name}\` e instale o GitHub App nele.`,
    );
    return;
  }
  if (found.kind === "found" && found.isArchived)
    yield say(
      `O repositório ${quoted(repository)} está arquivado.`,
      `Desarquive-o, ou retire o alvo \`${name}\`.`,
    );
  if (found.kind === "found" && found.hasApp === false)
    yield say(
      `O GitHub App não está instalado em ${quoted(repository)}, que é público: a Factory o lê, mas não pode escrever nele.`,
      `Instale o GitHub App nele, ou corrija o nome no alvo \`${name}\`.`,
    );
  const lacks = (key: string) => permissions && !/^(write|admin)$/.test(permissions[key] ?? "");
  const lacking = Object.entries(needed).filter(([key]) => lacks(key));
  if (lacking.length > 0) {
    const names = lacking.map(([, title]) => `\`${title}\``).join(" e ");
    yield say(
      `O GitHub App não pode escrever em ${quoted(repository)}: falta ${names}, de escrita.`,
      "Dê a permissão ao App e aceite-a na instalação dele.",
    );
  }
  if (changesWorkflows && lacks("workflows"))
    yield errorIn(
      "target-not-usable",
      `targets.${name}.changesWorkflows`,
      `O GitHub App não pode alterar \`.github/workflows/\` em ${quoted(repository)}: falta \`Workflows\`, de escrita.`,
      `Dê a permissão ao App e aceite-a na instalação dele, ou desligue \`changesWorkflows\` no alvo \`${name}\`.`,
    );
}

/** Whether every target of a Definition serves. Nothing here looks at a unit. */
export function createCandidateValidation(deps: {
  readonly withDeadline: WithDeadline;
  readonly definitionContent: Pick<DefinitionContent, "read">;
  readonly targets: CandidateTargets;
  readonly definitionFiles: DefinitionFiles;
  readonly declarationCheck: DeclarationCheck;
}): CandidateValidation {
  async function inDeclaration(of: Named, path: string, read: FolderRead): Promise<Finding[]> {
    const [name] = of;
    const say = (message: string, fix: string) =>
      errorIn("environment-invalid", `targets.${name}.environment`, message, fix);
    // Many targets may have the environment in the same line of the Definition: only the name tells them apart.
    const fix = `Corrija os arquivos em ${quoted(path)}, o ambiente do alvo \`${name}\`.`;
    const invalid = (problems: Parameters<typeof toldOf>[0]) =>
      toldOf(problems).map((text) => say(text, fix));
    switch (read.kind) {
      case "read":
      case "too-many": {
        const checked = await deps.declarationCheck.check(read);
        if (checked.kind === "invalid") return invalid(checked.problems);
        // Without the contents, nobody knows that it serves, also if Resources comes to accept as many.
        return read.kind === "read" ? [] : invalid([tooManyFiles]);
      }
      case "too-large":
        return invalid([tooManyFiles]);
      case "missing":
        return [
          say(
            `A Declaração de ambiente não existe em ${quoted(path)}.`,
            `Crie a pasta com um \`Dockerfile\`, ou troque \`environment\` no alvo \`${name}\`.`,
          ),
        ];
      case "silent":
      case "limited":
      case "refused":
        return [targetNotRead(of, read)];
    }
  }

  /** The Declaration that the Definition itself has. It does not depend on GitHub. */
  async function inDefinition(version: DefinitionVersion, of: Named): Promise<Finding[]> {
    const { environment } = of[1];
    if (environment.from === "target") return [];
    const from = `environments/${environment.name}`;
    const read = await deps.definitionFiles.read({ version, folder: from });
    return read.kind === "read" ? await inDeclaration(of, `${from}/`, read) : [copyNotRead];
  }

  async function inTarget(
    of: Named,
    found: Looked["repositories"][number],
    permissions: Looked["permissions"],
    signal: AbortSignal,
  ): Promise<Finding[]> {
    const [name, { repository, base, environment }] = of;
    const known = [...inRepository(of, found, permissions)];
    // Without it, GitHub shows neither the branches nor the files. What it did not show may be there.
    if (found.kind === "missing" || (permissions && !permissions["contents"])) return known;
    if (found.kind !== "found") return [...known, targetNotRead(of, found)];
    const { hasApp, hasBranch } = found;
    if (!hasBranch) {
      const noBranch = errorIn(
        "target-not-usable",
        `targets.${name}.base`,
        `A branch ${quoted(base)} não existe em ${quoted(repository)}.`,
        `Crie a branch, ou corrija \`base\` no alvo \`${name}\`.`,
      );
      known.push(noBranch);
    }
    if (typeof hasApp === "object") return [...known, targetNotRead(of, hasApp)];
    if (!hasBranch || environment.from === "definition") return known;
    const from = { name: found.name, branch: base, folder, signal };
    const read = await deps.targets.readFolder(from);
    return [...known, ...(await inDeclaration(of, `${folder}/`, read))];
  }

  async function inGitHub(targets: readonly Named[], signal: AbortSignal): Promise<Finding[]> {
    const asked = targets.map(([, { repository, base }]) => ({ repository, branch: base }));
    const { permissions, repositories } = await deps.targets.look(asked, signal);
    const findings = targets.map((of, index) =>
      inTarget(of, repositories[index]!, permissions, signal),
    );
    return (await Promise.all(findings)).flat();
  }

  async function findingsOf(
    { version, targets }: Definition,
    signal: AbortSignal,
  ): Promise<readonly Finding[]> {
    const all = Object.entries(targets);
    const [remote, ...local] = await Promise.all([
      inGitHub(all, signal),
      ...all.map((of) => inDefinition(version, of)),
    ]);
    // The damaged copy is the same one for every target.
    return [...new Set([...remote, ...local.flat()])];
  }

  async function answerTo(version: DefinitionVersion, signal: AbortSignal) {
    const read = await deps.definitionContent.read({ version });
    return read.kind === "read" ? await findingsOf(read.definition, signal) : [copyNotRead];
  }

  return {
    async validate({ candidate, deadlineAt }) {
      const findings = await deps.withDeadline(deadlineAt, (signal) => answerTo(candidate, signal));
      const severities = findings.map(({ severity }) => severity);
      if (severities.includes("error")) return { kind: "incompatible", findings };
      return {
        kind: severities.includes("inconclusive") ? "inconclusive" : "compatible",
        findings,
      };
    },
  };
}
