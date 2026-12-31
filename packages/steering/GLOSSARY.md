# Condução

**Fonte** (`source`): Repositório do GitHub que a Definição habilita como origem de Tickets.

**Ticket** (`ticket`): Item de uma fonte habilitada, com tudo o que Condução observou, decidiu e escreveu nele.

**Label de admissão**: A label que autoriza a implementação. O nome é da Definição, por fonte.

**Aplicação**: Cada vez que a label de admissão é posta no Ticket.
_Avoid_: autorização, que é o efeito dela

**Entrada** (`entry`): Decisão que consome uma Aplicação e abre um Trabalho. Não é a Entrada do processo, que é de Definição.

**Ciclo** (`cycle`): A vida de um Trabalho num Ticket, da admissão ao encerramento. Um Ticket tem no máximo uma Unidade aberta; cada admissão abre um ciclo.

**Vínculo** (`binding`): O que a entrada fixa para o Trabalho e não muda mais: versão da Definição, processo, limites, alvo com o destino, restrições de transmissão e nome da label.

**Destino vinculado**: O repositório e a branch de integração do alvo que o Vínculo do Trabalho fixou.

**Efeito no Ticket** (`effect`): Escrita da Factory no tracker sobre um Ticket, com intenção registrada antes e confirmação por leitura.

**Publicação**: Comentário da Factory no Ticket, reconhecido pela conta e pelo marcador.

**Reivindicação** (`claim`): Publicação que a Factory põe no Ticket ao admitir um Trabalho, com o `wN` dele. O estado do Trabalho nunca é lido dela. Uma sem registro na Instalação prova que o Ticket já teve Trabalho em outra Release ou Instalação.

**Pedido** (`request`): O conteúdo do Ticket que o Trabalho implementa, capturado pela Factory na admissão.
_Avoid_: spec, que é do método do processo

**Captura**: A leitura completa do Ticket que vira uma versão do Pedido, R1.

**Comando** (`command`): Pedido estruturado de uma pessoa sobre um Trabalho. Nunca é inferido de texto livre. Não é o Comando de um processo, que é de Definição.

**Ato**: O que o comando pede. Cada ato tem uma palavra.

**Referência**: `aN` ou `wN`, como o comando cita um Aviso ou um Trabalho daquele Ticket.

**Leitura preservada**: Primeira leitura completa de um item do tracker feita para uma Unidade. Vale para ela até o fim, mesmo que alguém edite o item.
