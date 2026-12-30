# Execução

**Harness**: Runtime em que os agentes da Definição rodam: o Pi. As ferramentas executam no ambiente, não no Harness.
_Avoid_: chamar de Harness o Claude Code que atende um provider do Pi por ponte

**Invocação**: Uma execução do processo de agente a serviço de uma Tentativa, do início ao fim comprovado. Uma Tentativa pode ter várias.
_Avoid_: ativação

**Vez**: O intervalo, dentro de uma invocação, em que o agente trabalha. Começa no pedido entregue. Termina na saída entregue, quando o agente para sem entregar nada ou, na cessação, quando o processo de agente termina.

**Processo de agente**: O processo que roda o Harness para uma invocação, na máquina da Instalação e fora da Sandbox. Vê uma cópia do código no caminho da Sandbox, e nada mais da máquina. Os subagentes são sessões dentro dele.
_Avoid_: worker

**Sessão**: A conversa que o Harness mantém com o modelo. Pertence a uma Ocorrência ou a uma delegação e é guardada pela Factory fora do processo de agente.

**Delegação**: Uma chamada da atividade a um agente delegável, atendida por uma sessão de subagente no mesmo processo de agente.

**Ferramenta da Factory**: Ferramenta oferecida a uma atividade e atendida pela Factory.

**Chamada de ferramenta** (`call`): Um pedido do agente a qualquer ferramenta, com identidade criada por Execução. São cinco tipos: comando ou arquivo na Sandbox, Ferramenta da Factory, servidor MCP, delegação e script de `codemode`.

**Prazo de comando**: O tempo máximo que Execução dá a um comando na Sandbox.
_Avoid_: timeout, sozinho
