import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gh, owner } from "../github-cli.ts";
import { interruptible, isPublished, type Proof, publish, runProofs } from "../proofs.ts";
import type { Part } from "../run-parts.ts";
import { load } from "../secret-store.ts";
import { confirm } from "../terminal.ts";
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
import { protect, samples } from "./github-proofs/samples.ts";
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
import { createSteps, type Steps } from "./github-proofs/steps.ts";
import { missingRepositories } from "./repositories.ts";

const destination = { issue: 69, title: "## Resultado das provas no GitHub real", mark };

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
  missing: () => missingFor(introduction),
  isDone: () => isPublished(destination),
  run: async () => {
    const { rows, isRestored } = await proveAll(proofs);
    await publish(destination, rows, wanted, samples);
    if (!isRestored)
      throw new Error(
        "nem tudo voltou ao que era, como dito acima: rode de novo e responda «s» a «Refazer?», ou acerte à mão",
      );
  },
};

/** With nothing missing, tells the person what comes and asks for a yes. */
export async function missingFor(introduction: string): Promise<readonly string[]> {
  const missing = [...(await missingRepositories())];
  if (loadApp() === undefined)
    missing.push("a cópia local da chave do App, que a parte «GitHub App» grava");
  if (missing.length > 0) return missing;
  console.log(introduction);
  return (await confirm("Começar?")) ? [] : ["o seu sim"];
}

/** Whatever happens, takes the repositories and the App back to how they were. */
export async function proveAll(
  proofs: readonly ((steps: Steps) => Proof)[],
): Promise<{ rows: readonly string[]; isRestored: boolean }> {
  // Another part of this execution may have kept its own.
  samples.forget();
  const stored = loadApp();
  if (stored === undefined) throw new Error("a cópia local da chave do App sumiu");
  const folder = mkdtempSync(join(tmpdir(), `${mark}-`));
  try {
    return await interruptible(
      "devolvo tudo ao que era. Outro Ctrl+C sai já, sem devolver.",
      async (signal) => {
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
          const steps = createSteps({ app, token: await app.token(), person, local, signal });
          rows = await runProofs(
            proofs.map((create) => create(steps)),
            samples,
            signal,
          );
        } finally {
          console.log("Devolvo tudo ao que era.");
          isRestored = await restore(app, local.git, person);
        }
        return { rows, isRestored };
      },
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
