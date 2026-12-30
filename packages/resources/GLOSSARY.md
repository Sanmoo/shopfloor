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

**Recurso** (`resource`): O que a Factory criou para um Dono e que se remove num ato próprio. A Sandbox é um Recurso. Checkout, branch local e temporários dentro dela são conteúdo: somem com ela.

**Declaração de ambiente** (`declaration`): O conjunto de arquivos que descreve o ambiente das Sandboxes pesadas. Em Recursos é só conteúdo: arquivos e um digest. De onde veio, e em que revisão, é assunto de Engenharia.

**Contrato de ambiente** (`contract`): A lista fechada do que toda Imagem precisa prover para servir de Sandbox pesada.
