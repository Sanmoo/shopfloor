import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gh, owner } from "../github-cli.ts";
import { messageOf, type Part } from "../run-parts.ts";
import { load } from "../secret-store.ts";
import { confirm, GaveUp } from "../terminal.ts";
import {
  fakeCredential,
  pullRequestAndComment,
  refusedPushes,
  workflowChangedOnMain,
  workflows,
} from "./github-proofs/engineering.ts";
import { appWith, createRepository } from "./github-proofs/github.ts";
import { cost, newPermission, oneToken } from "./github-proofs/global.ts";
import {
  mark,
  otherRepository,
  privateRepository,
  publicRepository,
  restore,
} from "./github-proofs/restore.ts";
import { clean, commentsWith, isKept, protect } from "./github-proofs/samples.ts";
import {
  accountOfTheApp,
  archived,
  deleted,
  issuesDisabled,
  noAccess,
  ticketsAndSources,
  transferred,
  writesOnTicket,
} from "./github-proofs/steering.ts";
import { createSteps, type Tools } from "./github-proofs/steps.ts";
import { missingRepositories } from "./repositories.ts";

/** Where the result goes. It is public. */
const destination = ["69", "--repo", `${owner}/shopfloor`];
const title = "## Resultado das provas no GitHub real";

const introduction = `
Mexe em ${owner}/${privateRepository}, transfere uma issue para ${owner}/${otherRepository} e tenta enviar uma
credencial falsa a ${owner}/${publicRepository}, que é público. Muda a \`main\` de ${privateRepository} por alguns segundos e
a devolve, com um envio forçado. Leva alguns minutos e, no fim, pede que você dê uma permissão ao App e depois a tire.
Apaga o que cria, menos três coisas: a \`main\` de um repositório vazio, a push protection, que fica ligada em
${publicRepository}, e os PRs, que o GitHub não apaga e ficam fechados.
Se for interrompido, rode de novo: ele começa por limpar o que sobrou.`;

const proofs = [
  oneToken,
  cost,
  pullRequestAndComment,
  workflows,
  fakeCredential,
  refusedPushes,
  ticketsAndSources,
  accountOfTheApp,
  writesOnTicket,
  transferred,
  deleted,
  noAccess,
  // After the ones that send a branch: if `main` did not come back, GitHub could refuse theirs.
  workflowChangedOnMain,
  issuesDisabled,
  archived,
  // The last one: right after it, the person takes back the permission that it asks for.
  newPermission,
];

/** The ones that the tests of Engineering and Steering read. */
const wanted = [
  "pull-request-created",
  "pull-request-exists",
  "comment-created",
  "comment-edited",
  "comment-deleted",
  "comment-missing",
  "push-accepted",
  "push-stale",
  "push-workflows",
  "push-workflow-changed-on-target",
  "push-protection",
  "push-path-taken",
  "graphql-missing-item",
]
  .map((name) => `engineering/${name}`)
  .concat(
    [
      "graphql-missing-identity",
      "comment-created",
      "comments-page",
      "label-removed",
      "label-absent",
      "issue-closed",
      "issue-transferred",
      "issue-deleted",
      "issues-disabled",
      "no-access",
      "archived",
    ].map((name) => `steering/${name}`),
  );

const loadApp = () => load(["ACCEPTANCE_APP_ID", "ACCEPTANCE_APP_PRIVATE_KEY"]);

export const githubProofs: Part = {
  name: "Provas do GitHub",
  writes: [],
  missing: async () => {
    const missing = [...(await missingRepositories())];
    if (loadApp() === undefined)
      missing.push("a cópia local da chave do App, que a parte «GitHub App» grava");
    if (missing.length > 0) return missing;
    console.log(introduction);
    return (await confirm("Começar?")) ? [] : ["o seu sim"];
  },
  isDone: async () =>
    (await gh(["issue", "view", ...destination, "--json", "comments"])).includes(title),
  run: async () => {
    const { rows, isRestored } = await proveAll();
    await publish(reportWith(rows));
    if (!isRestored)
      throw new Error(
        "nem tudo voltou ao que era, como dito acima: rode de novo e responda «s» a «Refazer?», ou acerte à mão",
      );
  },
};

