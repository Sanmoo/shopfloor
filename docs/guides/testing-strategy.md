# Estratégia de testes

Como cada módulo é testado, o que cada comando de validação roda e o que reprova uma mudança. As partes, os contratos e os mecanismos estão em [Arquitetura](architecture.md).

## Vocabulário

São termos da engenharia. Os do produto ficam no `GLOSSARY.md` do módulo dono. Os demais da engenharia estão em «Vocabulário», de [Arquitetura](architecture.md).

| Termo                               | Quer dizer                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Parte**                           | Um pacote de `packages/`, com o nome `@factory/<parte>`. **Módulo:** a parte de um contexto, como `packages/resources/`. **Montagem:** `packages/assembly/`, que cria os módulos e liga uns aos outros |
| **Contrato**                        | O que um módulo promete aos outros: a pasta `src/api/` dele, com os comentários e os casos                                                                                                             |
| **Assunto**                         | Um arquivo de `api/`                                                                                                                                                                                   |
| **Contrato fornecido**              | Quem declara também implementa                                                                                                                                                                         |
| **Contrato invertido**              | Quem declara usa, e um ou mais módulos de cima implementam                                                                                                                                             |
| **Caso do contrato**                | Teste de uma promessa, que serve a qualquer implementação do assunto. Fica em `api-test/`                                                                                                              |
| **Substituto** (`<assunto>StandIn`) | Implementação pequena de um contrato, para os testes dos outros módulos. **Real:** a que vai para a Release                                                                                            |
| **Dublê**                           | Implementação em memória de uma porta do próprio módulo, só para testes                                                                                                                                |
| **E2E do módulo**                   | Teste do módulo inteiro, com os adaptadores reais dele. Os vizinhos são substitutos                                                                                                                    |
| **E2E da solução**                  | Teste dos módulos reais juntos, num processo só, com dublê do GitHub, do Provedor e do agente                                                                                                          |
| **Cenário principal**               | Cenário do E2E da solução que fica em `packages/assembly/test/main/`: um por fluxo de ponta a ponta, no caminho que dá certo                                                                           |
| **Validação por mudança**           | `npm run test:ci`. Verde é condição para o merge                                                                                                                                                       |
| **Validação integral**              | `npm run test:full`: tudo, sem seleção e sem cache. Verde é condição para publicar                                                                                                                     |
| **Tarefa**                          | O que o Turborepo roda de uma vez num pacote, como os tipos ou os testes. O `turbo.json` diz de que arquivos cada uma depende                                                                          |
| **Aceite**                          | Os cenários que rodam numa Instalação real, com serviços reais                                                                                                                                         |

## Como todo módulo é testado

| Nível              | O que testa                                                                       | O que é real                                                                                  | Onde                      |
| ------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------- |
| Unidade, domínio   | Funções puras                                                                     | Não há dependência                                                                            | `test/domain/`            |
| Unidade, aplicação | Casos de uso                                                                      | Nada: dublês e substitutos                                                                    | `test/application/`       |
| E2E do módulo      | Os testes de contrato no real, em TypeScript, e os cenários do módulo, em Gherkin | SQLite em memória, pasta temporária e `git` local                                             | `test/e2e/`               |
| Adaptador          | Só os caminhos que o E2E do módulo não alcança                                    | Nada, salvo quando o que se prova é o comportamento da dependência; um comentário diz por quê | `test/adapters/`          |
| E2E da solução     | A cooperação entre os módulos                                                     | Os módulos, o SQLite e o `git` local                                                          | `packages/assembly/test/` |

1. **Ordem de escrita:** domínio, aplicação e E2E do módulo; medir a cobertura; só o que faltou nos adaptadores ganha teste próprio.
2. **Todo teste confere o resultado ou o estado que ficou,** e não quais funções foram chamadas. A exceção é provar que algo não foi chamado, ou em que ordem, quando essa é a regra.
3. O relógio é sempre o controlado. O que roda só em memória, como `mutex/`, `retry/` e um leitor puro, não ganha dublê.
4. O teste de aplicação cria os casos de uso direto, sem `create<Módulo>`. Para o trabalho do laço, chama `plan` e executa as operações uma a uma. O laço ligado só aparece no E2E do módulo.
5. Um teste usa o próprio módulo e, dos outros de que ele depende, só os tipos e o `api-test/`. O que precisa de dois módulos reais fica em `packages/assembly/test/`, a única parte que importa `test/doubles/` de outra.
6. Um teste não deixa estado global, só lê a própria parte, os pacotes que ela declara e pastas temporárias, salvo o que o `turbo.json` declara em `inputs`, e não deixa nada aberto. Quem precisa encerrar um processo inicia um processo filho.
7. Todo teste de uma parte roda quando ela é alcançada.

