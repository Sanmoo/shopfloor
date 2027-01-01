import type { Form } from "../commands/command.ts";
import type { Risk, ShownItem, Spent, StopCause, StopCode } from "../work/run.ts";
import { type AgentText, alertsOf, harmless } from "./agent.ts";
import { commandLine } from "./command.ts";
import { amounts, cent, inOneLine, listed, quoted, thirdParty, usedOf } from "./parts.ts";

/** The ones of a stop. */
export type OfStop =
  | "attempts-exhausted"
  | "activity-failed"
  | "profiles-exhausted"
  | "activity-limit"
  | "access-blocked"
  | "environment-failed"
  | "checkout-blocked"
  | "process-stuck"
  | "internal-failure"
  | "publish-blocked"
  | "publish-uncertain";

/** What a notice says, with the facts of its text. */
export type NoticeFacts =
  | {
      readonly code: OfStop;
      /** The activity. null: the whole run. */
      readonly step: string | null;
      /** The one that it speaks of. */
      readonly cause: StopCause;
      /** Of every cause of the same stop. */
      readonly causes: readonly StopCode[];
      /** The branch of the Work, and the last commit of its last version. null: there is none yet. */
      readonly branch: string | null;
      readonly tip: string | null;
    }
  /** `of`: what cannot be read. */
  | { readonly code: "records-unreadable"; readonly of: "request" | "definition" }
  /** `episode`: null when nobody can accept the loss while the Work goes on. */
  | { readonly code: "progress-at-risk"; readonly episode: string | null; readonly risk: Risk }
  | {
      readonly code: "work-limit";
      readonly spent: Spent;
      readonly limits: { readonly minutes: number; readonly costMicroUsd: number };
    }
  | {
      readonly code: "needs-intervention";
      readonly why: "unchanged" | "asked" | "unpublished";
      readonly show: readonly ShownItem[];
    }
  | {
      readonly code: "integrated-elsewhere";
      readonly pullRequest: number;
      readonly branch: string;
    }
  | { readonly code: "integration-undetermined"; readonly pullRequest: number }
  /** Nobody knows whether the pull request of a Work that has to end was merged. */
  | { readonly code: "integration-unread" };
export type NoticeCode = NoticeFacts["code"];

/** What the texts take from the ticket and from what the entry fixed. `number`: 1, of `a1`. */
export type Place = {
  readonly number: number;
  /** The reference of the ticket, as it is now. */
  readonly ticket: string;
  readonly cycle: number;
  readonly label: string;
  readonly base: string;
  /** Of the Definition that the Work is bound to. */
  readonly commit: string;
  readonly environment:
    | { readonly from: "target" }
    | { readonly from: "definition"; readonly name: string };
};

type NoticeForm = Form extends infer One
  ? One extends `aN ${infer Rest}`
    ? Exclude<Rest, `${string}<código>`>
    : never
  : never;
/** A command that the notice accepts. `before`: what the line says before it. */
type Act = { readonly before?: string; readonly form: NoticeForm; readonly does: string };
type Who = "ticket" | "repository" | "installation";
type Outside = { readonly from: string; readonly text: string } | null;
type Said = {
  readonly title: string;
  readonly what: string;
  readonly who: Who;
  /** One line for each thing that the team may do. */
  readonly exits: readonly (string | Act)[];
  /** What a program or a service of others wrote, and what it is. */
  readonly outside?: Outside;
  readonly agent?: readonly AgentText[];
};

export const people: Record<Who, string> = {
  ticket: "quem cuida deste Ticket",
  repository: "quem cuida do repositório no GitHub",
  installation: "quem administra a Instalação da Factory",
};

const restartWith = (label: string): string =>
  `retire a label ${quoted(label)}, espere o comentário de cancelamento e ponha-a de novo`;
const restartFixed = (label: string): string =>
  `Corrija o processo na Definição e a aplique. Depois, ${restartWith(label)}.`;
const alone = "A Factory confere de novo sozinha.";
const then = (first: string): string => `${first} Depois, `;

