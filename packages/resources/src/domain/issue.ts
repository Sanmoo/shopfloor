import { showInstant } from "@factory/shared/display-time";
import type { Issue, IssueCode } from "../api/resource-attention.ts";
import type { Blocked, Cause } from "./blocked.ts";
import { secondsSince } from "./preparation.ts";
import { reasonOf, type Waiting } from "./reason.ts";
import { isOpen, isUncertain, type Resource } from "./resource.ts";

/** For how long the Factory looks alone before it calls somebody. */
const secondsAlone = 10 * 60;

type Text = Pick<Issue, "message" | "action">;
const checkTheAccount =
  "Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha.";
/** Without a problem with the key. `{id}`: the label with which the provider shows that machine. */
const texts: Readonly<Record<IssueCode, Text>> = {
  "sandbox-cessation-unconfirmed": {
    message: "Uma Sandbox que ninguém mais usa pode continuar ligada, com custo, e segura a Vaga.",
    action:
      "No painel da Lizard, na conta do Provedor {provider}, encerre a Sandbox com `{id}` na etiqueta `resource`. Depois, peça nova verificação.",
  },
  "sandbox-creation-uncertain": {
    message: "Uma Sandbox pode ter sido criada sem a Factory saber. Se existe, tem custo.",
    action:
      "No painel da Lizard, na conta do Provedor {provider}, procure a Sandbox com `{id}` na etiqueta `resource` e, se existir, encerre-a. Depois, peça nova verificação.",
  },
  "sandbox-state-unknown": {
    message: "A Factory não consegue ler a situação de uma Sandbox.",
    action:
      "Não encerre a Sandbox com `{id}` na etiqueta `resource`: pode haver trabalho nela. Veja se o Provedor {provider} está no ar. A Factory confere de novo sozinha; para não esperar, peça nova verificação.",
  },
  "sandbox-creation-blocked": {
    message: "O Provedor {provider} recusa criar Sandboxes, por cota, crédito ou armazenamento.",
    action: checkTheAccount,
  },
  "image-construction-blocked": {
    message: "O Provedor {provider} recusa construir imagens, por cota, crédito ou armazenamento.",
    action: checkTheAccount,
  },
};
type KeyCause = Exclude<Cause, "provider-limit" | "provider-silent">;
const keyActions: Readonly<Record<KeyCause, string>> = {
  "key-missing": "Corrija o arquivo em `credentials/`. A Factory tenta de novo sozinha.",
  "other-account":
    "Volte à chave da conta que a Factory já usava. A Factory tenta de novo sozinha.",
  "key-refused": "Troque o arquivo em `credentials/`. A Factory tenta de novo sozinha.",
};

/** `id`: of the sandbox that it is about, when it is about one. */
function textOf(code: IssueCode, provider: string, waiting: Waiting | null, id = ""): Text {
  switch (waiting) {
    case "key-missing":
    case "other-account":
    case "key-refused":
      return { message: reasonOf(waiting, provider).text, action: keyActions[waiting] };
    case "provider-limit":
    case "provider-silent":
    case "withheld":
    case null: {
      const { message, action } = texts[code];
      const named = (text: string) =>
        text.replace("{provider}", () => provider).replace("{id}", () => id);
      return { message: named(message), action: named(action) };
    }
  }
}

/** What only other modules end. */
export const goesOn = "A Factory continua sozinha. Se demorar, veja `factory problem`.";

const silent = (provider: string): Text => ({
  message: `O Provedor ${provider} não responde.`,
  action: "Veja se ele está fora do ar. A Factory tenta de novo sozinha.",
});

/** What the Factory looks for in the provider, and since when. */
function lookedForIn(resource: Resource): { code: IssueCode; since: string } | null {
  const { ending, looks } = resource;
  if (!isOpen(resource)) return null;
  if (ending) return { code: "sandbox-cessation-unconfirmed", since: ending.looks.since };
  if (looks === null) return null;
  const code = isUncertain(resource) ? "sandbox-creation-uncertain" : "sandbox-state-unknown";
  return { code, since: looks.since };
}

/** What to do while the stop waits for this sandbox: for the first minutes, `factory problem` says nothing of it. */
export function meanwhile(resource: Resource): string {
  const { id, waiting, ending, looks } = resource;
  if (lookedForIn(resource) === null) return goesOn;
  if (waiting && Object.hasOwn(keyActions, waiting)) return keyActions[waiting as KeyCause];
  const next = showInstant((ending?.looks ?? looks)!.nextAt, "UTC");
  // A reading sends nothing: of one that nobody asked to stop yet, it only says that it still runs.
  const how =
    ending?.sendings.length === 0
      ? `Falta mandar encerrar a Sandbox, e a Factory tenta de novo em ${next}.`
      : `A Factory lê o provedor de novo em ${next}. Para ler agora, rode \`factory resource ${id} verify\`.`;
  return `${how} Passados ${secondsAlone / 60} minutos, \`factory problem\` diz o que mais fazer.`;
}

/** What takes too long to be known of one sandbox. */
export function issuesOf(resource: Resource, now: string): readonly Issue[] {
  const { id, request, provider, waiting } = resource;
  const looked = lookedForIn(resource);
  if (looked === null || secondsSince(looked.since, now) < secondsAlone) return [];
  const text = textOf(looked.code, provider, waiting, id);
  return [{ ...looked, ...text, owner: request.owner, target: { type: "resource", id } }];
}

/** Who waits for something of a provider that only the team can solve. */
export type Stuck = { readonly provider: string; readonly blocked: Blocked };

/** One of each provider, with the last cause that was met there. */
export function blockedIssues(
  code: Extract<IssueCode, "sandbox-creation-blocked" | "image-construction-blocked">,
  all: readonly Stuck[],
  now: string,
): readonly Issue[] {
  // The provider may only be slow to answer.
  const due = all.filter(
    ({ blocked: { cause, since } }) =>
      cause !== "provider-silent" || secondsSince(since, now) >= secondsAlone,
  );
  return [...Map.groupBy(due, ({ provider }) => provider)].map(([provider, stuck]) => {
    const inOrder = stuck
      .map(({ blocked }) => blocked)
      .toSorted((one, other) => one.since.localeCompare(other.since));
    const { cause } = inOrder.at(-1)!;
    const { since } = inOrder.find((blocked) => blocked.cause === cause)!;
    const text = cause === "provider-silent" ? silent(provider) : textOf(code, provider, cause);
    return { code, ...text, since, owner: null, target: null };
  });
}