**Dublês.** Um por porta, em `test/doubles/`, com estado, como um banco pequeno. O do repositório guarda um valor imutável, sem copiar na leitura. Um dublê não tem teste próprio: quem o prova são os testes que o usam. Vale também para `memoryDatabase` e para os mecanismos `controlled-clock` e `github-fake`, de `shared/`. `contract-tests` e `scenarios` têm teste: não são dublês, e um erro neles aprovaria tudo em silêncio.

**Queda.** Toda gravação durável é uma chamada de porta própria, que acontece inteira ou não acontece. Os dublês de um teste dividem um contador de gravações. O teste roda o ato uma vez e conta N; depois o repete N + 1 vezes, e na repetição k só as k primeiras gravações acontecem, e daí em diante toda chamada lança. Ele descarta os casos de uso, cria outros sobre os mesmos dublês, recupera como a partida faria e confere. Cada escrita num provedor externo é mais um ponto de parada: o pedido foi feito, e a resposta se perdeu. O módulo que aceita atos com o Controlador parado prova também a queda seguida de um ato do time antes da partida.

**Acontecimento concorrente.** O teste faz algo «ao mesmo tempo» de dentro de um dublê, por um `AsyncLocalStorage.snapshot()` tirado antes do ato, e espera ali mesmo. Se o acontecimento precisa do mutex que o ato segura, o teste espera depois do ato.

**Banco.** Os testes usam `memoryDatabase`. O banco em arquivo só aparece nos testes de `shared/sqlite/`, nos da montagem sobre os próprios arquivos e no **teste de abertura**, um por módulo: cria os registros numa pasta temporária, chama `migrateRecords` e `recordsVersion`, cria o módulo sem o segundo parâmetro, lê algo e fecha.

**Exceção ao real.** Num caso de contrato, uma porta externa pode ser dublê quando o contrato não promete nada sobre ela e um cenário do E2E do módulo prova o adaptador real. Num provedor pago, as amostras gravadas e uma passada na conta real ficam no lugar desse cenário. A spec do módulo a nomeia.

**Quem fala com o GitHub testa com a peça verdadeira,** ligada a `github-fake`. O módulo escreve só os dados do mundo dele. As respostas que o esquema oficial não cobre (REST, `git push`, corpos de erro) ficam em `test/samples/<etapa>/<nome>.json`, com pedido, status, cabeçalhos lidos e corpo. Quem as grava é o roteiro que uma pessoa roda contra o GitHub real. Ele troca cada credencial que usou ou recebeu, pelo valor exato, por `[secret]`, e todo e-mail por `someone@example.invalid`, e falha se ainda achar um deles. Ninguém edita uma amostra à mão. O adaptador lê cada amostra e devolve o fato escrito no teste.

**E2E da solução**

1. Dublê no GitHub, no Provedor e no processo de agente. O `git` é o da máquina, sobre os repositórios locais de `github-fake`, e cada Sandbox é uma pasta temporária em que ele roda. O SQLite fica em arquivo, numa pasta temporária. O motivo está na [ADR 0024](../adr/0024-the-scenarios-of-the-solution-run-in-one-process-with-doubles-of-what-is-external.md).
2. Cada módulo que fala com o GitHub tem o próprio mundo, e o provedor falso responde com o de quem chamou. O que uma pessoa faz e dois módulos veem é uma função de `packages/assembly/test/` que age nos dois: integrar um PR com `Closes` fecha também a issue.
3. Reiniciar é fechar os módulos e criá-los de novo sobre os mesmos bancos e dublês.
4. Um cenário entra aqui só se o que ele prova depende de dois módulos reais.
5. Os `.feature` usam os termos dos glossários. Os principais já vêm escritos na spec. O usuário revisa o texto no PR, junto do código; o ticket não para por isso.
6. **Um agente chamado sem roteiro no cenário derruba o cenário.** Não há resposta padrão para o agente.
7. **O relógio só anda quando nada mais anda:** nem um programa, nem um arquivo, nem um pedido. Assim, o que acontece em cada instante não depende da velocidade da máquina. Um passo espera com `until`, e nunca com `advance`.
8. Há um cenário principal por fluxo de ponta a ponta, em `packages/assembly/test/main/`. Só o ticket que o nomeia o põe ali ou o tira. Cada um tem o próprio `.feature`, porque a divisão entre processos é por arquivo.
9. Cada cenário começa com uma cópia da Instalação pronta, que é preparada uma vez por processo. Só «Do Ticket ao PR» prepara a própria, porque a preparação é parte do que ele prova.

