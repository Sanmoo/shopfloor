import { showInstant } from "@factory/shared/display-time";
import type { Fact } from "../api/types.ts";

/** What the team reads about an activity that is due, or waits, and does not go on. */
export const delays = {
  allocation: { code: "no-allocation", text: "Espera uma Vaga." },
  creating: { code: "sandbox-creating", text: "A Sandbox está sendo criada." },
  previous: { code: "earlier-sandbox-ending", text: "A Sandbox anterior ainda não terminou." },
  silent: {
    code: "sandbox-silent",
    text: "A Sandbox não responde. A Factory continua conferindo.",
  },
  commands: {
    code: "earlier-commands-ending",
    text: "Um comando do agente anterior ainda não terminou. A Factory continua conferindo.",
  },
  code: {
    code: "preparation-inconclusive",
    text: "O código ainda não pôde ser preparado. A Factory tenta de novo.",
  },
  authorization: {
    code: "authorization-inconclusive",
    text: "Não foi possível saber se o Trabalho pode avançar.",
  },
  stopping: { code: "operating-condition", text: "A Instalação está parando." },
  level: { code: "level", text: "O Trabalho está suspenso ou interrompido." },
  definition: { code: "definition-unavailable", text: "Não há Definição aplicada legível." },
  publication: {
    code: "publication-uncertain",
    text: "Ainda não se sabe se o PR foi aberto. A Factory continua conferindo.",
  },
  quotaOver: {
    code: "model-quota-over",
    text: "A espera pela cota acabou. A Factory já pode continuar, com o Controlador rodando.",
  },
} as const satisfies Readonly<Record<string, Fact>>;

/** `until`: when it goes on alone. */
export const quotaDelay = (model: string, until: string): Fact => ({
  code: "model-quota",
  text: `A cota de ${model} acabou. A Factory continua sozinha às ${showInstant(until, "UTC")}.`,
});

/** One whose text is not always the same. The reason of another module goes as it came. */
export const delayOf = (
  code: "authorization-denied" | "image-preparing" | "sandbox-refused",
  { text }: { readonly text: string },
): Fact => ({ code, text });
