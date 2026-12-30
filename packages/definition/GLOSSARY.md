# Definição

**Definição** (`Definition`): o repositório Git em que o time diz como a Factory trabalha: agentes, processos, perfis, alvos e fontes.

**Versão da Definição** (`DefinitionVersion`): conteúdo efetivo imutável, identificado pelo repositório e pelo commit. Dois commits são duas versões, mesmo se o texto coincidir.

**Conteúdo efetivo**: todo o conteúdo do commit da Definição. Não há dependência externa. Nenhuma credencial deve estar ali, e a Factory não a procura.

**Definição da Instalação**: autoridade que mantém a versão aplicada, o histórico das aplicações e as observações da fonte.

**Definição aplicada** (`applied`): versão que a Definição da Instalação oferece para novos vínculos e para as filas vigentes. Pode não existir durante a configuração inicial ou a recuperação.

**Definição aplicada utilizável**: aplicada cujo conteúdo efetivo está íntegro e pode ser lido com o significado original pela Release instalada.

**Definição candidata** (`candidate`): versão oferecida à validação, identificada pelo repositório e pelo commit exatos. A branch serve para descoberta, não é a identidade da versão.

**Validação da candidata** (`check`): avaliação própria de Definição seguida das respostas dos participantes obrigatórios. Não autoriza nem aplica.

**Participante da validação** (`CandidateValidation`): contexto que responde somente pelas regras da candidata sob sua competência e pelos usos vivos que governa. Não é o Validador da Configuração de Administração, embora alguns contextos implementem os dois contratos.

**Promoção** (`apply`): ato que torna uma candidata inteira a Definição aplicada. Não existe promoção parcial de alvos, processos, agentes ou filas.

**Versão vinculada** (`LiveBindings`): versão da Definição que uma Unidade não encerrada ainda usa. Quem a fixa e a solta é o dono da Unidade.
_Avoid_: vínculo, que é de Condução

**Uso operacional vivo**: Trabalho, Pedido de Triagem ou Retro não encerrado, inclusive na fila, em espera ou interrompido.

**Alvo** (`Target`): repositório do GitHub em que a Factory trabalha, declarado na Definição com a branch de integração, os processos e as regras dele.

**Restrição de transmissão** (`allowedDestinations`): para onde os dados do alvo podem sair: nomes de provider, `mcp:<servidor>` e `public-web`.

**Perfil de modelo** (`Profile`): Harness, provider, modelo, raciocínio e referência à credencial com que um agente roda.

**Fila vigente** (`ModelQueue`): preferência ordenada e não vazia de perfis que a Definição aplicada oferece para um agente.

**Identidade efetiva da fila** (`id`): identidade derivada do conteúdo semântico ordenado da fila e de todos os campos dos perfis. Não é o commit da Definição.

**Agente** (`Agent`): componente nomeado da Definição, com descrição, fila de perfis, skills, ferramentas, servidores MCP e agentes a quem delega.
_Avoid_: papel

**Processo** (`Process`): composição de passos com uma ou mais Entradas e os seus limites. Não tem tipo próprio: a Entrada diz para que serve.
_Avoid_: workflow, que é o do GitHub Actions

**Entrada** (`entries`): o que a Factory está pedindo ao processo. Lista fechada: `implement`.
_Avoid_: kind, tipo de processo

**Passo** (`Step`): item de uma lista ordenada. É uma atividade de agente, uma Atividade nativa, um bloco ou um fim.
_Avoid_: job, stage

**Bloco** (`choose`): passo que contém outros passos.

**Referência** (`Reference`): caminho para um valor já produzido no mesmo Caminho, como `build.result.title`.
_Avoid_: variável

**Tipo pronto** (`alerts`): tipo de campo cujo conteúdo a Factory define e interpreta. O time não cria tipos.

**Seleção** (`Shown`): a lista `show`, com o que o time vê daquela execução.

**Recusa** (`refused`): conclusão de que uma candidata ou uma revisão de Configuração é inválida ou incompatível com o estado avaliado. Não é falha de leitura ou ausência de conclusão.

**Diagnóstico** (`Diagnostic`): um erro, um aviso ou o que não pôde ser conferido na validação, com código, lugar e correção.
