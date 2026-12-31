import { gh, owner } from "../../github-cli.ts";
import { messageOf } from "../../run-parts.ts";
import { ask, GaveUp, openPage } from "../../terminal.ts";
import { addressOf, type App, type Git } from "./github.ts";
import { clean } from "./samples.ts";

/** By it the next execution finds what an interrupted one left: the label, the branches and the issues have it. */
export const mark = "github-proofs";

export const privateRepository = "shopfloor-proofs";
export const publicRepository = "shopfloor-acceptance";
/** Where a transferred issue goes. */
export const otherRepository = "shopfloor-acceptance-definition";

/** Only the commits with which a proof changes `main` have it. */
export const workflowOnMain = `.github/workflows/${mark}.yml`;

export const appsPage = "https://github.com/settings/apps";

const withdrawing = `
Tire do App a permissão «Checks»: o aceite só aceita o App com as permissões exatas.
1. Settings > Developer settings > GitHub Apps > «Edit», ao lado do App, > «Permissions & events».
2. Em «Repository permissions», mude «Checks» para «No access» e salve, no fim da página.`;

const change = (setting: string): Promise<string> =>
  gh(["api", "-X", "PATCH", `repos/${owner}/${privateRepository}`, "-F", setting]);
export const archive = () => change("archived=true");
export const unarchive = () => change("archived=false");
export const disableIssues = () => change("has_issues=false");
export const enableIssues = () => change("has_issues=true");

/**
 * Takes the repositories and the App back to how they were, with what this execution or another one left. Tries
 * everything, says what it could not do, and never throws.
 */
export async function restore(app: App, git: Git, person: string): Promise<boolean> {
  let isWhole = true;
  const steps: readonly (readonly [string, () => Promise<unknown>])[] = [
    [`desarquivar ${privateRepository}`, unarchive],
    [`religar as Issues de ${privateRepository}`, enableIssues],
    [`devolver a \`main\` de ${privateRepository}`, () => returnMain(git, person)],
    ["fechar os PRs", closePullRequests],
    ...[privateRepository, publicRepository].map(
      (name) =>
        [`apagar as branches de ${name}`, () => deleteOurBranches(git, person, name)] as const,
    ),
    ...[privateRepository, otherRepository, publicRepository].map(
      (name) => [`apagar as issues de ${name}`, () => deleteIssues(name)] as const,
    ),
    ["apagar a label", deleteLabel],
    ["tirar a permissão «Checks»", () => withdrawChecks(app)],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      isWhole = false;
      const reason = error instanceof GaveUp ? "você saiu" : clean(messageOf(error));
      console.log(`Não consegui ${name}: ${reason}`);
    }
  }
  return isWhole;
}

/** Finds in the history the commits to take out: it also serves for those of an interrupted execution. */
export async function returnMain(git: Git, person: string): Promise<void> {
  const address = addressOf(privateRepository);
  const main = "refs/heads/main";
  const [tip] = (await git(["ls-remote", address, main], person)).split("\t");
  if (!tip) return;
  await git(["fetch", "--quiet", address, main], person);
  const ours = (await git(["rev-list", tip, "--", workflowOnMain])).split("\n");
  if (ours[0] === "") return;
  if (ours[0] !== tip) throw new Error("há commits de outra pessoa sobre os do roteiro");
  const back = `${ours.at(-1)}^:${main}`;
  await git(["push", "--quiet", `--force-with-lease=${main}:${tip}`, address, back], person);
}

export async function deleteBranches(
  git: Git,
  person: string,
  repository: string,
  refs: readonly string[],
): Promise<void> {
  if (refs.length > 0)
    await git(["push", "--quiet", addressOf(repository), "--delete", ...refs], person);
}

async function deleteOurBranches(git: Git, person: string, repository: string): Promise<void> {
  const refs = await git(["ls-remote", addressOf(repository), `refs/heads/${mark}/*`], person);
  await deleteBranches(git, person, repository, refs.match(/refs\/heads\/\S+/g) ?? []);
}

async function closePullRequests(): Promise<void> {
  const open = await list<{ number: number; headRefName: string }>("pr", privateRepository, [
    "number",
    "headRefName",
  ]);
  for (const { number, headRefName } of open)
    if (headRefName.startsWith(`${mark}/`))
      await gh(["pr", "close", String(number), "--repo", `${owner}/${privateRepository}`]);
}

async function deleteIssues(repository: string): Promise<void> {
  const issues = await list<{ number: number; title: string }>(
    "issue",
    repository,
    ["number", "title"],
    ["--state", "all"],
  );
  for (const { number, title } of issues)
    if (title.startsWith(`${mark}: `))
      await gh(["issue", "delete", String(number), "--repo", `${owner}/${repository}`, "--yes"]);
}

async function deleteLabel(): Promise<void> {
  const labels = await list<{ name: string }>("label", privateRepository, ["name"]);
  if (labels.some(({ name }) => name === mark))
    await gh(["label", "delete", mark, "--repo", `${owner}/${privateRepository}`, "--yes"]);
}

async function list<Item>(
  kind: "pr" | "issue" | "label",
  repository: string,
  fields: readonly string[],
  more: readonly string[] = [],
): Promise<readonly Item[]> {
  return JSON.parse(
    await gh([
      kind,
      "list",
      "--repo",
      `${owner}/${repository}`,
      "--limit",
      "1000",
      "--json",
      fields.join(","),
      ...more,
    ]),
  ) as readonly Item[];
}

async function withdrawChecks(app: App): Promise<void> {
  const isThere = async (): Promise<boolean> => {
    const { asked, granted } = await app.permissions();
    return "checks" in asked || "checks" in granted;
  };
  while (await isThere()) {
    openPage(appsPage);
    console.log(withdrawing);
    await ask("Enter quando tiver tirado");
  }
}
