# Administração da Instalação

**Instalação** (`installation`): Uma Factory instalada numa máquina, sob um diretório raiz, com a Release, a Configuração, as credenciais e os registros dela.

**Release** (`release`): Artefato verificável a partir do qual a Factory é instalada e roda. v1 e v2 nomeiam as gerações do produto, nunca uma Release.

**Controlador** (`controller`): O processo único que atua pela Instalação.

**Registros encerrados** (`closedAt`): Marca, nas Releases anteriores à 1.0, de que os registros da Instalação não têm nada ativo nem pendente e podem ser arquivados por outra Release.

**Configuração da Instalação** (`configuration`): O que depende do host, das contas, do custo e da confiança de uma Instalação. O comportamento da Factory por alvo ou por fonte pertence à Definição.

**Configuração declarada** (`declared`): O conteúdo do arquivo de configuração que o time mantém na Instalação. Não vale por existir.

**Fonte de confiança** (`trust-source`): O repositório Git e a branch de onde a Instalação aceita candidatas à Definição.

**Modo de aplicação** (`apply`): Explícito ou automático. Diz como uma candidata da fonte é autorizada. No explícito, o time confirma cada versão; no automático, vale a ponta da branch.

**Capacidade configurada** (`capacity`): O número de Vagas pesadas que o time declara para cada Provedor de Sandbox. A da Instalação é a soma.
_Avoid_: ambiente de execução, adapter, para o Provedor

**Referência de acesso** (`reference`): O nome de um segredo guardado no diretório de credenciais da Instalação. Nunca é o valor nem um caminho para fora desse diretório.

**Aplicar a configuração** (`apply`): Ato explícito do time, pela CLI, que submete a declarada à validação conjunta e, se aceita, cria uma revisão.

**Revisão** (`revision`): Uma configuração declarada que Administração aceitou inteira. É numerada em sequência e imutável.

**Configuração vigente** (`configured`): Os valores da última revisão, que os contratos fornecem.

**Pendente** (`not-applied`): O que foi declarado e ainda não está em uso, porque difere da última revisão.

**Validador** (`configuration-validation`): Contexto que implementa o contrato de validação da Configuração para uma regra própria.

**Época** (`epoch`): Contador da Instalação que avança a cada liberação de uma restauração. Separa os comandos de antes e de depois dela. Vale 1 e só avança da 1.0 em diante.

**Referência reservada** (`reserved-references`): Referência de acesso que a Configuração cita para atos da própria Factory. Nunca é entregue a uma atividade.

**Conta de integração** (`account`): Os dados com que a Factory acessa um provedor em nome próprio, como o GitHub App. Cita uma referência reservada.

**Condição de operação** (`operating-condition`): Quais restrições valem agora na Instalação e que classes de operação elas permitem.

**Participante obrigatório** (`participant`): Contexto que a Release instalada exige nas consultas de Administração.

**Parada do controlador** (`stop`): Operação de infraestrutura que encerra o Controlador.
_Avoid_: hold, drenar, manutenção

**Parada segura** (`safe-stop`): Parada do controlador em que todo Participante obrigatório confirmou a sua parte.