**Cenários em Gherkin.** Cada cenário numerado em «E2E do módulo», na spec, e cada cenário da solução é escrito em português, num `.feature`. Quem o lê é o parser do Cucumber, e quem o roda é o Vitest, como um teste comum, que conta para a cobertura da parte. O motivo está na [ADR 0015](../adr/0015-the-scenarios-are-in-gherkin-and-run-in-vitest.md).

- **Dois arquivos com o mesmo nome:** `stop.feature`, com o texto, e `stop.test.ts`, com os passos, que chama `scenarios`, de `shared/scenarios/`. Um arquivo por funcionalidade.
- **O texto diz o que uma pessoa do time vê ou faz.** Nome de função, tabela do banco e contagem de chamada ficam no passo.
- **Toda linha é lida ou reprova.** Um texto livre, como a introdução da funcionalidade, é um comentário: cada linha dele começa com `#`. Sem isso, uma palavra-chave errada faria o passo, ou o cenário inteiro, sumir como descrição. Marca, como `@skip`, e bloco de texto também reprovam.
- **Reprova ainda:** `.feature` cujo `.test.ts` falta ou não chama `scenarios`; arquivo ou `Regra` sem cenário; cenário sem passo ou sem «Então»; esquema com uma tabela de exemplos vazia ou sem nenhuma; coluna de exemplos que nenhum passo nem o título cita, e `<nome>` que não é uma coluna; `Contexto` sem passos; passo sem código, com dois códigos ou código que nenhum passo usa, salvo o de um passo comum; código que não recebe todos os valores do passo; `*`, ou um «E» que não vem depois de nada, porque não dizem se o passo é uma conferência; «Então» que não confere nada; e cenário que roda junto de outro, num `describe.concurrent`.
- **Passos comuns a vários `.feature`** vêm numa lista à parte, o quarto argumento de `scenarios`. Os da solução estão em `packages/assembly/test/steps.ts`. Só não reprovam por sobrar.
- **Fica com a revisão do PR:** num passo, um `expect` dentro de `catch` ou de `if`, que pode não rodar. O linter só o acusa dentro de `test`.
- **Ficam em TypeScript:** os casos de contrato; a abertura; os tetos de consulta; e a prova técnica, que é a de um adaptador sozinho, a queda em cada gravação, a tabela de entradas e a corrida.

**Colunas calculadas de um documento:** o módulo que as tem confere, no E2E dele, que elas são iguais às do documento.

**Correção de defeito:** o PR traz um teste que falha sem a correção.

Um teste em particular roda direto: `npm test -w @factory/steering -- start --coverage.enabled=false`.

## Validação

Quem limita o tempo é o job do Actions: 10 minutos no `ci` e 15 no `test:full`.

**O Turborepo escolhe e executa.** O `turbo.json` diz de que arquivos cada tarefa depende. Ele compara a árvore de trabalho com o ancestral comum da base, contando commits, edições sem commit, arquivos novos e apagados. Uma base que não existe é falha.

**Duas tarefas por vez.** O Vitest já divide uma parte entre as CPUs. Com uma tarefa por CPU, em 4 CPUs, um teste às vezes passava dos 10 segundos, e o todo não acabava antes. O `test:ci` e o `test:full` dizem esse número, que vale no lugar do `concurrency` do `turbo.json`.

| O que muda                                                                                                                                                                | Tipos                                     | Testes                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------- |
| Interno de uma parte                                                                                                                                                      | Ela e a montagem                          | Todos os dela                                                  |
| `src/api/` de uma parte                                                                                                                                                   | Ela, quem depende dela e a montagem       | Todos os dela, e os cenários principais                        |
| `api-test/` de uma parte                                                                                                                                                  | Ela, quem depende dela e a montagem       | Todos os dela e de quem depende dela, e os cenários principais |
| `test/doubles/` de uma parte                                                                                                                                              | Ela e a montagem                          | Todos os dela, e os cenários principais                        |
| `packages/shared/src/`                                                                                                                                                    | Todas as que a declaram                   | Todos os delas                                                 |
| `packages/assembly/`                                                                                                                                                      | A montagem                                | Todos os da montagem                                           |
| `model-definition/`                                                                                                                                                       | —                                         | Todos os da montagem                                           |
| `.github/`, `package.json` da raiz, `.gitignore`, `.npmrc`, `mise.toml`, `tsconfig.base.json`, `.oxlintrc.json`, `vitest.config.ts`, `turbo.json`, `scripts/in-memory.sh` | Todas                                     | Tudo                                                           |
| Lockfile                                                                                                                                                                  | Quem usa o pacote que mudou, e a montagem | Todos os de quem usa o pacote                                  |
| Só documentação                                                                                                                                                           | —                                         | Nenhum, salvo o que lê aquele guia                             |

