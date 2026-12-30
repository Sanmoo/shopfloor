# 0013. O Pi é o único Harness, e a assinatura da Anthropic entra por uma ponte

## Contexto

O **Harness** é o programa que conduz a conversa de um agente com o modelo: manda as mensagens, recebe os pedidos do modelo e roda as ferramentas.

O time paga o modelo por uma assinatura da Anthropic, e quem a usa é o **Claude Code**, o programa da própria Anthropic. Ele também é um Harness.

Por isso, a v1, a primeira versão da Factory, tinha dois: o **Pi**, um programa aberto que fala com modelos de vários provedores, e o Claude Code, que entrou só para que a assinatura pudesse ser usada. Cada regra era escrita duas vezes. Um exemplo: para saber que a cota da assinatura acabou, a Factory tinha de reconhecer isso na resposta de um e na do outro. O mesmo valia para contar o custo.

## Decisão

Todo agente roda no Pi, como ele é publicado, sem alterações nossas.

A assinatura entra pela **`pi-claude-bridge`**, uma extensão do Pi feita pela comunidade. Ela apresenta o Claude Code ao Pi como mais um provedor de modelos: o Pi conduz a conversa e roda as ferramentas, e o Claude Code só leva cada pedido ao modelo e traz a resposta.

O resto da Factory não conhece os tipos nem os erros do Pi. Um adaptador, em Execução, os traduz.

## Alternativas

- **O Claude Agent SDK como Harness.** É a biblioteca que controla o Claude Code. Tem subagentes próprios e mais garantias escritas, mas fixa um provedor por processo: um agente que revisa o código não poderia usar o modelo de outro.

## Consequências

- **Dependemos de uma extensão de um autor só.** A versão dela é fixa. Se ela deixar de servir, a saída é escrever a nossa, com a mesma técnica.
- **O Claude Code fica fora do arquivo da Release.** O arquivo é público, e a licença dele é própria. O time que usa a assinatura o instala na máquina, com um comando. Quem não a usa não precisa dele.
- **O custo da assinatura é estimado,** pelos tokens e pelo preço de tabela.
