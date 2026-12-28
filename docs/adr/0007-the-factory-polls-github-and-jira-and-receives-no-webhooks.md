# 0007. A Factory consulta o GitHub e o Jira de tempos em tempos, e não recebe webhooks

## Contexto

A Factory precisa saber do que acontece fora dela: alguém comentou num Ticket, aprovou um PR ou fechou uma issue. Há dois jeitos: perguntar ao provedor de tempos em tempos, ou receber um **webhook**, que é uma requisição que o provedor faz a um endereço nosso quando algo acontece.

Os dois provedores recomendam webhooks, que reduzem as chamadas e o atraso. Só que a Factory roda na máquina do time, sem endereço público: o GitHub não tem como chegar até ela.

## Decisão

A Factory pergunta. A cada ciclo, de 60 a 900 segundos conforme a configuração, Condução e Engenharia leem o estado atual do que acompanham e o comparam com o último que guardaram.

Um exemplo: o time integra um PR às 10:00:10, e o último ciclo de Engenharia começou às 10:00:00. Com a cadência de 60 segundos, a Factory descobre no ciclo das 10:01:00.

## Alternativa

**Receber webhooks.** Exigiria expor a máquina do time à internet ou manter um serviço no meio. E não dispensaria a consulta: um webhook pode se perder, e só perguntando se descobre o que faltou. Teríamos os dois.

## Consequências

- **Há um atraso de até um ciclo,** que aceitamos. Nenhuma decisão pode depender de saber de um fato antes do ciclo seguinte.
- **As chamadas gastam a cota da credencial.** Por isso, a leitura de cada ciclo é feita em lote, e não com uma chamada por Ticket ou por PR. A exceção é o Ticket que espera o PR de um Trabalho cancelado, lido à parte até a espera acabar. E os testes de cada módulo conferem um teto de chamadas por cenário.