/** Of a fact, which is ready to be shown: inside a sentence, and as one. Names of others may be in it. */
const clauseOf = ({ text }: { readonly text: string }): string => {
  const one = harmless(inOneLine(text)).replace(/\.$/, "");
  return one.slice(0, 1).toLowerCase() + one.slice(1);
};
const sentence = (clause: string): string =>
  `${clause.slice(0, 1).toUpperCase()}${clause.slice(1)}.`;

/** In a list, or in a sentence. */
const countOf = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

type StopFacts = Extract<NoticeFacts, { readonly step: unknown }>;
type Details<Kind> = Extract<NonNullable<StopCause["details"]>, { readonly kind: Kind }>;

const activityOf = ({ step, cause }: StopFacts): string =>
  cause.details?.kind === "native" ? "«publicar o PR»" : quoted(step!);
const messageOf = ({ cause: { details } }: StopFacts): Outside =>
  details?.kind === "native" && details.details?.kind === "message"
    ? { from: "O que o GitHub respondeu", text: details.details.message }
    : null;

const refusedCode = new Set(["content-changed", "unrelated-history"]);
const failureOf = ({ fact }: StopCause): string =>
  refusedCode.has(fact.code)
    ? `${clauseOf(fact)}; esse código fica guardado e não será aproveitado`
    : clauseOf(fact);

type Limits = { readonly minutes: number | null; readonly costMicroUsd: number | null };
/** `whose` and `its`: of what has the limits, and when it is spoken of again. */
function limitSaid(
  spent: Spent,
  { minutes, costMicroUsd }: Limits,
  isReached: { readonly minutes: boolean; readonly cost: boolean },
  [whose, its]: readonly [string, string],
): Pick<Said, "what" | "exits"> & { readonly name: string } {
  const used = usedOf(spent);
  const { show, unit } = amounts.minutes;
  const dollars = amounts.cost.show;
  const time =
    minutes === null
      ? `${used.minutes}${unit(used.minutes)}`
      : `${used.minutes} de ${minutes}${unit(minutes)}`;
  const money =
    costMicroUsd === null
      ? dollars(used.cost)
      : `${dollars(used.cost)} de ${dollars(costMicroUsd)}`;
  const { unknownMessages: unknown } = spent;
  const unpriced = unknown
    ? ` ${countOf(unknown, "mensagem tem", "mensagens têm")} custo desconhecido.`
    : "";
  const ofTime = `em minutos, maior que ${show(used.minutes)}`;
  const ofMoney = `em dólares, maior que ${dollars(used.cost).slice("US$ ".length)}`;
  const raised = (ofWhat: string) =>
    `aumenta o limite ${whose} e continua. O número é o novo limite total ${its}, ${ofWhat}.`;
  const act: Act =
    isReached.minutes && isReached.cost
      ? {
          form: "resume minutes <n> cost <n>",
          does: `aumenta os dois limites ${whose} e continua. Os números são os novos limites totais ${its}: o primeiro, ${ofTime}; o segundo, ${ofMoney}.`,
        }
      : isReached.cost
        ? { form: "resume cost <n>", does: raised(ofMoney) }
        : { form: "resume minutes <n>", does: raised(ofTime) };
  const names = [
    ...(isReached.minutes ? [amounts.minutes.name] : []),
    ...(isReached.cost ? [amounts.cost.name] : []),
  ];
  return {
    name: names.join(" e de "),
    what: `Usou ${time}, e ${money}.${unpriced}`,
    exits: [act],
  };
}

function activityLimit(facts: StopFacts): Said {
  const { cause, causes } = facts;
  const { spent, limits } = cause as StopCause & { spent: Spent; limits: Limits };
  const { minutes, costMicroUsd } = limits;
  // An activity that ran out of time may have run out of money with its last message: one without the other would not let it go on.
  const isReached = {
    minutes:
      causes.includes("time-exhausted") || (minutes !== null && spent.seconds >= minutes * 60),
    cost:
      causes.includes("cost-exhausted") ||
      (costMicroUsd !== null && spent.costMicroUsd >= costMicroUsd),
  };
  const { name, what, exits } = limitSaid(spent, limits, isReached, ["desta atividade", "dela"]);
  const title = `A atividade ${activityOf(facts)} chegou ao limite de ${name}`;
  return { title, what, who: "ticket", exits };
}

