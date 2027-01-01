import { showInstant } from "@factory/shared/display-time";

/** `until`: null except in `waits-quota`, when the Factory tries again by itself. */
const texts = {
  delivered: () => "entregue",
  canceled: () => "cancelado: a Factory não cuida mais deste Trabalho",
  canceling: () => "cancelando",
  interrupted: () => "interrompido",
  running: () => "em execução",
  "waits-person": () => "parado, espera uma pessoa",
  "waits-reading": () => "espera uma leitura do Ticket ou do PR",
  "waits-quota": (until: string) => `espera a cota do modelo até ${showInstant(until, "UTC")}`,
  queued: () => "na fila",
  "waits-checks": () => "espera o GitHub confirmar a publicação",
  "waits-review": () => "espera a revisão do PR",
} as const satisfies Readonly<Record<string, (until: string) => string>>;
export type StatusCode = keyof typeof texts;

/** What holds a Work that somebody would expect to go on. */
export const restrictionTexts = {
  interrupted: "uma pessoa interrompeu o Trabalho",
  "authorization-inconclusive": "a Factory não consegue ler o Ticket",
  "checking-integration": "a Factory confere se o PR já foi integrado",
};

/** Of one that could not publish for now, as while the Installation stops. */
export const heldText = "espera para publicar, e a Factory continua sozinha";
/** Of one that would wait for the review, which nobody can do. */
export const closedReviewText = "o PR está fechado; reabra-o, ou cancele o Trabalho";

export const statusText = (code: StatusCode, until: string | null): string =>
  texts[code](until ?? "");
