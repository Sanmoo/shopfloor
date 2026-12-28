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