/** With what is left, no run may begin. */
const isOver = (spent: number, limit: number, least: number): boolean => limit - spent < least;
function workLimit(
  { spent, limits }: Extract<NoticeFacts, { code: "work-limit" }>,
  { ticket }: Place,
): Said {
  const cost = isOver(spent.costMicroUsd, limits.costMicroUsd, cent);
  const minutes = isOver(spent.seconds, limits.minutes * 60, 60);
  // Somebody raised the limit before this was told, and nobody knows which one it was: both let it go on.
  const isReached = { minutes: minutes || !cost, cost: cost || !minutes };
  const said = limitSaid(spent, limits, isReached, ["do Trabalho inteiro", "dele"]);
  const { name, what, exits } = said;
  const onlyLimit = commandLine(ticket, isReached.minutes ? "limit minutes <n>" : "limit cost <n>");
  return {
    title: `O Trabalho chegou ao limite total de ${name}`,
    what,
    who: "ticket",
    exits: [
      ...exits,
      `\`${onlyLimit}\` só muda o limite: o Trabalho continua parado até o comando acima.`,
    ],
  };
}

function profilesExhausted({ step, cause, causes }: StopFacts): Said {
  const resume: NoticeForm = "resume";
  const who = "installation";
  if (cause.fact.code === "agent-missing")
    return {
      title: `A atividade ${quoted(step!)} ficou sem agente`,
      what: sentence(clauseOf(cause.fact)),
      who,
      exits: [
        `Devolva o agente à Definição e a aplique. ${alone}`,
        { form: resume, does: "confere na hora." },
      ],
    };
  const again = causes.includes("attempts-exhausted") ? " e tenta mais uma vez" : "";
  return {
    title: "Nenhum modelo da fila respondeu",
    what: cause.profiles
      .map(({ model, reason }) => `- ${quoted(model)}: ${clauseOf(reason)}.`)
      .join("\n"),
    who,
    exits: [
      {
        before: then("Espere o acesso voltar, ou regularize-o."),
        form: resume,
        does: `recomeça a fila de modelos${again}.`,
      },
      "Mudar a fila na Definição e aplicá-la também libera, sem comando.",
    ],
  };
}

function accessBlocked({ cause }: StopFacts): Said {
  const { type, name } = cause.details as Details<"resource">;
  const resource = type === "model" ? "ao modelo" : "ao servidor MCP";
  return {
    title: `A Factory não tem acesso ${resource} ${quoted(name)}`,
    what: sentence(clauseOf(cause.fact)),
    who: "installation",
    exits: [{ before: then("Regularize o acesso."), form: "resume", does: "verifica de novo." }],
  };
}

const stateOf = {
  missing: () => "não existe",
  outdated: (found: string | null) => `é ${quoted(found ?? "uma versão antiga")}`,
  failed: () => "não funcionou",
};
function environmentWhat({ cause: { details, fact } }: StopFacts): string {
  if (details?.kind === "build")
    return details.minutes === null
      ? "A construção da imagem falhou."
      : `A construção da imagem não terminou em ${countOf(details.minutes, "minuto", "minutos")}.`;
  if (details?.kind !== "contract") return sentence(clauseOf(fact));
  const items = details.items.map(
    ({ id, state, found, required }) =>
      `- ${quoted(id)} ${stateOf[state](found)}; a Factory pede ${clauseOf({ text: required })}.`,
  );
  return `A imagem foi construída, mas falta nela o que a Factory usa.\n\n${items.join("\n")}`;
}
function environmentFailed(facts: StopFacts, { environment, base, label }: Place): Said {
  const { details } = facts.cause;
  const common = {
    title: "O ambiente do repositório não ficou pronto",
    what: environmentWhat(facts),
    outside:
      details?.kind === "build" && details.output !== null
        ? { from: "O que a construção escreveu", text: details.output }
        : null,
  };
  const does = "prepara de novo.";
  if (environment.from === "target")
    return {
      ...common,
      who: "repository",
      exits: [
        {
          before: then(`Corrija o ambiente em ${quoted(base)}.`),
          form: "resume",
          does: `${does} Se o erro continuar igual, este Trabalho está preso à versão antiga do ambiente: ${restartWith(label)}.`,
        },
      ],
    };
  return {
    ...common,
    who: "installation",
    exits: [
      `Corrija ${quoted(`environments/${environment.name}`)} na Definição e a aplique. Este Trabalho está preso à versão antiga: ${restartWith(label)}.`,
      { before: "Se a falha foi passageira, ", form: "resume", does },
    ],
  };
}