- Várias linhas se somam.
- **Lockfile:** o Turborepo o lê e acha quem usa cada pacote. Uma versão nova do Vitest ou do TypeScript, que todos usam, ainda roda tudo.
- **«Tudo»** são todos os testes, os em Go inclusive. Os testes em Go rodam também quando a pasta deles muda.
- **Documentação:** `docs/`, os `.md` da raiz, o `GLOSSARY.md` e o `AGENTS.md` de cada parte. `docs/guides/installation.md` tem um teste que o lê: o do `config.yaml` de exemplo.

**No repositório inteiro, a cada `test:ci`,** porque levam segundos: formatação, linter, `turbo boundaries` e mensagem de commit. A duplicação roda em cada parte que mudou.

O `test:full` roda no job de Release ou quando alguém o chama: todos os tipos, «Tudo» e as verificações do repositório inteiro, menos a mensagem de commit. As provas contra provedores reais não rodam em nenhum dos dois. O `test:ci` executa tudo o que escolheu, mesmo depois de uma falha, e mostra todas.

- **Complexidade:** regra do linter, limite 10, variante `modified`: um `switch` conta como um caminho.
- **Duplicação:** o jscpd, no `src/` de cada parte, até 3% das linhas. Entre partes, pode repetir.
- **Mensagem de commit:** o commitlint. Lê os commits do PR, menos os de merge.
- **Formatação:** o oxfmt com a configuração padrão. `npm run format` formata, e o `format:check` confere.

**Os cenários principais** são uma tarefa da montagem, `test:main`, que roda só `test/main/` e reprova se a pasta não tem nenhum. A tarefa `test` dela deixa essa pasta de fora. Por isso, `npm test -w @factory/assembly -- <nome>` roda tudo: para um arquivo só, entre em `packages/assembly/` e rode `../../scripts/in-memory.sh npx --no-install vitest run --config ../../vitest.config.ts <nome>`.

**Como o `turbo.json` diz isso.** Quatro tarefas não têm script, e só levam a mudança a quem depende do pacote: `api`, `cases`, `doubles` e `source`. As outras são as que rodam. Só duas partes têm um `turbo.json` próprio: `shared`, em que todo o `src/` é público, e `assembly`, que vê o interior de todas. O guia de instalação está ali, em `inputs`, porque um teste da montagem o lê. `model-definition/` também está, pelo mesmo motivo. O que está instalado também conta para o cache, por `node_modules/.package-lock.json`: o que passou com um `node_modules` velho não vale depois do `npm ci`.

**Os testes são do Vitest.** A tarefa `test` de cada parte é `vitest run`, com a configuração única de `vitest.config.ts`, na raiz. Roda todos os `*.test.ts` da pasta, com 10 segundos por teste, e confere a cobertura. **Os arquivos dividem os processos,** e o que importaram: abrir um processo por arquivo custava um quarto do tempo. Por isso um teste não pode deixar estado global, e nada além desta regra o contém. O Vitest desfaz sozinho os espiões e o que `vi.stubGlobal` trocou. Um arquivo com `vi.mock` muda o módulo para o processo inteiro, e tem um só dele.

**Arquivos temporários em memória.** Os testes de Engenharia e os da montagem pedem milhares de `fsync`, e num disco lento cada um espera. O script deles passa por `scripts/in-memory.sh`, que põe a pasta temporária em `/dev/shm`. O `fsync` continua a ser pedido, e só não espera o disco. Sem `/dev/shm`, sem 2 GB livres nele ou se nada pode rodar dali, a pasta é a de sempre. Um `TMPDIR` que já existe também vale no lugar dela, e é como rodar num disco: `TMPDIR=<pasta> npm test -w @factory/engineering`. Nenhum teste prova que um dado sobrevive a uma falta de energia, nem num disco.

**O teto do `test:ci` do repositório inteiro, no Actions, é de 3 minutos.** Quem passa dele corta tempo antes de seguir.

