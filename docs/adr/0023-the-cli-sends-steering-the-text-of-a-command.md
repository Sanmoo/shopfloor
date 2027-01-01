# 0023. A CLI manda a Condução o texto do comando, e não um tipo por ato

## Contexto

O time conduz um Trabalho com comandos curtos: `cancel`, `limit minutes 60`, `a1 resume cost 20`. Hoje ele os dá pela CLI, depois da referência do Ticket: `factory ticket 'acme/app#41' cancel`. Da 0.5 em diante, vai escrevê-los também num comentário do Ticket, com as mesmas palavras.

Quem decide o que um comando faz é o módulo Condução, dono do Ticket e do Trabalho. Falta decidir em que forma o comando chega até ele.

Nos outros contratos entre módulos, um pedido que tem variantes vira uma função para cada variante. Com isso, quando alguém cria um ato novo e esquece de tratá-lo, o programa não compila.

## Decisão

A CLI entrega o texto como a pessoa o escreveu, sem o interpretar. Um lugar só, em Condução, lê o texto, põe os comandos em ordem, decide e responde com uma frase pronta. O contrato tem uma função, `give`, e é a única exceção à regra de uma função por variante.

## Alternativas

- **Uma função por ato,** como nos outros contratos. O comentário no Ticket continuaria a ser texto, e alguém teria de o ler. Cada regra seria escrita duas vezes: que limite aceita vírgula, que referência é válida, que comando vale agora.

## Consequências

- **Quem garante que toda forma é tratada é o teste que lê os comandos,** e não o compilador.
- **A CLI não sabe o que cada ato faz:** só mostra a resposta. A lista das formas, com a explicação de cada uma, também vem de Condução.
- **Mudar uma palavra muda os dois canais juntos.**
