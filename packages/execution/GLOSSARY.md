# Execução

**Execução do processo** (`run`): Uma realização de um processo vinculado, por uma das suas entradas, a pedido de um Solicitante. Escrever o nome inteiro: «Execução», sozinha, é o contexto.

**Solicitante**: O contexto que pediu a Execução do processo e decide o que o desfecho dela significa. Na 0.1, Condução.

**Unidade** (`unit`): Referência opaca ao que o Solicitante está realizando. Para Condução, um Trabalho. Execução não interpreta a referência.

**Caminho**: A sequência de passos percorridos, com cada decisão de condição.

**Ocorrência**: Uma passagem por uma atividade num ponto do Caminho.

**Tentativa** (`attempt`): Um esforço de realizar uma Ocorrência. A primeira conta.
_Avoid_: retry

**Atividade nativa** (`native`): Atividade cujo efeito externo só a Factory realiza. Na 0.1, publicar.

**Conferência** (`inspect`): A verificação, pelo dono da Mudança, do estado que uma atividade deixou, antes de aceitar o resultado dela.

**Resultado aceito**: A saída de uma Tentativa que passou pela Conferência e pelo contrato da atividade. É imutável.

**Saída declarada**: Um dos fins que o processo declara. Conclui a Execução do processo, com ou sem pedido de intervenção.

**Nível de controle** (`level`): O quanto o Solicitante deixa a Execução do processo avançar: livre, suspensa, interrompida ou encerrada.

**Parada** (`stop`): A Ocorrência ou a Execução do processo inteira não avança até um ato ou até a causa sumir. Tem causa, identidade e atos possíveis. Não é Aviso, que é de Condução, nem Impedimento de manutenção, que é de Engenharia.

**Espera** (`waiting`): A Ocorrência não avança até chegar algo de fora, e continua sozinha: a resposta sobre um efeito incerto ou a volta da cota do modelo.

**Espera pela cota** (`model-quota`): Espera de uma Ocorrência que não tem modelo para usar agora, e em que ao menos um voltará quando a cota da assinatura voltar. Acaba sozinha. Não é Parada, e não gasta Tentativa.

**Reserva de saldo** (`reserve`): O total de tempo e de consumo que o Solicitante entrega a uma Execução do processo, com versão.
_Avoid_: orçamento; reserva, sozinha

**Harness**: Runtime em que os agentes da Definição rodam: o Pi. As ferramentas executam no ambiente, não no Harness.
_Avoid_: chamar de Harness o Claude Code que atende um provider do Pi por ponte

**Invocação**: Uma execução do processo de agente a serviço de uma Tentativa, do início ao fim comprovado. Uma Tentativa pode ter várias.
_Avoid_: ativação

**Vez**: O intervalo, dentro de uma invocação, em que o agente trabalha. Começa no pedido entregue. Termina na saída entregue, quando o agente para sem entregar nada ou, na cessação, quando o processo de agente termina.

**Processo de agente**: O processo que roda o Harness para uma invocação, na máquina da Instalação e fora da Sandbox. Vê uma cópia do código no caminho da Sandbox, e nada mais da máquina. Os subagentes são sessões dentro dele.
_Avoid_: worker

**Sessão**: A conversa que o Harness mantém com o modelo. Pertence a uma Ocorrência ou a uma delegação e é guardada pela Factory fora do processo de agente.

**Delegação**: Uma chamada da atividade a um agente delegável, atendida por uma sessão de subagente no mesmo processo de agente.

**Cessação comprovada**: Os três fatos que provam que uma invocação não age mais: o processo de agente e tudo o que ele iniciou terminaram; nenhuma chamada a Ferramenta da Factory está em aberto; nenhum comando dela roda na Sandbox. Não é Parada.

**Ferramenta da Factory**: Ferramenta oferecida a uma atividade e atendida pela Factory.

**Chamada de ferramenta** (`call`): Um pedido do agente a qualquer ferramenta, com identidade criada por Execução. São cinco tipos: comando ou arquivo na Sandbox, Ferramenta da Factory, servidor MCP, delegação e script de `codemode`.

**Prazo de comando**: O tempo máximo que Execução dá a um comando na Sandbox.
_Avoid_: timeout, sozinho

**Posição na fila de perfis**: O perfil da fila vigente em que uma Ocorrência, ou uma delegação, está.

**Limite individual** (`limits`): O máximo de Tentativas, de tempo ou de consumo de uma Ocorrência.

**Consumo** (`spent`): O custo, em dólares, das mensagens de modelo de uma Ocorrência, estimado a preço de catálogo. Nunca é fatura.

**Atraso de início**: Um intervalo em que uma Ocorrência devida não pôde começar nem continuar, com o motivo. Não é Espera nem Parada.

**Saldo**: O que resta de um limite: o limite menos o que já foi gasto. Pode ficar negativo.
