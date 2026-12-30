import type { Reason, ReasonCode } from "../api/types.ts";

/** Why something that was asked of a provider does not go on now. */
export type Waiting = Extract<
  ReasonCode,
  | "withheld"
  | "provider-silent"
  | "provider-limit"
  | "key-missing"
  | "other-account"
  | "key-refused"
>;
/** The provider did not answer, and so it said nothing of the key. But the file of the key was read. */
export const afterSilence = (waiting: Waiting | null): Waiting | null =>
  waiting === "key-missing" ? null : waiting;
type OfProvider = Extract<ReasonCode, "key-missing" | "other-account" | "key-refused">;

const texts: Readonly<Record<ReasonCode, string>> = {
  "no-slot": "Todas as Vagas estão ocupadas.",
  withheld: "A Instalação está parando.",
  "not-configured": "A Instalação não tem Configuração vigente.",
  "use-open": "Execução ainda usa a Sandbox.",
  "preservation-open": "O progresso ainda não está guardado.",
  "creation-uncertain": "O provedor não confirmou se a Sandbox foi criada.",
  "cessation-unconfirmed": "O provedor não confirmou o fim da Sandbox.",
  constructing: "A imagem está sendo construída.",
  verifying: "A imagem está sendo verificada.",
  creating: "A Sandbox está sendo criada.",
  "previous-not-ceased": "A Sandbox anterior deste Dono ainda não teve o fim confirmado.",
  "provider-silent": "O provedor não respondeu.",
  "provider-limit": "O provedor recusou por cota, crédito ou armazenamento.",
  "key-missing": "O arquivo da chave do Provedor {provider} falta ou não é privado.",
  "other-account": "A chave do Provedor {provider} é de outra conta.",
  "key-refused": "O Provedor {provider} recusou a chave.",
  "provider-failure": "O provedor falhou.",
  "not-operable": "A Sandbox nasceu e não respondeu no prazo.",
  recovered: "A criação ficou sem resposta. A Sandbox foi encontrada e encerrada.",
  "step-lost": "A Sandbox que preparava a imagem parou antes do fim.",
  vanished: "A Sandbox não existe mais.",
  "invalid-request": "O provedor recusou o pedido como inválido.",
  "not-usable": "A Sandbox não aceita mais operações.",
};

export function reasonOf(code: Exclude<ReasonCode, OfProvider>): Reason;
export function reasonOf(code: ReasonCode, provider: string): Reason;
export function reasonOf(code: ReasonCode, provider = ""): Reason {
  return { code, text: texts[code].replace("{provider}", () => provider) };
}
