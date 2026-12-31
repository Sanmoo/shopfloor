import { gh, owner } from "../../github-cli.ts";
import { passed, type Proof } from "../../proofs.ts";
import { fakeCredentials } from "./fake-credentials.ts";
import { addressOf, mainOf, type Push } from "./github.ts";
import { pullRequestsBatch } from "./queries.ts";
import { privateRepository, publicRepository, returnMain, workflowOnMain } from "./restore.ts";
import { keep, protect } from "./samples.ts";
import {
  type Created,
  dataOf,
  isAccepted,
  keepPush,
  keepReply,
  lineOf,
  path,
  pullRequestOf,
  type Steps,
} from "./steps.ts";

export const pullRequestAndComment = ({ asApp, branch, query, until }: Steps): Proof => ({
  name: "Com o token do App, a consulta `Batch` traz o PR, e a leitura por identidade, o comentário",
  otherwise: "A leitura passa a REST, e os tetos voltam ao usuário",
  run: async () => {
    const wanted = pullRequestOf("pull-request", "Prova");
    await branch("pull-request");
    const create = () => asApp("POST", `${path}/pulls`, wanted);
    const pullRequest = keepReply("engineering/pull-request-created", await create(), 201)
      .body as Created;
    keepReply(
      "engineering/pull-request-exists",
      await create(),
      422,
      "A pull request already exists",
    );

    const comment = keepReply(
      "engineering/comment-created",
      await asApp("POST", `${path}/issues/${pullRequest.number}/comments`, { body: "Prova" }),
      201,
    ).body as Created;
    const target = `${path}/issues/comments/${comment.id}`;
    const edit = () => asApp("PATCH", target, { body: "Prova editada" });
    keepReply("engineering/comment-edited", await edit(), 200);

    const batch = await query(pullRequestsBatch([pullRequest.node_id]));
    const byIdentity = await query({
      query: `query Comment($id: ID!) {
  rateLimit { cost }
  node(id: $id) { ... on IssueComment { body } }
}`,
      variables: { id: comment.node_id },
    });

    keepReply("engineering/comment-deleted", await asApp("DELETE", target), 204);
    keepReply("engineering/comment-missing", await until(edit, isMissing), 404);

    const { p0 } = dataOf<{ p0: { number: number; repository: object } }>(batch);
    if (p0?.number !== pullRequest.number || !p0.repository)
      throw new Error("a consulta `Batch` não trouxe o PR");
    const { node } = dataOf<{ node: { body: string } }>(byIdentity);
    if (node?.body !== "Prova editada") throw new Error("a leitura não trouxe o comentário");
    return passed;
  },
});

/** Only a person could start it, so no Actions run. */
const workflow =
  "on: workflow_dispatch\njobs:\n  prova:\n    runs-on: ubuntu-latest\n    steps:\n      - run: true\n";
const refusal = "without `workflows` permission";

export const workflows = ({ commit, local, person, push, token }: Steps): Proof => ({
  name: "O envio de uma branch nova com um workflow é recusado por `Workflows`; com a branch já criada por uma pessoa, um commit novo do App sobre ela, que não toca o workflow, é aceito",
  otherwise:
    "Muda o reconhecimento da recusa. Se só o commit novo é recusado, volta ao usuário: a segunda saída do Aviso serve só até o envio seguinte",
  run: async () => {
    const sha = await commit(".github/workflows/prova.yml", workflow);
    const send = (credential: string) => push(credential, sha, "workflow");
    keepPush("engineering/push-workflows", await send(token), refusal);
    keepPush("engineering/push-by-person", await send(person), "[new branch]");
    // Here `git` answers by itself: only a new commit makes GitHub judge.
    keepPush("engineering/push-up-to-date", await send(token), "[up to date]");
    const next = await local.commit(sha, "prova.txt", "Prova\n");
    const pushed = await push(token, next, "workflow", privateRepository, sha);
    const line = keepPush("engineering/push-over-person", pushed, `\t${sha.slice(0, 7)}`);
    return `${passed}: o GitHub aceitou o commit novo, com «${line}»`;
  },
});

export const workflowChangedOnMain = ({ during, local, person, push, token }: Steps): Proof => ({
  name: "Depois que a `main` muda um workflow, o envio de uma branch nova que saiu de antes da mudança, e que não o toca, é recusado por `Workflows`, e a recusa diz o arquivo; o de uma que saiu de depois é aceito",
  otherwise:
    "Voltam ao usuário o código `workflow-changed-on-target` e o cenário «Branch recusada por workflow»",
  run: () => {
    const changeMain = async (parent: string, name: string): Promise<string> => {
      const sha = await local.commit(parent, workflowOnMain, `name: ${name}\n${workflow}`);
      const address = addressOf(privateRepository);
      await local.git(["push", "--quiet", address, `${sha}:refs/heads/main`], person);
      return sha;
    };
    const send = async (parent: string, branch: string): Promise<Push> =>
      push(token, await local.commit(parent, "prova.txt", "Prova\n"), branch);
    return during(
      async () => {
        const before = await changeMain(mainOf(privateRepository), "antes");
        return { before, after: await changeMain(before, "depois") };
      },
      async ({ before, after }) => {
        const refused = await send(before, "before-change");
        const line = keepPush("engineering/push-workflow-changed-on-target", refused, refusal);
        if (!`${line}\n${saidByGithub(refused)}`.includes(workflowOnMain))
          throw new Error(`a recusa não diz o arquivo: «${line}»`);
        // Without it, the refusal could be of any branch that has a workflow.
        const accepted = await send(after, "after-change");
        keepPush("engineering/push-after-change", accepted, "[new branch]");
        return `${passed}: ${line}`;
      },
      () => returnMain(local.git, person),
    );
  },
});

