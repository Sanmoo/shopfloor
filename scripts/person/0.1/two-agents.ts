import { tmpdir } from "node:os";
import { join } from "node:path";
import { subscriptionPart } from "./subscription.ts";

const destination = {
  issue: 250,
  title: "## Resultado de dois agentes no mesmo login",
  mark: "two-agents-proofs",
};

const introduction = `
O Builder chama dois revisores ao mesmo tempo, com o mesmo login. Esta parte vê se os dois continuam a responder quando o
login vence e se renova.
Gasta: quatro pedidos curtos da cota da sua assinatura da Anthropic, dois por agente, com o \`claude-sonnet-5-6\`. Com o
saldo extra desligado, nada é cobrado à parte.
Cria: um login à parte, numa pasta temporária, e dois agentes. Você entra no navegador. O roteiro vence esse login à mão.
Apaga: no fim, encerra os agentes e apaga a pasta com o login. O seu login de sempre não é aberto nem alterado.
Fora o login, deve levar poucos minutos. O pior caso são 15: 5 para abrir os agentes e 5 para cada par de pedidos.
Antes de continuar, feche o Claude Code e o Pi desta máquina: um deles pode renovar o seu login de sempre no meio, e a
última prova diria que ele mudou.
Se for interrompido, com Ctrl+C ou com o terminal fechado, ele encerra e apaga do mesmo jeito, e não publica nada: rode de
novo. Só se a máquina desligar no meio, ou se o roteiro for morto à força, confira se sobrou uma pasta
${join(tmpdir(), destination.mark)}-…, que tem o login de teste, e apague-a.
O resultado vai para a issue ${destination.issue}, que é pública: só frases deste roteiro. Antes, ele diz em que pasta está o que vai
publicar, e pergunta.
No resultado, «reprovou» na linha dos dois agentes é um que a Anthropic recusou depois de o login vencer. Na linha do seu
login de sempre, é quase certo que outro programa o renovou: feche-o e rode de novo. «Falhou» é uma prova que não chegou a
responder: resolva o motivo, que aparece na tela, e rode de novo. «Não consegui provocar» é o login que não se renovou:
rode de novo, uma vez. Se esta parte já aparece como feita, responda «s» a «Refazer?».
Se o motivo falar em saldo extra (\`extra usage\` ou \`usage credits\`), não o ligue: comente na issue ${destination.issue}.`;

export const twoAgents = subscriptionPart({
  name: "Dois agentes no mesmo login",
  proofs: "two-agents",
  destination,
  introduction,
});
