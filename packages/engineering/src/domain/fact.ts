/** `text` is ready to be shown: in Portuguese to the team, and in English to the agent. */
export type Fact = { readonly code: string; readonly text: string };

/** What comes from outside, inside a sentence: one line, and it begins or ends no code. */
export const plain = (text: string) =>
  text
    .replaceAll("`", "")
    .replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .slice(0, 200);
export const quoted = (name: string) => `\`${plain(name)}\``;

export const shortOf = (commit: string) => commit.slice(0, 7);

const longestToldToAgent = 20;
/** Only the first names, and how many there are. */
export type Listed = { readonly total: number; readonly names: readonly string[] };
/** `total`: of the names, when they are only the first ones. */
export function listed(names: readonly string[], total = names.length): string {
  const told = names.slice(0, longestToldToAgent);
  const others = total - told.length;
  return others > 0 ? `${told.join(", ")} and ${others} more` : told.join(", ");
}

export const targetMissing = (branch: string): Fact => ({
  code: "target-missing",
  text: `a branch ${quoted(branch)} não existe`,
});
export const noAccess: Fact = {
  code: "no-access",
  text: "a Factory não tem acesso ao repositório",
};
export const copyFailed: Fact = {
  code: "copy-failed",
  text: "não foi possível copiar o repositório para a Instalação",
};
export const unitEnded: Fact = { code: "unit-ended", text: "o Trabalho terminou" };
export const definitionUnreadable: Fact = {
  code: "definition-unreadable",
  text: "a cópia guardada da Definição deste Trabalho está estragada",
};
export const appliedDefinitionUnreadable: Fact = {
  code: "definition-unreadable",
  text: "a cópia guardada da Definição aplicada está estragada",
};
export const versionDamaged: Fact = {
  code: "version-damaged",
  text: "a versão guardada não está íntegra",
};
export const installationFull: Fact = {
  code: "installation-full",
  text: "a Instalação está sem espaço",
};
export const pathRefused = (commit: string): Fact => ({
  code: "path-refused",
  text: `o Git recusa o nome de um arquivo do commit \`${shortOf(commit)}\``,
});
export const transferFailed: Fact = {
  code: "transfer-failed",
  text: "não foi possível enviar o código ao ambiente",
};
export const workRefused: Fact = {
  code: "work-refused",
  text: "o ambiente recusou os arquivos do código",
};
/** Of a delivery that was not checked, because what it left did not come to the Installation. */
export const sandboxSilent: Fact = { code: "sandbox-silent", text: "o ambiente não responde" };
export const deliveryTooLarge: Fact = {
  code: "delivery-too-large",
  text: "o trabalho do Builder passa de 1 GB",
};
export const deliveryDamaged: Fact = {
  code: "delivery-damaged",
  text: "os commits chegaram do ambiente com defeito",
};
const longestToldToTeam = 5;
/** `names`: the files that Git does not keep, or that nobody can read. None: nothing says why. */
export function emergencyFailed(names: readonly string[]): Fact {
  const told = names.slice(0, longestToldToTeam).map(quoted).join(", ");
  const others = names.length > longestToldToTeam ? " e outros" : "";
  return {
    code: "emergency-commit-failed",
    text: `não foi possível criar o commit de segurança${told && `, por causa de ${told}${others}`}`,
  };
}
export const contentChanged: Fact = {
  code: "content-changed",
  text: "o código mudou numa atividade que só podia ler",
};
export const unrelatedHistory: Fact = {
  code: "unrelated-history",
  text: "o histórico não corresponde ao que foi entregue",
};
/** Of a loss. */
export const sandboxVanished: Fact = { code: "sandbox-vanished", text: "o ambiente sumiu" };
export const lossAccepted: Fact = { code: "discarded", text: "o time aceitou a perda" };
export const stashLost: Fact = { code: "stash-lost", text: "o stash do Builder não foi guardado" };
export const declarationMissing = (path: string): Fact => ({
  code: "declaration-missing",
  text: `a Declaração de ambiente não existe em ${quoted(path)}`,
});