Os pacotes de `scripts/` e `acceptance/` também são do monorepo, mas não são partes: mexer num deles roda os tipos e os testes dele, além do que a tabela diz. Os testes que têm ficam ao lado do código. O `tsconfig.json` de cada um só estende `tsconfig.base.json` e inclui a própria pasta.

**Regras do cache**

1. Só entra no cache o que passou.
2. Um teste só lê a própria parte, os pacotes que declara e pastas temporárias. O que ele lê de fora é declarado em `inputs`, no `turbo.json`. Sem isso, o cache daria um falso verde. Os testes da montagem executam o código de todas as partes, e por isso nunca vêm do cache.
3. As tarefas só recebem as variáveis de ambiente declaradas. Uma `NODE_OPTIONS` esquecida no terminal não chega aos testes.
4. A seleção usa `affectedUsingTaskInputs`, que o Turborepo ainda marca como opção futura. A versão dele é fixa e só muda por PR próprio.

Os testes em Go rodam com `go test -race`.

**Numa Sandbox da Lizard, aberta pelo `pi-sbx`, dois testes em Go não servem de prova.** `TestLateInterruptWhenTheProcessNumberIsOfAnother` falha sempre, porque o kernel de lá não tem `ns_last_pid`, e `TestAPathThatChangesDuringTheOperation` falha às vezes. Para esses dois, vale o Actions. Qualquer outra falha conta.

**Um teste só conta como aprovado se passou de verdade**

| Situação                                                                                                                   | Quem reprova                                                                  |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Teste que falha, não termina ou chama `process.exit`; arquivo que quebra ao carregar                                       | Vitest                                                                        |
| Arquivo ou parte sem nenhum teste; `.only`                                                                                 | Vitest                                                                        |
| `test.skip`, `describe.skip`, `test.todo`; teste sem nenhuma conferência                                                   | Linter                                                                        |
| `.feature` cujo `.test.ts` falta ou não chama `scenarios`                                                                  | `vitest.config.ts`                                                            |
| Linha de um `.feature` que ninguém leu; cenário ou «Então» que não confere nada; o resto da lista em «Cenários em Gherkin» | `shared/scenarios`                                                            |
| `t.skip()`, `test.skipIf` e `test.fails`                                                                                   | A revisão do PR                                                               |
| Temporizador ou conexão que o teste deixou aberta                                                                          | Ninguém. Quem precisa provar que um processo encerra inicia um processo filho |

O único `skip` aceito é o dos testes de contrato, com o motivo `contract: …`.

Todo `*.test.ts` de um pacote roda. Por isso, scripts de aceite e provas contra provedores reais não usam esse nome.

**O que falta na máquina é falha.** Um teste não se pula porque um programa não está instalado: ele quebra, e a validação reprova. O `AGENTS.md` diz o que a máquina precisa ter.

**Saída.** A do Turborepo, com o texto só das tarefas que falharam, e as falhas por último. Numa execução verde, os casos dispensados não aparecem: quem revisa os vê no diff, com o motivo.

## Cobertura

**100% das linhas, dos ramos e das funções,** por parte, contando só os `*.test.ts` dela. Vale para os contextos, `shared/` (menos os quatro mecanismos de teste, os últimos da tabela em «Mecanismos comuns», de [Arquitetura](architecture.md)), `queries/`, `cli/` e, na 0.6, `dashboard/`. A montagem fica fora. O programa em Go não tem percentual.

- Conta todo `.ts` de `src/` da parte, também de `src/api/`, onde só há tipos. Um arquivo que nenhum teste carrega conta como zero, também numa parte sem teste nenhum, salvo se ele só tem tipos.
- O E2E da solução não soma. Quem mede é o Vitest, na tarefa `test` de cada parte.

**Não há exceção dentro do código:** nenhum `/* v8 ignore */`. Para uma linha que nenhum teste roda, há três saídas, nesta ordem:

1. **Tirar a linha.** Se o caminho é impossível, o código não precisa dele. Se só o compilador o exige, mude o tipo.
2. **Escrever o teste que passa por ela,** com um dublê se for uma falha da máquina.
3. **Pôr o código num arquivo só dele, fora da medição.** Serve para o que a cobertura não consegue ver, como o arquivo por onde outro processo começa. Ele só chama o que os testes já cobrem, e um teste o inicia. Entra em `coverage.exclude`, no `vitest.config.ts`, com o motivo num comentário. Essa lista é um controle: só muda se o ticket pede.