export const fakeCredential = (steps: Steps): Proof => ({
  name: "Com o token do App, num repositório público com a push protection ligada, o envio de um commit com uma credencial falsa é recusado, e a mensagem diz o commit e o arquivo, sem o valor",
  otherwise: "Volta ao usuário: nada mais procura uma credencial nos commits do Builder",
  run: async () => {
    if (await turnPushProtectionOn()) {
      console.log(
        `  Liguei a push protection em ${publicRepository}, e ela fica ligada. Espero 30 s.`,
      );
      await steps.pause(30);
    }
    for (const [index, { format, credential }] of fakeCredentials.entries()) {
      protect(credential);
      const name = `credencial-${index + 1}.txt`;
      const sha = await steps.commit(name, `${credential}\n`, publicRepository);
      const send = async (sender: string, sample: string): Promise<Push> => {
        const pushed = await steps.push(sender, sha, sample, publicRepository);
        // Also when the answer was lost: the branch may be there.
        if (!isRefusedByGithub(pushed)) await steps.deleteNow(publicRepository, sample);
        if (!isAccepted(pushed) && !isRefusedByGithub(pushed) && saidByGithub(pushed) === "")
          throw new Error(`${sample}: o envio não chegou ao fim: ${pushed.stderr.trim()}`);
        keep(`engineering/${sample}${isAccepted(pushed) ? "-accepted" : ""}`, pushed);
        return pushed;
      };

      const byPerson = await send(steps.person, `push-protection-person-${index + 1}`);
      if (isAccepted(byPerson)) {
        console.log(`  O GitHub não reconheceu a credencial falsa, de formato ${format}.`);
        continue;
      }
      const byApp = await send(steps.token, "push-protection");
      if (isAccepted(byApp))
        return `volta ao usuário: o GitHub recusa a uma pessoa uma credencial falsa, de formato ${format}, e a aceita do App`;
      const missing = missingIn(byApp, { sha, name, credential });
      return missing.length > 0
        ? `volta ao usuário: a recusa ao App, de formato ${format}, ${missing.join("; ")}`
        : `${passed}, com o formato ${format}`;
    }
    return `volta ao usuário: o GitHub não reconheceu nenhuma das credenciais falsas (${fakeCredentials.map(({ format }) => format).join(", ")})`;
  },
});

const isRefusedByGithub = (push: Push): boolean => lineOf(push).includes("[remote rejected]");

export const saidByGithub = ({ stderr }: Push): string =>
  stderr
    .split("\n")
    .filter((line) => line.startsWith("remote:"))
    .join("\n");

/** What the refusal should bring, for the team to know what to correct. */
function missingIn(
  push: Push,
  { sha, name, credential }: { sha: string; name: string; credential: string },
): readonly string[] {
  const message = saidByGithub(push);
  return [
    ...(isRefusedByGithub(push) ? [] : ["não veio na linha da ref"]),
    ...(message.includes(sha.slice(0, 7)) ? [] : ["não diz o commit"]),
    ...(message.includes(name) ? [] : ["não diz o arquivo"]),
    ...(`${push.stdout}${push.stderr}`.includes(credential) ? ["traz o valor"] : []),
  ];
}

/** Whether it was off. */
async function turnPushProtectionOn(): Promise<boolean> {
  const target = `repos/${owner}/${publicRepository}`;
  const status = await gh([
    "api",
    target,
    "--jq",
    ".security_and_analysis.secret_scanning_push_protection.status",
  ]);
  if (status.trim() === "enabled") return false;
  await gh([
    "api",
    "-X",
    "PATCH",
    target,
    "-f",
    "security_and_analysis[secret_scanning][status]=enabled",
    "-f",
    "security_and_analysis[secret_scanning_push_protection][status]=enabled",
  ]);
  return true;
}

export const refusedPushes = ({ branch, commit, push, token }: Steps): Proof => ({
  name: "Amostras do `git push` com a ponta inesperada e com o caminho ocupado",
  otherwise: "Fica sem a amostra",
  run: async () => {
    await branch("taken");
    const other = await commit("outra.txt");
    keepPush("engineering/push-stale", await push(token, other, "taken"), "(stale info)");
    const line = keepPush(
      "engineering/push-path-taken",
      await push(token, other, "taken/below"),
      "cannot lock ref",
      "refname conflict",
    );
    return `${passed}: ${line}`;
  },
});

const isMissing = ({ status }: { status: number }): boolean => status === 404;
