import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Issue, IssueCode, ResourceAttention } from "../src/api/resource-attention.ts";
import type { ReasonCode } from "../src/api/types.ts";

type Listed = Awaited<ReturnType<ResourceAttention["list"]>>;
export type KeyProblem = Extract<ReasonCode, "key-missing" | "other-account" | "key-refused">;
type Text = Pick<Issue, "message" | "action">;

/** `{id}`: of the sandbox. */
const texts: Readonly<Record<IssueCode, Text>> = {
  "sandbox-cessation-unconfirmed": {
    message: "Uma Sandbox que ninguém mais usa pode continuar ligada, com custo, e segura a Vaga.",
    action:
      "No painel da Lizard, na conta do Provedor main, encerre a Sandbox com `{id}` na etiqueta `resource`. Depois, peça nova verificação.",
  },
  "sandbox-creation-uncertain": {
    message: "Uma Sandbox pode ter sido criada sem a Factory saber. Se existe, tem custo.",
    action:
      "No painel da Lizard, na conta do Provedor main, procure a Sandbox com `{id}` na etiqueta `resource` e, se existir, encerre-a. Depois, peça nova verificação.",
  },
  "sandbox-state-unknown": {
    message: "A Factory não consegue ler a situação de uma Sandbox.",
    action:
      "Não encerre a Sandbox com `{id}` na etiqueta `resource`: pode haver trabalho nela. Veja se o Provedor main está no ar. A Factory confere de novo sozinha; para não esperar, peça nova verificação.",
  },
  "sandbox-creation-blocked": {
    message: "O Provedor main recusa criar Sandboxes, por cota, crédito ou armazenamento.",
    action:
      "Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha.",
  },
  "image-construction-blocked": {
    message: "O Provedor main recusa construir imagens, por cota, crédito ou armazenamento.",
    action:
      "Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha.",
  },
};
/** Whatever it is about. */
const otherTexts: Readonly<Record<KeyProblem | "provider-silent", Text>> = {
  "key-missing": {
    message: "O arquivo da chave do Provedor main falta ou não é privado.",
    action: "Corrija o arquivo em `credentials/`. A Factory tenta de novo sozinha.",
  },
  "other-account": {
    message: "A chave do Provedor main é de outra conta.",
    action: "Volte à chave da conta que a Factory já usava. A Factory tenta de novo sozinha.",
  },
  "key-refused": {
    message: "O Provedor main recusou a chave.",
    action: "Troque o arquivo em `credentials/`. A Factory tenta de novo sozinha.",
  },
  "provider-silent": {
    message: "O Provedor main não responde.",
    action: "Veja se ele está fora do ar. A Factory tenta de novo sozinha.",
  },
};
const looked = [
  "sandbox-cessation-unconfirmed",
  "sandbox-creation-uncertain",
  "sandbox-state-unknown",
] as const;
const blocked = ["sandbox-creation-blocked", "image-construction-blocked"] as const;
const problems = ["key-missing", "other-account", "key-refused"] as const;

/** W1 has the only slot, in the provider `main`. It is 10:00:00 of 2026-12-28. */
export type ResourceAttentionSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ResourceAttention>;
  /** From now on this is so, and nothing solves it. Gives back the sandbox, or null when the provider refuses to create for lack of room. */
  begin: (code: IssueCode) => Promise<string | null>;
  /** The key has this problem from now on, and the provider answers. */
  spoilKey: (problem: KeyProblem) => void;
  /** The provider does not answer from now on. */
  silence: () => void;
  /** The provider and the key work again, and what is asked of them has an effect. */
  mend: () => void;
  /** The clock moves, and everything that becomes due meanwhile is done. */
  pass: (seconds: number) => Promise<void>;
};

/** What is listed, all of W1. `text`: when it is not the one of the code. */
export const issueOf = (
  code: IssueCode,
  resource: string | null,
  since: string,
  problem: keyof typeof otherTexts | null = null,
): Issue => ({
  code,
  owner: resource === null ? null : { type: "work", unit: "W1" },
  ...(problem === null
    ? { ...texts[code], action: texts[code].action.replace("{id}", resource ?? "") }
    : otherTexts[problem]),
  since: `2026-12-28T${since}.000Z`,
  target: resource === null ? null : { type: "resource", id: resource },
});