/** Who acts, and what they do. `first`: before the command. null: the command would not help. */
type Way = {
  readonly who: Who;
  readonly first: string | null;
  readonly others?: readonly string[];
};
const installationHas = (first: string): Way => ({ who: "installation", first });
const gitHubHas = (first: string): Way => ({ who: "repository", first });
const fixDamaged: Way = {
  ...installationHas("Siga «Registro estragado», no guia de instalação."),
  others: ["Sem esse conserto, só resta desistir."],
};
const giveAccess = installationHas("Devolva ao GitHub App o acesso ao repositório.");

const checkoutWays: Readonly<Record<string, (place: Place) => Way>> = {
  "target-missing": ({ base, label }) => ({
    ...gitHubHas(`Crie a branch ${quoted(base)} no GitHub.`),
    others: [
      `Se o destino certo é outro: corrija o alvo na Definição e a aplique. Este Trabalho está preso ao alvo antigo: ${restartWith(label)}.`,
    ],
  }),
  "no-access": () => giveAccess,
  "installation-full": () => installationHas("Libere espaço no disco da Instalação."),
  "path-refused": ({ base }) => gitHubHas(`Corrija o nome do arquivo em ${quoted(base)}.`),
  "version-damaged": () => fixDamaged,
};

/** Somebody else may publish what the Factory cannot, and then it goes on. */
const sentByHand = ({ branch, tip }: StopFacts): string => {
  const sent =
    branch === null || tip === null
      ? ""
      : ` ${quoted(branch)}, no commit ${quoted(tip.slice(0, 7))}`;
  return `exporte os commits pela CLI e envie a branch${sent}, sem abrir o PR`;
};
/** Without the permission, the Definition that needs it is not applied. */
const allowWorkflows = (facts: StopFacts, after = ""): Way =>
  gitHubHas(
    `Dê a permissão \`Workflows\` ao GitHub App e aceite-a na instalação dele${after}. Ou ${sentByHand(facts)}. A permissão vale para todos os repositórios do App. Só um alvo com \`changesWorkflows\` a usa para alterar workflows.`,
  );
const undone = gitHubHas("Desfaça a mudança no GitHub.");

const publishWays: Readonly<Record<string, (facts: StopFacts, place: Place) => Way>> = {
  "provider-refused": (facts, { label }) => ({
    ...gitHubHas("Ajuste a permissão ou a regra que a mensagem cita."),
    others: [
      `Se ela cita uma credencial falsa num commit: libere-a no GitHub, ou ${sentByHand(facts)}. Depois, use o mesmo comando.`,
      `Se a credencial é de verdade: troque-a no provedor dela. Depois, ${restartWith(label)}.`,
    ],
  }),
  "branch-name-taken": ({ cause }) => {
    const { details } = cause.details as Details<"native">;
    const taken = details?.kind === "reference" ? quoted(details.reference) : "essa referência";
    return gitHubHas(`Apague ou renomeie ${taken} no GitHub.`);
  },
  "several-pull-requests": () =>
    gitHubHas("Retire a primeira linha da descrição do PR que não é deste Trabalho."),
  "foreign-pull-request": () => gitHubHas("Feche esse PR."),
  "other-repository": () => ({
    ...installationHas(
      "No GitHub, faça o nome do repositório levar de novo ao repositório em que o Trabalho começou. Mudar a Definição não resolve.",
    ),
    others: ["Sem esse repositório, só resta desistir."],
  }),
  "version-damaged": () => fixDamaged,
  "emergency-commit": (_facts, { label }) => ({
    who: "ticket",
    first: null,
    others: [`Para recomeçar: ${restartWith(label)}.`],
  }),
  "nothing-to-publish": (_facts, { label }) => ({
    who: "installation",
    first: null,
    others: [restartFixed(label)],
  }),
  "branch-changed": () => undone,
  "pull-request-closed": () => undone,
  "target-changed": () => undone,
  "no-answer": () => installationHas("Confira o acesso ao GitHub."),
  "no-access": () => giveAccess,
  "workflow-not-allowed": (facts) =>
    allowWorkflows(facts, "; depois, ligue `changesWorkflows` no alvo, na Definição, e a aplique"),
  "workflow-changed-on-target": (facts) => allowWorkflows(facts),
  "workflow-changed-here": (facts) => allowWorkflows(facts),
  "definition-unreadable": () =>
    installationHas("Conserte a Definição guardada, aplicando-a de novo."),
};