/** Whatever happens, takes the repositories and the App back to how they were. */
async function proveAll(): Promise<{ rows: readonly string[]; isRestored: boolean }> {
  const stored = loadApp();
  if (stored === undefined) throw new Error("a cópia local da chave do App sumiu");
  const interruption = new AbortController();
  const interrupt = (): void => {
    // `npm run` repeats the Ctrl+C that the terminal already sent to everybody.
    if (interruption.signal.aborted) return;
    console.log("\nInterrompido: devolvo tudo ao que era. Outro Ctrl+C sai já, sem devolver.");
    interruption.abort();
    setTimeout(() => process.off("SIGINT", interrupt), 1000).unref();
  };
  const folder = mkdtempSync(join(tmpdir(), `${mark}-`));
  process.on("SIGINT", interrupt);
  try {
    const app = appWith(stored.ACCEPTANCE_APP_ID, stored.ACCEPTANCE_APP_PRIVATE_KEY);
    const local = await createRepository(folder);
    const person = protect((await gh(["auth", "token"])).trim());

    console.log("Limpo o que sobrou de uma execução interrompida.");
    if (!(await restore(app, local.git, person)))
      throw new Error("não consegui limpar tudo, e por isso não comecei as provas");
    let rows: readonly string[];
    let isRestored = false;
    try {
      await local.prepare([privateRepository, publicRepository], person);
      await gh(["label", "create", mark, "--repo", `${owner}/${privateRepository}`]);
      const token = await app.token();
      rows = await prove({ app, token, person, local, signal: interruption.signal });
    } finally {
      console.log("Devolvo tudo ao que era.");
      isRestored = await restore(app, local.git, person);
    }
    if (interruption.signal.aborted) throw new GaveUp();
    return { rows, isRestored };
  } finally {
    process.off("SIGINT", interrupt);
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The rows of the result. One that fails does not prevent the others. */
async function prove(tools: Tools): Promise<readonly string[]> {
  const steps = createSteps(tools);
  const rows: string[] = [];
  for (const create of proofs) {
    if (tools.signal.aborted) throw new GaveUp();
    const proof = create(steps);
    console.log(`- ${proof.name}`);
    let result: string;
    try {
      result = await proof.run();
    } catch (error) {
      if (error instanceof GaveUp || tools.signal.aborted) throw new GaveUp();
      result = `falhou: ${messageOf(error)}`;
    }
    result = clean(result);
    console.log(`  ${result}`);
    rows.push(`| ${[proof.name, result, proof.otherwise].map(cell).join(" | ")} |`);
  }
  return rows;
}

const cell = (text: string): string => text.replaceAll(/\s+/g, " ").replaceAll("|", "\\|");

const reportWith = (rows: readonly string[]): string =>
  [
    title,
    "",
    "| Prova | Resultado | Se contraria a spec |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "| Amostra pedida | |",
    "| --- | --- |",
    ...wanted.map(
      (name) => `| \`${name}\` | ${isKept(name) ? "gravada" : "não consegui provocar"} |`,
    ),
    "",
  ].join("\n");

async function publish(report: string): Promise<void> {
  const comments = commentsWith(report);
  const folder = mkdtempSync(join(tmpdir(), `${mark}-amostras-`));
  for (const [index, comment] of comments.entries())
    writeFileSync(join(folder, `${index + 1}.md`), comment);
  console.log(`
O resultado e as amostras estão em ${folder}. Cada arquivo vira um comentário na issue ${destination[0]}, que é
pública: olhe se há algo que não pode aparecer.`);
  if (!(await confirm(`Publicar ${comments.length} comentários?`)))
    throw new Error(`nada foi publicado, e as amostras continuam em ${folder}`);
  for (const [index, comment] of comments.entries())
    try {
      await gh(["issue", "comment", ...destination, "--body-file", "-"], comment);
    } catch (error) {
      throw new Error(
        `publiquei ${index} de ${comments.length} comentários, e os outros continuam em ${folder}: ${messageOf(error)}`,
      );
    }
  rmSync(folder, { recursive: true });
}
