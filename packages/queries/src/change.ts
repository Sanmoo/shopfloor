import type { ChangeSituation, KnownChange } from "@factory/engineering/api/change-situation";
import type {
  KnownReadiness,
  ReadinessSituation,
} from "@factory/engineering/api/readiness-situation";
import type { PendingEffect } from "@factory/engineering/api/types";
import type { Block, Cell } from "./api/types.ts";
import { facts, table } from "./blocks.ts";
import type { Common } from "./screen.ts";

export type Change = Awaited<ReturnType<ChangeSituation["read"]>> | null;
export type Readiness = Awaited<ReturnType<ReadinessSituation["read"]>> | null;

const pullRequests: Record<KnownReadiness["state"], string | null> = {
  none: null,
  open: "aberto",
  closed: "fechado",
  integrated: "integrado",
};
const comments: Record<Exclude<KnownReadiness["comment"]["state"], "none">, string> = {
  current: "em dia",
  waiting: "esperando",
  blocked: "impedido",
};
const effectTypes: Record<PendingEffect["type"], string> = {
  branch: "envio da branch",
  "pull-request": "criação do PR",
  comment: "comentário do PR",
  integration: "onde o PR foi integrado",
};

/** `readiness`: null if it is not known. */
export function pullRequestOf(
  { pullRequest, readAt }: Extract<Change, { kind: "known" }>,
  readiness: KnownReadiness | null,
  show: Common["show"],
): Cell | null {
  if (!pullRequest) return null;
  const state = readiness && pullRequests[readiness.state];
  const read = readAt === null ? "ainda não lido" : `lido em ${show(readAt)}`;
  return {
    text: [`#${pullRequest.number}`, state, read].filter((part) => part !== null).join(", "),
    link: pullRequest.url,
  };
}

/** null: nothing is. The last point is the newest one, or one that stayed aside. */
export function keptOf({ versions, publishedVersion, points }: KnownChange): string | null {
  const last = [versions.at(-1)?.tip, points.at(-1)].filter((commit) => commit !== undefined);
  if (last.length === 0) return null;
  const published = versions.find(({ number }) => number === publishedVersion)?.tip;
  return last.every((commit) => commit === published)
    ? "guardado nesta Instalação"
    : "guardado nesta Instalação, com commits não publicados";
}

export const commentOf = ({ comment: { state, cause } }: KnownReadiness): readonly Block[] =>
  state === "none"
    ? []
    : [
        facts("Comentário do PR", [
          ["Situação", comments[state]],
          ...(cause ? [["Motivo", cause.text] as const] : []),
        ]),
      ];

/** `check`: the line that tries again what stopped. `toSave`: the ones that save what is at risk, or give it up. */
export const codeOf = (
  { versions, publishedVersion, episodes, losses, effects }: KnownChange,
  show: Common["show"],
  { check, toSave }: { readonly check: readonly string[]; readonly toSave: readonly string[] },
): readonly Block[] => [
  table(
    "Mudança",
    ["Versão", "Commit", "Quando"],
    versions.map(({ number, tip, promotedAt }) => [
      number === publishedVersion ? `${number}, publicada` : String(number),
      tip,
      show(promotedAt),
    ]),
  ),
  table(
    "Progresso em risco",
    ["Episódio", "Motivo", "Desde"],
    episodes.map(({ episode, cause, openedAt }) => [episode, cause.text, show(openedAt)]),
    { next: episodes.map(() => toSave) },
  ),
  table(
    "Perdas",
    ["Quando", "Motivo", "Commit"],
    losses
      .toSorted((one, other) => one.at.localeCompare(other.at))
      .flatMap(({ at, cause, lost, dataMissing }) => {
        const commits: (string | null)[] = lost.map(
          ({ commit, subject }) => `${commit.slice(0, 7)} ${subject}`,
        );
        if (dataMissing) commits.push("não se sabe tudo o que se perdeu");
        // The cause alone says what it was.
        if (commits.length === 0) commits.push(null);
        return commits.map((commit) => [show(at), cause.text, commit]);
      }),
  ),
  table(
    "Efeitos pendentes no GitHub",
    ["O quê", "Desde", "Próxima tentativa"],
    effects.map(({ type, since, nextAt }) => [
      effectTypes[type],
      show(since),
      nextAt === null ? onlyByCheck : show(nextAt),
    ]),
    { next: effects.map(({ nextAt }) => (nextAt === null ? check : [])) },
  ),
];

export const onlyByCheck = "só com `check`";