/** A code without a way of its own: only to try again. */
const exitsOf = ({ first, others = [] }: Way, does: string): Said["exits"] =>
  first === null ? others : [{ before: first && then(first), form: "resume", does }, ...others];

function checkoutBlocked({ cause }: StopFacts, place: Place): Said {
  const way = checkoutWays[cause.fact.code]?.(place) ?? installationHas("");
  return {
    title: "A Factory não conseguiu preparar o código",
    what: sentence(clauseOf(cause.fact)),
    who: way.who,
    exits: exitsOf(way, "prepara de novo."),
  };
}

function publishBlocked(facts: StopFacts, place: Place): Said {
  const { fact } = facts.cause;
  const way = publishWays[fact.code]?.(facts, place) ?? installationHas("");
  return {
    title: "A Factory não conseguiu publicar a mudança",
    what: sentence(clauseOf(fact)),
    who: way.who,
    exits: exitsOf(way, "tenta publicar de novo."),
    outside: messageOf(facts),
  };
}

const operations = {
  "run-activity": (activity: string) => `conduzir a atividade ${activity}`,
  "accept-result": (activity: string) => `aceitar o resultado da atividade ${activity}`,
  "native-activity": () => "publicar a mudança",
};
function internalFailure({ step, cause }: StopFacts): Said {
  const { operation, times } = cause.details as Details<"operation">;
  const what = operations[operation](quoted(step!));
  return {
    title: "A Factory falhou neste Trabalho",
    what: `Um defeito da própria Factory a impediu de ${what}. Ela tentou ${countOf(times, "vez", "vezes")}. Código: ${quoted(cause.fact.code)}.`,
    who: "installation",
    exits: [
      {
        form: "resume",
        does: `tenta de novo. Se o defeito continua, desista: uma versão nova da Factory não assume este Trabalho. Os commits guardados podem ser exportados pela CLI.`,
      },
    ],
  };
}

const stopTexts: Record<OfStop, (facts: StopFacts, place: Place) => Said> = {
  "attempts-exhausted": (facts) => {
    const { used } = facts.cause.attempts!;
    const times = countOf(used, "vez", "vezes");
    return {
      title: `A atividade ${activityOf(facts)} falhou ${times}`,
      what: `A Factory tentou ${times}. A última falha: ${failureOf(facts.cause)}.`,
      who: "ticket",
      exits: [{ form: "resume", does: "tenta mais uma vez." }],
      outside: messageOf(facts),
    };
  },
  "activity-failed": (facts) => ({
    title: `A atividade ${activityOf(facts)} parou por um erro que repetir não resolve`,
    what: sentence(failureOf(facts.cause)),
    who: "ticket",
    exits: [{ before: then("Corrija a causa."), form: "resume", does: "tenta mais uma vez." }],
  }),
  "profiles-exhausted": profilesExhausted,
  "activity-limit": activityLimit,
  "access-blocked": accessBlocked,
  "environment-failed": environmentFailed,
  "checkout-blocked": checkoutBlocked,
  "process-stuck": (_facts, { label }) => ({
    title: "O processo não tem como continuar",
    what: "Uma condição do processo ficou sem valor. É um defeito da Definição.",
    who: "installation",
    exits: [restartFixed(label)],
  }),
  "internal-failure": internalFailure,
  "publish-blocked": publishBlocked,
  "publish-uncertain": () => ({
    title: "A Factory não sabe se a mudança foi publicada",
    what: "O GitHub não respondeu, e as consultas acabaram.",
    who: "installation",
    exits: [
      {
        before: then("Espere o GitHub voltar a responder."),
        form: "resume",
        does: "consulta de novo.",
      },
    ],
  }),
};