export const superseded: Fact = {
  code: "superseded",
  text: "esta execução ou esta versão não é mais a atual",
};
/** `reason`: a fixed text of who answers for the Work. */
export const notAuthorized = (reason: string): Fact => ({ code: "not-authorized", text: reason });
export const authorizationInconclusive: Fact = {
  code: "authorization-inconclusive",
  text: "a Factory ficou sem conseguir ler o Ticket até as consultas acabarem",
};
export const operatingConditionStopped: Fact = {
  code: "operating-condition",
  text: "a Instalação ficou em parada até as consultas acabarem",
};
export const nothingToPublish: Fact = {
  code: "nothing-to-publish",
  text: "o processo pediu para publicar sem que o código mudasse",
};
export const emergencyInVersion: Fact = {
  code: "emergency-commit",
  text: "a versão tem um commit de segurança que não pode ser publicado",
};
export const otherRepository: Fact = {
  code: "other-repository",
  text: "o repositório não é mais o mesmo",
};
export const severalPullRequests: Fact = {
  code: "several-pull-requests",
  text: "há mais de um PR com a marca deste Trabalho",
};
export const pullRequestClosed: Fact = { code: "pull-request-closed", text: "o PR está fechado" };
export const targetChanged = (branch: string): Fact => ({
  code: "target-changed",
  text: `o destino do PR mudou para ${quoted(branch)}`,
});
export const foreignPullRequest = (number: number): Fact => ({
  code: "foreign-pull-request",
  text: `já há um PR aberto para a branch, o #${number}, que a Factory não criou`,
});
export const noAnswer: Fact = { code: "no-answer", text: "o GitHub não respondeu a tempo" };
export const branchNameTaken: Fact = {
  code: "branch-name-taken",
  text: "já existe uma referência com o nome da branch",
};
export const branchChanged: Fact = {
  code: "branch-changed",
  text: "a branch mudou no GitHub",
};
export const providerRefused: Fact = {
  code: "provider-refused",
  text: "o GitHub recusou o envio",
};
export const workflowChangedHere = (path: string): Fact => ({
  code: "workflow-changed-here",
  text: `esta mudança altera ${quoted(path)}, e o GitHub App não pode escrever workflows`,
});
export const workflowChangedOnTarget = (path: string, target: string): Fact => ({
  code: "workflow-changed-on-target",
  text: `a ${quoted(target)} mudou ${quoted(path)} depois que este Trabalho começou, e o GitHub App não pode escrever workflows`,
});
export const workflowNotAllowed = (path: string): Fact => ({
  code: "workflow-not-allowed",
  text: `esta mudança altera ${quoted(path)}, e este alvo não deixa a Factory alterar workflows`,
});
export const absentAfterSending: Fact = {
  code: "absent-after-sending",
  text: "o GitHub não respondeu, e o efeito não apareceu",
};

const longestList = 10;
/** `text`: a sentence, which may have the path as code. */
type Problem = { readonly path: string; readonly text: string };
export const tooManyFiles: Problem = { path: "", text: "A pasta tem arquivos demais." };
/** One sentence for each, up to a limit. */
export function toldOf(problems: readonly Problem[]): readonly string[] {
  const told = problems
    .slice(0, longestList)
    .map(({ path, text }) => text.replaceAll(`\`${path}\``, () => quoted(path)));
  const others = problems.length - told.length;
  return others > 0 ? [...told, `E mais ${others}.`] : told;
}
export const declarationInvalid = (problems: readonly Problem[]): Fact => ({
  code: "declaration-invalid",
  text: `a Declaração de ambiente é inválida: ${toldOf(problems).join(" ")}`,
});
/** `names`: the folders. */
export function nestedLost({ total, names }: Listed): Fact {
  const told = names.slice(0, longestList).map(quoted);
  const others = total > told.length ? [`mais ${total - told.length}`] : [];
  const all = new Intl.ListFormat("pt-BR").format([...told, ...others]);
  const text =
    total > 1
      ? `os repositórios Git ${all}, dentro do código, não foram guardados`
      : `o repositório Git ${all}, dentro do código, não foi guardado`;
  return { code: "nested-repository", text };
}

/** Why the Factory no longer writes the comment of a pull request. */
export const commentFacts = {
  "comment-refused": "o GitHub recusou a escrita",
  "comment-removed": "o comentário foi apagado",
  "comment-duplicated": "há mais de um comentário da Factory",
  "comment-no-answer": "o GitHub não respondeu a tempo",
} as const;
