# 0018. Um registro por Ticket guarda a entrada, a conversa e o que a Factory escreve nele

## Contexto

Um **Ticket** é uma issue em que o time pede algo à Factory. Uma pessoa põe nela a **label de admissão**, que autoriza a implementação, e a Factory abre um **Trabalho**, que vai até o PR ser integrado ou até o cancelamento. Quando o Trabalho termina, a Factory tira a label. Se alguém a puser de novo, começa outro Trabalho: o primeiro é o `w1`, o segundo, o `w2`.

Muita coisa acontece num mesmo Ticket, às vezes ao mesmo tempo: uma leitura do GitHub mostra que a label sumiu, o time manda um comando, um Trabalho termina. As regras cruzam tudo isso. Um exemplo, com a entrada num registro e o fim dos Trabalhos em outro:

1. A Factory lê o Ticket, e a label está lá.
2. Nesse instante o `w1` termina, e a retirada da label fica por fazer.
3. A entrada ainda não sabe disso. Vê a label, conclui que alguém pediu de novo e abre o `w2`, que ninguém pediu.

Outras regras também são do Ticket inteiro, e não de um Trabalho. A numeração dos Trabalhos e a dos **Avisos**, os comentários em que a Factory pede algo ao time, continuam de um Trabalho para o outro. E a Factory fecha a issue no máximo uma vez.

## Decisão

Cada Ticket tem um registro só no banco de Condução, o módulo que cuida dele. Ali ficam a entrada, os Avisos, os comandos do time e o que a Factory escreve no Ticket. Cada mudança é uma transação sobre esse registro. No exemplo, o Ticket continua com o `w1` aberto até receber o fim dele. A mesma transação que o fecha grava que a label está por retirar. Em nenhum momento a entrada vê o Ticket livre com a label velha.

O Trabalho tem um registro à parte. Ele muda a cada acontecimento da execução, e uma falha num dos dois não pode parar o outro.

## Alternativa

- **Separar a entrada da conversa,** cada uma com o seu registro. Pediria mais uma ligação durável entre os dois, e as regras acima dependeriam da ordem em que cada um recebe as notícias do outro. Na v1, elas estavam espalhadas em vários registros.

## Consequências

- **O registro é grande.** Por isso, só guarda o que está aberto e o pouco que vale para sempre, como a numeração e a Entrega, que é o PR integrado. O que termina sai dele.
- **O Ticket e o Trabalho não mudam na mesma transação,** porque cada uma altera um registro só. O que um deve ao outro fica gravado nele como pendência, até ser entregue, como na [ADR 0004](0004-the-database-of-each-module-is-the-list-of-what-is-pending.md).
- **Um registro estragado não para os outros Tickets.** Mas, até ele ser recuperado, o time não aplica outra versão da Definição, o repositório em que diz como a Factory trabalha, nem encerra os registros da Factory.
