import type { Reason, ReasonCode } from "../api/types.ts";

const texts: Readonly<Record<ReasonCode, string>> = {
  "no-slot": "Todas as Vagas estão ocupadas.",
  withheld: "A Instalação está parando.",
  "not-configured": "A Instalação não tem Configuração vigente.",
};

export const reasonOf = (code: ReasonCode): Reason => ({ code, text: texts[code] });