async function listed(attention: ResourceAttention, issues: readonly Issue[]): Promise<Listed> {
  const answer = await attention.list();
  assert.deepEqual(answer, { kind: "read", issues });
  return answer;
}

/** The Factory looks alone during 10 minutes, and calls somebody after them. */
const looksFor = (code: IssueCode) => async (setup: ResourceAttentionSetup) => {
  const { open, begin, pass, mend } = setup;
  const resource = await begin(code);
  let attention = await open();
  await pass(599);
  await listed(attention, []);
  await pass(1);
  const issue = issueOf(code, resource, "10:00:00");
  await listed(attention, [issue]);
  await pass(300);
  attention = await open();
  const answer = await listed(attention, [issue]);
  mend();
  await pass(2 * 3600);
  await listed(attention, []);
  return answer;
};
const looksWith =
  (code: IssueCode, problem: KeyProblem) => async (setup: ResourceAttentionSetup) => {
    const { open, begin, pass, spoilKey, mend } = setup;
    const resource = await begin(code);
    const attention = await open();
    spoilKey(problem);
    await pass(599);
    await listed(attention, []);
    await pass(1);
    const answer = await listed(attention, [issueOf(code, resource, "10:00:00", problem)]);
    mend();
    await pass(2 * 3600);
    await listed(attention, []);
    return answer;
  };
/** At once, and the same through all the tries. */
const isBlocked = (code: IssueCode) => async (setup: ResourceAttentionSetup) => {
  const { open, begin, pass, mend } = setup;
  await begin(code);
  let attention = await open();
  await pass(0);
  const issue = issueOf(code, null, "10:00:00");
  await listed(attention, [issue]);
  for (let minutes = 0; minutes < 3; minutes += 1) {
    await pass(60);
    await listed(attention, [issue]);
  }
  attention = await open();
  const answer = await listed(attention, [issue]);
  mend();
  await pass(61);
  await listed(attention, []);
  return answer;
};
const isBlockedWith =
  (code: IssueCode, problem: KeyProblem) => async (setup: ResourceAttentionSetup) => {
    const { open, begin, pass, spoilKey, mend } = setup;
    const attention = await open();
    await begin(code);
    await pass(0);
    await listed(attention, [issueOf(code, null, "10:00:00")]);
    // Another cause is another issue.
    spoilKey(problem);
    await pass(60);
    const answer = await listed(attention, [issueOf(code, null, "10:01:00", problem)]);
    mend();
    await pass(61);
    await listed(attention, []);
    return answer;
  };
/** It may only be slow to answer, and nobody is called for that. */
const isSilent = (code: IssueCode) => async (setup: ResourceAttentionSetup) => {
  const { open, begin, silence, pass, mend } = setup;
  const attention = await open();
  silence();
  await begin(code);
  await pass(599);
  await listed(attention, []);
  await pass(1);
  const answer = await listed(attention, [issueOf(code, null, "10:00:00", "provider-silent")]);
  mend();
  await pass(61);
  await listed(attention, []);
  return answer;
};

type Case = (setup: ResourceAttentionSetup) => Promise<Listed>;
const withKey = (
  codes: readonly IssueCode[],
  caseOf: (code: IssueCode, problem: KeyProblem) => Case,
): Record<string, Case> =>
  Object.fromEntries(
    codes.flatMap((code) =>
      problems.map((problem) => [`${code}, because of ${problem}`, caseOf(code, problem)]),
    ),
  );

export const resourceAttentionContractTests = contractTests<
  ResourceAttention,
  ResourceAttentionSetup
>("resource-attention", "provided", {
  list: {
    read: {
      "there is nothing to solve": async ({ open }) => await listed(await open(), []),
      ...Object.fromEntries(looked.map((code) => [code, looksFor(code)])),
      ...Object.fromEntries(blocked.map((code) => [code, isBlocked(code)])),
      ...Object.fromEntries(
        blocked.map((code) => [`${code}, because the provider is silent`, isSilent(code)]),
      ),
      ...withKey(looked, looksWith),
      ...withKey(blocked, isBlockedWith),
    },
  },
});

/** `kept`: what it lists from now on. */
export function resourceAttentionStandIn(): ResourceAttention & { kept: readonly Issue[] } {
  return {
    kept: [],
    async list() {
      return { kind: "read", issues: this.kept };
    },
  };
}
