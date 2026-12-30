# Condução

**Fonte** (`source`): Repositório do GitHub que a Definição habilita como origem de Tickets.

**Ticket** (`ticket`): Item de uma fonte habilitada, com tudo o que Condução observou, decidiu e escreveu nele.

**Label de admissão**: A label que autoriza a implementação. O nome é da Definição, por fonte.

**Ciclo** (`cycle`): A vida de um Trabalho num Ticket, da admissão ao encerramento. Um Ticket tem no máximo uma Unidade aberta; cada admissão abre um ciclo.

**Vínculo** (`binding`): O que a entrada fixa para o Trabalho e não muda mais, como a versão da Definição e o nome da label.

**Efeito no Ticket** (`effect`): Escrita da Factory no tracker sobre um Ticket, com intenção registrada antes e confirmação por leitura.

**Publicação**: Comentário da Factory no Ticket, reconhecido pela conta e pelo marcador.

**Reivindicação** (`claim`): Publicação que a Factory põe no Ticket ao admitir um Trabalho, com o `wN` dele. O estado do Trabalho nunca é lido dela. Uma sem registro na Instalação prova que o Ticket já teve Trabalho em outra Release ou Instalação.

**Pedido** (`request`): O conteúdo do Ticket que o Trabalho implementa, capturado pela Factory na admissão.
_Avoid_: spec, que é do método do processo

**Captura**: A leitura completa do Ticket que vira uma versão do Pedido, R1.
