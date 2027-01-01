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

**Trabalho** (`work`): Unidade que nasce de uma admissão e realiza um ciclo do Ticket, até ser Entregue ou Cancelado. A Unidade (`unit`) é de Execução.

**Ativo, Encerrando, Encerrado** (`active`, `ending`, `ended`): As três situações de um Trabalho: sem desfecho decidido; com o desfecho decidido, à espera da parada ou da última leitura do PR; final.

**Implementação** (`implement`): Execução do processo pela entrada de implementação, para uma versão do Pedido.

**Execução devida**: A Execução do processo que o Trabalho precisa começar e ainda não começou.

**Versão atendida**: Versão do Pedido que já teve a sua implementação, concluída ou publicada.

**Execução corrente** (`currentRun`): A Execução do processo do Trabalho que já foi pedida a Execução e ainda não é final. Há no máximo uma.

**Execução à espera**: A corrente cuja única pendência é uma publicação incerta.

**Execução parada**: A que não tem nada em curso, devido nem em espera, e tem ao menos uma Parada aberta.

**Limite total** (`limits`): O tempo e o consumo que o Trabalho pode gastar, somando todas as Execuções do processo.
_Avoid_: orçamento

**Saldo do Trabalho** (`balance`): O limite total menos todo o gasto, inclusive o da Execução do processo em andamento.

**Restrição** (`restriction`): Fato que impede o Trabalho de avançar enquanto vale. Restrições se somam.
_Avoid_: bloqueado, Impedimento

**Interrompido** (`interrupted`): Que o time mandou parar. Cessa o agente, preserva e só segue por ato de retomar. Não é a Interrupção global.

**Disputa** (`contest`): A escolha de quem recebe uma Vaga livre.

**Entrega**: Integração confirmada do PR próprio no destino vinculado.

**Desfecho do Trabalho** (`outcome`): Entregue ou Cancelado.

**Entregue** (`delivered`): Desfecho do Trabalho cujo PR próprio foi integrado no destino vinculado, por quem for.

**Cancelado** (`canceled`): Desfecho do Trabalho encerrado sem Entrega. Pode mudar para Entregue, se o PR for integrado depois.

**Efeito no Ticket** (`effect`): Escrita da Factory no tracker sobre um Ticket, com intenção registrada antes e confirmação por leitura.

**Publicação**: Comentário da Factory no Ticket, reconhecido pela conta e pelo marcador.

**Reivindicação** (`claim`): Publicação que a Factory põe no Ticket ao admitir um Trabalho, com o `wN` dele. O estado do Trabalho nunca é lido dela. Uma sem registro na Instalação prova que o Ticket já teve Trabalho em outra Release ou Instalação.

**Pedido** (`request`): O conteúdo do Ticket que o Trabalho implementa, capturado pela Factory na admissão.
_Avoid_: spec, que é do método do processo

**Captura**: A leitura completa do Ticket que vira uma versão do Pedido, R1.

**Aviso** (`notice`): Publicação que comunica algo que precisa de uma pessoa: uma Parada, ou um fato do Trabalho. Leva referência `aN` do Ticket quando uma das saídas é um comando que cita o Aviso. Um episódio tem no máximo um Aviso aberto, mesmo que o fato apareça em mais de um contexto. Se muda o tipo, outro toma o lugar dele.
_Avoid_: notificação, mensagem

**Causa de um Aviso**: Cada coisa que precisa ser resolvida para o Aviso fechar.

**Descarte de progresso** (`discard`): Ato do time que aceita perder o progresso em risco de um episódio. Vale para aquele episódio e para o que a Factory mostrou, e nunca para outro. Não dispensa a cessação.

**Comando** (`command`): Pedido estruturado de uma pessoa sobre um Trabalho. Nunca é inferido de texto livre. Não é o Comando de um processo, que é de Definição.

**Ato**: O que o comando pede. Cada ato tem uma palavra.

**Referência**: `aN` ou `wN`, como o comando cita um Aviso ou um Trabalho daquele Ticket.

**Leitura preservada**: Primeira leitura completa de um item do tracker feita para uma Unidade. Vale para ela até o fim, mesmo que alguém edite o item.