function recordsUnreadable(of: "request" | "definition", { commit, label }: Place): Said {
  const title = "A Factory não consegue ler os registros deste Trabalho";
  const does = "verifica de novo.";
  return of === "request"
    ? {
        title,
        what: "O pedido guardado na Instalação está ilegível.",
        who: "installation",
        exits: [
          { form: "resume", does },
          `Se ele continua ilegível: ${restartWith(label)}. A Factory lê o Ticket outra vez.`,
        ],
      }
    : {
        title,
        what: "A Definição guardada na Instalação está ilegível.",
        who: "installation",
        exits: [
          {
            before: then(
              `Na CLI da Instalação, rode \`factory definition check ${commit}\`, que conserta a cópia.`,
            ),
            form: "resume",
            does,
          },
          `Se ela não tem conserto: com outra versão da Definição aplicada, ${restartWith(label)}.`,
        ],
      };
}

/** What could not be saved, and why. */
export function riskText({
  cause,
  atRisk,
  dataMissing,
}: Pick<Risk, "cause" | "atRisk" | "dataMissing">): string {
  const all = listed(atRisk.map(({ text }) => harmless(inOneLine(text))));
  const more = dataMissing && all ? " Pode haver mais, que a Factory não conseguiu ver." : "";
  return `A Factory não conseguiu guardar o progresso: ${clauseOf(cause)}. Em risco: ${all || "não foi possível saber"}.${more}`;
}

function progressAtRisk(
  { episode, risk }: Extract<NoticeFacts, { code: "progress-at-risk" }>,
  { ticket, cycle, label }: Place,
): Said {
  const { safePoint } = risk;
  const saved = safePoint ? quoted(safePoint.slice(0, 7)) : "nenhum";
  const give = commandLine(ticket, `w${cycle} discard`);
  return {
    title: "O trabalho feito pode se perder",
    what: `${riskText(risk)} Último ponto guardado: ${saved}.`,
    who: "installation",
    exits: [
      { before: then("Corrija a causa."), form: "resume", does: "tenta guardar de novo." },
      episode === null
        ? `Para aceitar a perda: retire a label ${quoted(label)} e espere o comentário de cancelamento. Depois, na CLI da Instalação, \`${give}\`.`
        : {
            form: "discard",
            does: "mostra o que se perde e dá o código para aceitar a perda. Com ele, o Trabalho continua do último ponto guardado.",
          },
    ],
  };
}

const silences = {
  unchanged: {
    title: "O processo terminou sem mudar o código",
    what: "Não há o que revisar: nenhum código foi entregue.",
  },
  asked: {
    title: "O processo terminou e pediu uma pessoa",
    what: "O Trabalho não continua sozinho.",
  },
  unpublished: {
    title: "O processo terminou sem publicar a mudança",
    what: "O código está guardado na Instalação, e não chegou ao PR.",
  },
};
function needsIntervention(
  { why, show }: Extract<NoticeFacts, { code: "needs-intervention" }>,
  { label }: Place,
): Said {
  return {
    ...silences[why],
    who: "ticket",
    exits: [
      `Para mudar o pedido: retire a label ${quoted(label)}, espere o comentário de cancelamento, corrija o Ticket e ponha a label de novo.`,
    ],
    agent: show.map((item) => (item.kind === "text" ? item : alertsOf(item.alerts))),
  };
}

