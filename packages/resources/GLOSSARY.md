# Gestão de Recursos

**Vaga** (`slot`): Unidade de capacidade para uma Sandbox ocupada. Não é numerada: qualquer uma livre serve.
_Avoid_: slot, em texto para pessoas

**Alocação** (`allocation`): Compromisso exclusivo de uma Vaga com um Dono, da concessão ao encerramento, mesmo sem instância viva. Registra o Provedor de Sandbox.

**Capacidade de Execução**: O conjunto das Alocações da Instalação, com os limites dela.

**Solicitante**: O contexto que responde pelo Dono e pede e encerra a Alocação dele. Não é o Solicitante de uma Execução do processo.

**Dono** (`owner`): A unidade para a qual um Recurso existe. Na 0.1, um Trabalho. Toda Sandbox de um Dono ocupa Vaga.
_Avoid_: ocupante

**Provedor de Sandbox** (`provider`): Meio configurado de criar e operar Sandboxes pesadas, com nome único na Instalação, tipo, conta e capacidade. Dois Provedores podem usar a mesma integração. Não é a Sandbox, a Imagem, o provider de modelos nem o ambiente efêmero do alvo.
_Avoid_: ambiente de execução, sandbox adapter

**Sandbox** (`sandbox`): Instância isolada em que rodam as ferramentas de uma execução. Tem um Dono só. Nunca recebe credencial.
_Avoid_: ambiente, sozinho; container; confinamento

**Sandbox pesada** (`heavy`): Sandbox com recursos computacionais dedicados, criada a partir de uma Imagem num Provedor de Sandbox.

**Instância**: O que o provedor criou, com a identidade que ele deu. O Recurso é o registro dela, e existe antes.

**Recurso** (`resource`): O que a Factory criou para um Dono e que se remove num ato próprio. A Sandbox é um Recurso. Checkout, branch local e temporários dentro dela são conteúdo: somem com ela. Está numa de seis situações: **pedido** (`requested`), registrado e ainda sem instância conhecida; **ativo** (`active`), com a instância na Conta de origem; **em encerramento** (`ending`), sem nenhuma Proteção; e três desfechos, que não mudam mais: **encerrado** (`ended`), parou, e o provedor ainda a mostrava; **ausente** (`absent`), o provedor não a achou; **não criado** (`not-created`), nenhuma instância nasceu.

**Conta de origem**: A conta, organização ou projeto do provedor em que um Recurso foi criado, com a região quando ela faz parte do endereço.

**Proteção** (`protection`): Condição que impede destruir uma Sandbox. Há duas, que nascem com ela: **uso** (`use`), que Execução retira, e **preservação** (`preservation`), que Engenharia retira, ou Recursos, quando o time autoriza o descarte. Uma retirada não volta. Só sem as duas a Factory encerra a Sandbox.

**Encerrar a Sandbox**: Fazer a instância deixar de poder agir. É cessação, mesmo quando o provedor apaga a instância no mesmo ato.

**Cessação comprovada** (`ceased`): Prova de que a instância não age mais, por leitura direta. A de uma invocação é de Execução.

**Ausência comprovada** (`absent`): Leitura direta que não encontra a instância original, feita na Conta de origem.

**Desaparecimento** (`vanished`): A instância deixou de existir ou de poder agir sem ato da Factory. Não confundir com a perda registrada, que é de progresso e é de Engenharia.

**Limpeza**: O pedido, da Factory, de apagar o que sobrou de uma Sandbox depois da cessação comprovada. É um só, e nada espera por ele. Não inclui branch remota nem Imagem.

**Concessão de Acesso** (`grant`): Registro de que um processo de agente recebeu acesso a referências determinadas, até ele terminar. Guarda os nomes e os caminhos dos arquivos, e nunca um valor. As credenciais da própria Factory não têm Concessão.

**Declaração de ambiente** (`declaration`): O conjunto de arquivos que descreve o ambiente das Sandboxes pesadas. Em Recursos é só conteúdo: arquivos e um digest. De onde veio, e em que revisão, é assunto de Engenharia.

**Contrato de ambiente** (`contract`): A lista fechada do que toda Imagem precisa prover para servir de Sandbox pesada.
