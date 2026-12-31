import { tmpdir } from "node:os";
import { join } from "node:path";
import { owner } from "../github-cli.ts";
import { isPublished, publish } from "../proofs.ts";
import type { Part } from "../run-parts.ts";
import { missingFor, proveAll } from "./github-proofs.ts";
import {
  accessOfAccounts,
  branchBelow,
  folderOfPrivateTarget,
  installedRepositories,
  publicWithoutApp,
  pullRequestOutOfReach,
  pushDenied,
} from "./github-proofs/last.ts";
import { mark, privateRepository, publicRepository } from "./github-proofs/restore.ts";
import { samples } from "./github-proofs/samples.ts";

const destination = { issue: 250, title: "## Resultado das últimas provas do GitHub", mark };

const introduction = `
Confere no GitHub de verdade sete respostas que a Factory espera e que só vimos na documentação ou em relatos.
Gasta: nada. E não pede nada a você além do «s» do começo e do fim: nenhuma permissão do App muda.
Cria: uma issue em ${owner}/${publicRepository}, que é público; em ${owner}/${privateRepository}, uma label, três branches
e um PR. Tenta enviar uma quarta branch com um token que só lê: o esperado é o GitHub recusar.
Apaga: tudo o que criou, menos o PR, que o GitHub não apaga e fica fechado. Se um dos dois repositórios está vazio, a
\`main\` que ele ganha também fica. Só mexe no que tem a marca \`${mark}\`, que é também a da parte «Provas do GitHub»: se
aquela parte foi interrompida, esta limpa antes o que ela deixou, e pode pedir que você tire a permissão «Checks». Também
desarquiva ${privateRepository} e religa as Issues dele, se for o caso.
Deve levar uns dois minutos. O pior caso, com o GitHub a responder no fim de cada prazo de 30 segundos, são 45 minutos.
Se for interrompido, com Ctrl+C ou com o terminal fechado, ele apaga do mesmo jeito, e não publica nada: rode de novo. Se a
máquina desligar no meio, se você apertar Ctrl+C duas vezes ou se ele disser «Não consegui», pode sobrar algo: rode de novo
e responda «s» a «Começar?». Ele começa por limpar o que sobrou no GitHub. Nesta máquina pode ficar uma pasta
${join(tmpdir(), mark)}-…, só com arquivos de teste e sem credencial: apague-a, se quiser.
O resultado e as respostas do GitHub vão para a issue ${destination.issue}, que é pública. Antes, ele diz em que pasta está o que vai
publicar, e pergunta.
No resultado, «reprovou» é o GitHub que responde de outro jeito, e a linha diz que parte da Factory muda. «Falhou» é uma
prova que não chegou a responder: rode de novo e, se esta parte já aparece como feita, responda «s» a «Refazer?».
«Não consegui provocar» não pede nada a você.`;

const proofs = [
  installedRepositories,
  publicWithoutApp,
  branchBelow,
  pushDenied,
  folderOfPrivateTarget,
  accessOfAccounts,
  pullRequestOutOfReach,
];

/** The ones that the tests of Engineering and Steering may read. */
const wanted = [
  "engineering/installed-repositories",
  "engineering/repositories-by-name",
  "engineering/branch-below",
  "engineering/push-denied",
  "steering/access-of-the-owner",
  "steering/access-of-nobody",
  "steering/pull-request-out-of-reach",
];

export const lastGithubProofs: Part = {
  name: "Últimas provas do GitHub",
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
    if (rows.some((row) => / \| (reprovou|falhou): /.test(row)))
      throw new Error(`nem toda prova passou: a issue ${destination.issue} diz o que fazer`);
  },
};