/** The ones of a Work that waits to know where a pull request went. The label of a closed ticket does nothing: only a command gives up. */
function undetermined(pullRequest: number, { ticket, label, base }: Place): Said {
  return {
    title: `A Factory não consegue confirmar onde o PR #${pullRequest} foi integrado`,
    what: `O commit do PR não apareceu em ${quoted(base)} até agora. Alguém pode ter reescrito ou apagado a branch, ou a Factory não consegue ler o repositório.`,
    who: "ticket",
    exits: [
      `Confira se o código do PR está em ${quoted(base)}. Esteja ou não, para encerrar o Trabalho: na CLI da Instalação, \`${commandLine(ticket, "cancel")}\`. Ele fica como cancelado.`,
      `Sem a CLI: com o Ticket aberto, retire a label ${quoted(label)}.`,
      "Se falta acesso ao repositório, fale com quem administra a Instalação.",
      alone,
    ],
  };
}
const unread = ({ ticket }: Place): Said => ({
  title: "A Factory não consegue saber se o PR deste Ticket foi integrado",
  what: "O Trabalho está para encerrar, e antes ela precisa saber disso. Faz mais de 30 minutos que o GitHub não responde, ou que a Factory não consegue ler o que guardou do PR.",
  who: "installation",
  exits: [
    `Confira se o GitHub App ainda tem acesso ao repositório. ${alone}`,
    `Para não esperar: na CLI da Instalação, \`${commandLine(ticket, "cancel")}\`. Em até meia hora, o Trabalho fica como cancelado. Se o PR foi integrado, e a Factory conseguir lê-lo depois, o Ticket conta como entregue.`,
  ],
});

function saidOf(facts: NoticeFacts, place: Place): Said {
  if ("cause" in facts) return stopTexts[facts.code](facts, place);
  switch (facts.code) {
    case "records-unreadable":
      return recordsUnreadable(facts.of, place);
    case "progress-at-risk":
      return progressAtRisk(facts, place);
    case "work-limit":
      return workLimit(facts, place);
    case "needs-intervention":
      return needsIntervention(facts, place);
    case "integrated-elsewhere":
      return {
        title: `O PR #${facts.pullRequest} foi integrado em outra branch`,
        what: `Foi para ${quoted(facts.branch)}, e não para ${quoted(place.base)}. Não conta como entrega.`,
        who: "ticket",
        exits: [`Para refazer: ${restartWith(place.label)}.`],
      };
    case "integration-undetermined":
      return undetermined(facts.pullRequest, place);
    case "integration-unread":
      return unread(place);
  }
}

/** These say by themselves how to give up. */
const withOwnEnd = new Set<NoticeCode>(["integration-undetermined", "integration-unread"]);

/** What a notice says, in parts. `acts`: the whole lines that it accepts. `forms`: the same ones, without the ticket. */
export function noticeSaid(facts: NoticeFacts, place: Place) {
  const { exits, who, outside = null, agent = [], ...said } = saidOf(facts, place);
  const formOf = ({ form }: Act) => `a${place.number} ${form}` as const;
  const lineOf = (act: Act) => commandLine(place.ticket, formOf(act));
  const written = exits.map((exit) =>
    typeof exit === "string"
      ? exit
      : `${exit.before ? `${exit.before}na` : "Na"} CLI da Instalação, \`${lineOf(exit)}\`: ${exit.does}`,
  );
  const commands = exits.filter((exit) => typeof exit !== "string");
  const giveUp = `Para desistir: retire a label ${quoted(place.label)}.`;
  return {
    ...said,
    who,
    exits: withOwnEnd.has(facts.code) ? written : [...written, giveUp],
    acts: commands.map(lineOf),
    forms: commands.map(formOf),
    outside,
    agent,
  };
}

/** `replaces`: the one that it takes the place of, if the team may have read it. `number`, of `place`: null when no command mentions it. */
export function noticeText(
  facts: NoticeFacts,
  place: Omit<Place, "number"> & { readonly number: number | null },
  replaces: string | null,
): { readonly text: string; readonly agent: readonly AgentText[] } {
  const { number } = place;
  const said = noticeSaid(facts, { ...place, number: number ?? 0 });
  const name = number === null ? "" : `Aviso a${number}: `;
  const where = said.agent.length > 0 ? " O que o agente disse está no fim deste comentário." : "";
  const parts = [
    ...(replaces ? [`Este aviso substitui o ${replaces}.`] : []),
    `**${name}${said.title}**`,
    `${said.what}${where}`,
    `**Quem resolve:** ${people[said.who]}`,
    said.exits.map((exit) => `- ${exit}`).join("\n"),
    ...(said.outside ? [`${said.outside.from}:`, thirdParty(said.outside.text)] : []),
  ];
  return { text: parts.join("\n\n"), agent: said.agent };
}
