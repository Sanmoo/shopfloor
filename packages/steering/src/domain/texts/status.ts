import { showInstant } from "@factory/shared/display-time";

/** `until`: null except in `waits-quota`, when the Factory tries again by itself. */
const texts = {
  delivered: () => "entregue",
  canceled: () =>
    "cancelado: a Factory não cuida mais deste PR. Se ele for integrado, conta como entregue",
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

export const statusText = (code: StatusCode, until: string | null): string =>
  texts[code](until ?? "");
