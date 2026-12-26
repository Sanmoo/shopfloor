# Estratégia de testes

Como cada módulo é testado, o que cada comando de validação roda e o que reprova uma mudança. As partes, os contratos e os mecanismos estão em [Arquitetura](architecture.md).

## Vocabulário

São termos da engenharia. Os do produto ficam no `GLOSSARY.md` do módulo dono.

| Termo                               | Quer dizer                                                                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Contexto, módulo**                | Uma área do produto com linguagem, dados e contratos próprios. Cada contexto é um módulo, numa pasta de `src/`. São oito; seis nascem na 0.1                               |
| **Parte**                           | Uma pasta de primeiro nível de `src/`. **Módulo:** a parte de um contexto, como `src/resources/`. **Montagem:** `src/assembly/`, que cria os módulos e liga uns aos outros |
| **Contrato**                        | O que um módulo promete aos outros: a pasta `api/` dele, com os comentários e os casos                                                                                     |
| **Assunto**                         | Um arquivo de `api/`                                                                                                                                                       |
| **Contrato fornecido**              | Quem declara também implementa                                                                                                                                             |
| **Contrato invertido**              | Quem declara usa, e um ou mais módulos de cima implementam                                                                                                                 |
| **Lista de permissões**             | O `include` do `tsconfig.json` de uma parte: tudo o que ela pode usar das outras                                                                                           |
| **Caso do contrato**                | Teste de uma promessa, que serve a qualquer implementação do assunto. Fica em `api-test/`                                                                                  |
| **Substituto** (`<assunto>StandIn`) | Implementação pequena de um contrato, para os testes dos outros módulos. **Real:** a que vai para a Release                                                                |
| **Dublê**                           | Implementação em memória de uma porta do próprio módulo, só para testes                                                                                                    |
| **Mecanismo**                       | Uma subpasta de `src/shared/`                                                                                                                                              |
| **Defeito**                         | Exceção que nenhum contrato prevê. Recusa e «sem conclusão» são respostas, e não defeito                                                                                   |
| **Laço de trabalho**                | O código comum que executa as operações pendentes de um módulo                                                                                                             |
| **Operação**                        | Um trabalho que o laço executa, sobre um **objeto**, como um Trabalho. O par objeto e nome a identifica                                                                    |
| **Região protegida**                | Trecho em que um fato de um módulo não muda, para outro poder gravar com base nele                                                                                         |
| **E2E do módulo**                   | Teste do módulo inteiro, com os adaptadores reais dele. Os vizinhos são substitutos                                                                                        |
| **E2E da solução**                  | Teste dos módulos reais juntos, num processo só, com dublê em tudo o que sai do processo                                                                                   |
| **Cenário principal**               | Cenário do E2E da solução com a marca `@principal`: um por fluxo de ponta a ponta, no caminho que dá certo                                                                 |
| **Etapa**                           | Uma das quinze entregas do plano, da 0.1 à 1.0, pelo número e pelo nome                                                                                                    |
| **Ciclo rápido**                    | `npm run test:fast`. Serve para trabalhar, e não para entregar                                                                                                             |
| **Validação por mudança**           | `npm run test:ci`. Verde é condição para o merge                                                                                                                           |
| **Validação integral**              | `npm run test:full`. Verde é condição para publicar                                                                                                                        |
| **Seletor**                         | O que decide que partes uma mudança alcança                                                                                                                                |
| **Classe**                          | O alcance de uma mudança: interna, contrato ou transversal. Define a meta de tempo                                                                                         |
| **Peça da máquina**                 | O que um teste exige e um ambiente de agente pode não ter                                                                                                                  |
| **Violação plantada**               | Código errado de propósito, que prova que uma verificação ainda pega o que deve                                                                                            |
| **Mutante, sobrevivente**           | Cópia do código com um erro posto de propósito; o mutante que nenhum teste acusa                                                                                           |
| **Aceite**                          | Os cenários que rodam numa Instalação real, com serviços reais                                                                                                             |

## Como todo módulo é testado

| Nível              | O que testa                                                     | O que é real                                                                                  | Onde                 |
| ------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------- |
| Unidade, domínio   | Funções puras                                                   | Não há dependência                                                                            | `test/domain/`       |
| Unidade, aplicação | Casos de uso                                                    | Nada: dublês e substitutos                                                                    | `test/application/`  |
| E2E do módulo      | Os casos de contrato no real e os cenários principais do módulo | SQLite em memória, pasta temporária e `git` local                                             | `test/e2e/`          |
| Adaptador          | Só os caminhos que o E2E do módulo não alcança                  | Nada, salvo quando o que se prova é o comportamento da dependência; um comentário diz por quê | `test/adapters/`     |
| E2E da solução     | A cooperação entre os módulos                                   | Os módulos e o SQLite em memória                                                              | `src/assembly/test/` |

1. **Ordem de escrita:** domínio, aplicação e E2E do módulo; medir a cobertura; só o que faltou nos adaptadores ganha teste próprio.
2. **Todo teste confere o resultado ou o estado que ficou,** e não quais funções foram chamadas. A exceção é provar que algo não foi chamado, ou em que ordem, quando essa é a regra.
3. O relógio é sempre o controlado. O que roda só em memória, como `region/`, `retry/` e um leitor puro, não ganha dublê.
4. O teste de aplicação cria os casos de uso direto, sem `create<Módulo>`. Para o trabalho do laço, chama `plan` e executa as operações uma a uma. O laço ligado só aparece no E2E do módulo.
5. Um teste usa o próprio módulo e, dos outros, só os tipos e o `api-test/` autorizados. O que precisa de dois módulos reais fica em `src/assembly/test/`, a única parte que importa `test/doubles/` de outra.
6. Um teste não deixa estado global, não lê fora da própria pasta, da lista, dos pacotes e de pastas temporárias, e não deixa nada aberto. Quem precisa encerrar um processo inicia um processo filho.

**Dublês.** Um por porta, em `test/doubles/`, com estado, como um banco pequeno. O do repositório guarda um valor imutável, sem copiar na leitura.

**Queda.** Toda gravação durável é uma chamada de porta própria, que acontece inteira ou não acontece. Os dublês de um teste dividem um contador de gravações. O teste roda o ato uma vez e conta N; depois o repete N + 1 vezes, e na repetição k só as k primeiras gravações acontecem, e daí em diante toda chamada lança. Ele descarta os casos de uso, cria outros sobre os mesmos dublês, recupera como a partida faria e confere. Cada escrita num provedor externo é mais um ponto de parada: o pedido foi feito, e a resposta se perdeu. O módulo que aceita atos com o Controlador parado prova também a queda seguida de um ato do time antes da partida.

**Acontecimento concorrente.** O teste faz algo «ao mesmo tempo» de dentro de um dublê, por um `AsyncLocalStorage.snapshot()` tirado antes do ato, e espera ali mesmo. Se o acontecimento precisa da região que o ato tem aberta, o teste espera depois do ato.

**Banco.** Os testes usam `memoryDatabase`. O banco em arquivo só aparece nos testes de `shared/sqlite/`, nos da montagem sobre os próprios arquivos e no **teste de abertura**, um por módulo: cria os registros numa pasta temporária, chama `migrateRecords` e `recordsVersion`, cria o módulo sem o segundo parâmetro, lê algo e fecha.

**Exceção ao real.** Num caso de contrato, uma porta externa pode ser dublê quando o contrato não promete nada sobre ela e um cenário do E2E do módulo prova o adaptador real. Num provedor pago, as amostras gravadas e uma passada na conta real ficam no lugar desse cenário. A spec do módulo a nomeia.

**Quem fala com o GitHub testa com a peça verdadeira,** ligada a `provider-double`. O módulo escreve só os dados do mundo dele. As respostas que o esquema oficial não cobre (REST, `git push`, corpos de erro) ficam em `test/samples/<etapa>/<nome>.json`, com pedido, status, cabeçalhos lidos e corpo. Quem as grava é o roteiro que uma pessoa roda contra o GitHub real. Ele troca toda credencial por `[secret]` e todo e-mail por `someone@example.invalid`, e falha se ainda achar uma forma de credencial. Ninguém edita uma amostra à mão. O adaptador lê cada amostra e devolve o fato escrito no teste.

**E2E da solução**

1. Dublê em tudo o que sai do processo: rede, programas, `git` inclusive, e disco. O SQLite fica em memória. A pasta que passa de um módulo a outro, e a que Execução e Condução guardam, são temporárias e reais.
2. Cada módulo que fala com o GitHub tem o próprio mundo, e o provedor falso responde com o de quem chamou. O que uma pessoa faz e dois módulos veem é uma função de `src/assembly/test/` que age nos dois: integrar um PR com `Closes` fecha também a issue.
3. Reiniciar é fechar os módulos e criá-los de novo sobre os mesmos bancos e dublês.
4. Um cenário entra aqui só se o que ele prova depende de dois módulos reais.
5. Os `.feature` são em português, com os termos dos glossários. Os principais já vêm escritos na spec. O usuário revisa o texto no PR, junto do código; o ticket não para por isso.
6. **Um agente chamado sem roteiro no cenário derruba o cenário.** Não há resposta padrão para o agente.
7. Há um cenário principal por fluxo de ponta a ponta. Só o ticket que o nomeia põe ou tira a marca. Cada um tem o próprio `.feature`, porque a divisão entre processos é por arquivo. Todos juntos levam no máximo 10 s em 2 CPUs.

**`test/full/`** guarda o que só roda na validação integral. Um teste vai para lá se o ticket o nomeia, se outro que roda a cada mudança cobre a mesma promessa com menos casos, e se todos os daquela parte levam juntos no máximo 60 s. Um caso de contrato nunca vai para lá.

**Colunas calculadas de um documento:** o módulo que as tem confere, no E2E dele, que elas são iguais às do documento.

**Correção de defeito:** o PR traz um teste que falha sem a correção.

Um teste em particular roda direto: `node --test src/steering/test/application/start.test.ts`.

## Validação

| Comando                             | O que é                                                                                                                     | Serve para entregar?   |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `npm run test:fast`                 | Ciclo rápido: um subconjunto do `ci`                                                                                        | Não                    |
| `npm run test:ci [-- --base=<ref>]` | Validação por mudança. Escolhe **partes**, pelas listas de permissões, e cada parte alcançada roda todos os próprios testes | Sim, quando verde      |
| `npm run test:full`                 | Validação integral. Nunca usa a seleção. Roda no job de Release ou quando alguém a chama                                    | Condição para publicar |
| `npm run test:mutation`             | Mutação das linhas alteradas                                                                                                | Vai no corpo do PR     |

O mecanismo fica em `scripts/validation/`, com os testes ao lado. `scripts/`, `acceptance/` e `test/architecture/` têm cada um o próprio `tsconfig.json`, que só estende `tsconfig.base.json` e inclui a própria pasta, menos `scripts/validation/example/` e `test/architecture/violations/`. As duas ficam fora também do linter e dos links do repositório: quem as lê é o mecanismo de validação. Os tipos e o linter deles rodam em «tudo» e na integral.

**O que é comparado.** A diferença entre a árvore de trabalho e o ancestral comum de `HEAD` com a base: commits, edições sem commit e arquivos novos que o Git não ignora. A base é `origin/main`; num PR empilhado, `--base=<ref>` diz a branch de baixo. Vale a branch remota, mesmo que haja uma branch ou tag local com esse nome. O mecanismo não busca nada na rede. Um arquivo renomeado conta pelos dois caminhos.

**Quando não dá para saber, roda tudo:** a base não existe, não há história comum ou não há diferença nenhuma. O relatório dá o motivo. Sem a base, as mensagens de commit não são conferidas, e um aviso diz isso; no Actions, a falta dela reprova o job. Uma lista de permissões que não se lê faz a validação falhar.

**Quem é alcançado.** Uma parte é alcançada quando muda um arquivo que o `include` dela cobre: aquele caminho e tudo abaixo dele, com qualquer extensão, também o apagado. A alcançada não alcança outras. A montagem fica fora dessa regra e segue só as linhas que a citam.

| Arquivo alterado                                                                                                              | Tipos e linter                     | Testes                                                          | Classe                                                 |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------ |
| `src/<parte>/`, fora das linhas abaixo                                                                                        | A parte                            | Todos os da parte                                               | Interna                                                |
| `api/<assunto>.ts` ou `api/types.ts`                                                                                          | Quem declara e quem lista          | Todos de quem declara, e os cenários principais                 | Contrato                                               |
| `api-test/<assunto>.ts`                                                                                                       | Quem declara e quem lista          | Todos de quem declara e de quem lista, e os cenários principais | Contrato                                               |
| `src/<parte>/test/doubles/`                                                                                                   | A parte                            | Todos os da parte e os cenários principais                      | Contrato                                               |
| `src/<parte>/test/full/`                                                                                                      | A parte                            | Todos os da parte e os de `test/full/` dela                     | Interna                                                |
| `shared/<mecanismo>/`                                                                                                         | `shared/` e quem lista o mecanismo | Todos deles e todos os da montagem                              | Transversal                                            |
| `assembly/`, fora de `assembly/test/`; passos e apoio de `assembly/test/`                                                     | A montagem                         | Todos os da montagem                                            | Transversal                                            |
| `*.test.ts` ou `*.feature` em `assembly/test/`                                                                                | A montagem                         | Só o arquivo alterado                                           | Não conta, se há outros arquivos; sozinho, transversal |
| `model-definition/`                                                                                                           | —                                  | Todos os da montagem                                            | Transversal                                            |
| Documentação: `docs/`, os `.md` da raiz, o `GLOSSARY.md` e o `AGENTS.md` de cada parte                                        | —                                  | Só o teste que lê aquele guia, se houver                        | Não conta; sozinha, sem classe                         |
| Qualquer outro: configuração da raiz, dependências, `scripts/`, `test/architecture/`, violações plantadas, pasta desconhecida | Todas                              | Tudo                                                            | Transversal                                            |

- Várias linhas se somam. Entre classes misturadas, vale a mais ampla: interna, contrato, transversal. Um arquivo alterado em `src/assembly/test/full/` roda também junto de todos os da montagem.
- **Os tipos e o linter da montagem rodam em toda mudança de `src/`:** só ela acusa um `module.ts` que mudou de forma.
- **«Tudo»** são os tipos, o linter e os testes de todas as partes, os tipos e o linter de `scripts/`, `acceptance/` e `test/architecture/`, todos os da montagem e o que a coluna `ci` abaixo manda rodar em «tudo». Não inclui `test/full/`.
- Uma parte sem arquivo de teste não é executada, e o relatório diz «sem testes».
- `docs/guides/installation.md` tem um teste que o lê: o do `config.yaml` de exemplo.

| Verificação                                                                                        | `fast`                      | `ci`                                      | Integral                              |
| -------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------- | ------------------------------------- |
| Formatação                                                                                         | Repositório inteiro         | Repositório inteiro                       | Repositório inteiro                   |
| Tipos e linter; testes das partes                                                                  | Partes com arquivo alterado | Pela tabela acima                         | Todas; os testes, em execução isolada |
| Testes da montagem                                                                                 | Só o arquivo alterado       | Pela tabela acima                         | Todos                                 |
| Cobertura                                                                                          | —                           | Partes que rodam os próprios testes       | —                                     |
| Teste de arquitetura                                                                               | —                           | Toda mudança que não é só de documentação | Sim                                   |
| Violações plantadas                                                                                | —                           | Quando `shared/` muda, e em «tudo»        | Sim                                   |
| Testes de `scripts/` e de `test/architecture/`, menos a árvore de exemplo e as violações plantadas | —                           | Só em «tudo»                              | Sim                                   |
| Testes em Go, com o detector de corridas                                                           | —                           | Quando a pasta deles muda, e em «tudo»    | Sim                                   |
| `test/full/`                                                                                       | —                           | Quando a pasta muda                       | Todos                                 |
| Mensagem de commit                                                                                 | —                           | Toda mudança                              | —                                     |
| Links da documentação                                                                              | —                           | Toda mudança                              | Sim                                   |
| Duplicação                                                                                         | —                           | Partes alcançadas                         | Todas                                 |
| Provas contra provedores reais                                                                     | —                           | —                                         | Nunca                                 |

- **Complexidade:** regra do linter, limite 10, variante `modified`: um `switch` conta como um caminho.
- **Duplicação:** jscpd com 50 tokens e 5 linhas, até 3% das linhas de cada parte, sem `test/` nem `api-test/`. Entre partes, só informa.
- **Mensagem de commit:** `tipo(escopo opcional): assunto`, até 120 caracteres. Tipos: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `style`, `chore`, `build`, `ci`, `revert`. `!` marca mudança incompatível. Lê os commits do PR, menos os de merge.
- **Formatação:** o oxfmt com a configuração padrão. Reprova também o que tiraria um arquivo dela ou do linter: um arquivo versionado que o Git ignora e, em qualquer pasta, `.oxfmtrc.json`, `oxfmt.config.*`, `.prettierignore`, `.eslintignore` e `.editorconfig`.
- **Links:** todo link relativo de um `.md` aponta para um arquivo que existe no repositório.
- No `fast`, documentação não conta como arquivo alterado de uma parte. Um arquivo fora das partes só roda a formatação, e o relatório manda usar o `ci`. Sem base ou sem história comum, o `fast` falha.
- `fast` e `ci` executam tudo o que escolheram, mesmo depois de uma falha, e relatam todas.

**Execução isolada.** Na integral, para cada parte menos a montagem: copiar para uma pasta vazia a parte, o que a lista dela permite, `package.json` e `tsconfig.base.json`, ligar `node_modules`, checar os tipos e rodar os testes ali. Uma dependência escondida falha, porque o arquivo não existe.

**Um processo por parte.** Os `*.test.ts` de uma parte rodam num processo só, e partes diferentes, em paralelo, no máximo uma por CPU. Na integral, cada arquivo tem o próprio processo. O ponto de entrada é chamado com `node --test-timeout=10000`, e o limite vale para cada teste:

```ts
import { after, describe } from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const files = process.argv.slice(2);
let finished = false;
const fail = (reason: string) => {
  console.error(reason);
  process.exitCode = 1;
};
process.on("exit", () => {
  if (!finished) fail("the process ended before the tests did");
});
if (files.length === 0) throw new Error("no test file");
for (const file of files)
  await describe(file, async () => {
    await import(pathToFileURL(resolve(file)).href);
  });
after(() => {
  finished = true;
  setTimeout(() => {
    fail("the tests ended and left something open");
    process.exit();
  }, 2000).unref();
});
```

Os testes em Go rodam com `go test -race -json` e seguem as mesmas regras; ali a peça que falta é `t.Skip("missing: <peça>")`.

O ponto de entrada roda com um _reporter_ próprio, que emite uma linha por teste: arquivo, resultado, `skip`, `todo` e `expectFailure`. Quem julga é o mecanismo, que sabe se é `ci` ou integral.

**Cucumber.** Os `.feature` são divididos por arquivo, em até um processo por CPU; na integral, um processo por arquivo. Ele sai com 0 em casos de falha: o mecanismo lê as mensagens dele e só aceita uma execução com `testRunFinished` e ao menos um cenário, em que cada cenário terminou como `PASSED`. Para rodar só os principais, separa antes os arquivos que têm a marca. Enquanto não há nenhum, o relatório diz isso.

Uma `NODE_OPTIONS` do terminal não chega a nenhum programa da validação: com ela, um teste sairia sem deixar rastro.

**Um teste só conta como aprovado se passou de verdade**

| Situação                                                      | `fast` e `ci`                                         | Integral |
| ------------------------------------------------------------- | ----------------------------------------------------- | -------- |
| `skip` com motivo `contract: …`                               | Passa, e o relatório mostra                           | Idem     |
| `skip` com motivo `missing: <peças>`, só as da tabela abaixo  | Passa, e o relatório diz «não rodou: falta `<peças>`» | Falha    |
| Outro `skip`; todo `todo` e `expectFailure`                   | Falha                                                 | Falha    |
| Arquivo sem nenhum teste; `.feature` sem cenário              | Falha                                                 | Falha    |
| Arquivo ou verificação que devia rodar e não deixou resultado | Falha                                                 | Falha    |

No `ci`, o que devia rodar é o que o seletor escolheu; na integral, `git ls-files '*.test.ts' '*.feature'` e todas as verificações, menos a árvore de exemplo e as violações plantadas. Por isso, scripts de aceite e provas contra provedores reais não usam esses dois nomes.

**Peças da máquina.** `needs(…)`, de `src/shared/machine-needs/`, aceita uma ou mais. Qualquer outra falta, como Go ou `git`, é falha.

| Peça              | Sondagem                                                | Quem usa na 0.1                            |
| ----------------- | ------------------------------------------------------- | ------------------------------------------ |
| `user-namespaces` | `unshare --user --map-auto --map-root-user true`        | O programa em Go                           |
| `bubblewrap`      | `bwrap --unshare-user --unshare-pid --ro-bind / / true` | O processo de agente; a partida de verdade |
| `git-2.31`        | `/opt/git-2.31.8/bin/git --version` responde `2.31.8`   | `test/full/` de Engenharia                 |

**Tempos,** medidos por fora, da chamada ao resultado, em 2 CPUs e 4 GB:

| Execução                                                      |          Meta a quente | Teto a quente | Teto a frio |
| ------------------------------------------------------------- | ---------------------: | ------------: | ----------: |
| `fast`                                                        | Mais rápido que o `ci` |          20 s |        60 s |
| `ci`, classe interna; 20 s de meta se toca `sandbox-program/` |                   10 s |         180 s |       300 s |
| `ci`, classe contrato                                         |                   30 s |         180 s |       300 s |
| `ci`, classe transversal                                      |                  120 s |         180 s |       300 s |
| Integral                                                      |                 10 min |        10 min |      15 min |
| Mutação                                                       |                      — |        10 min |      10 min |

- **Frio:** dependências instaladas, mas uma ou mais etapas com cache ainda não preparadas. Invalidar o cache mudando a configuração não torna frio um ambiente preparado.
- **Acima da meta,** o relatório avisa e não reprova. Se a mudança introduziu a regressão, ela não está pronta para o merge até melhorar ou o usuário aceitar a exceção no PR.
- **Acima do teto,** a execução para, relata o que ficou incompleto e nunca é verde. Só se repete quando a causa é identificada e é da infraestrutura.
- Não se ganha tempo tirando cobertura, isolamento ou verificação. Só o usuário muda estes números.

**O relatório do `ci`** diz: a base, a classe e o arquivo que a definiu; cada parte alcançada, com o arquivo que a alcançou, e se rodou testes ou só tipos e linter; os cenários principais, pelo nome, e a soma do tempo deles; os casos dispensados, os «não rodou» e as exceções de cobertura; o que ficou para a integral; tempo, meta, teto, cache, CPUs e maiores custos; e, por último, as falhas. Avisa, sem falhar, quando passam de 2 s `src/execution/test/application/engine.test.ts` e `src/steering/test/application/journeys.test.ts`. Verde cobre só o que ele diz que rodou.

## Cobertura e mutação

**100% das linhas, dos ramos e das funções,** por parte, contando só os `*.test.ts` dela. Vale para os contextos, `shared/` (menos os quatro mecanismos de teste, os últimos da tabela em «Mecanismos comuns», de [Arquitetura](architecture.md)), `queries/`, `cli/` e, na 0.6, `dashboard/`. A montagem fica fora. O programa em Go não tem percentual; o relatório mostra o número.

- Conta todo `.ts` da parte, menos `api/`, `api-test/` e `test/`. Um arquivo que nenhum teste carrega conta como zero; se, retirados os tipos e os comentários, não sobra texto, não há o que cobrir.
- Não somam `test/full/` nem o E2E da solução. Mede-se no `ci`, em toda parte que roda os próprios testes.
- Se um teste da parte não rodou por falta de uma peça da máquina, a falta de cobertura é só relatada.

**Exceção,** na linha de cima da instrução, com o motivo:

```ts
// uncovered -- the schema already refuses an empty list
if (profiles.length === 0) throw new Error("no profile");
```

1. Alcança a linha seguinte e as consecutivas com recuo maior que o do comentário, mais a que fecha o bloco no mesmo recuo. Na primeira linha de um bloco de controle, vale para o bloco inteiro.
2. Sobre função, método ou classe, falha. Também falha a que não cobre nada descoberto.
3. Só há dois motivos: o compilador exige o código, mas o tipo ou uma conferência anterior torna o caminho impossível; ou o caminho só acontece por uma falha da máquina que nem um dublê provoca.
4. Não precisa do ticket. O relatório lista cada uma, e a revisão do PR julga.

**Mutação.** `npm run test:mutation`, fora do `fast`, do `ci` e da integral. Quem implementa a roda uma vez, com o `ci` verde, antes de abrir o PR.

- Altera as linhas que a mudança acrescentou ou alterou, com a mesma base do `ci`. Alcança `src/`, menos `test/`, `api/`, `assembly/`, `contract-cases/`, `machine-needs/`, o programa em Go e os casos; de `api-test/` entra só o substituto. Não altera textos.
- Julgam os `*.test.ts` da parte do arquivo, menos `test/full/`. Sem nenhum, o comando diz «sem testes» e sai com 1.
- **Sobrevivente:** quem implementa escreve um teste que o acuse, ou explica no corpo do PR por que ele não importa. Não há lista de exceções no repositório.
- Para aos 10 minutos e diz «incompleta», o que não impede o PR. Sai com 1 se há sobrevivente, se ficou incompleta, se falta a base ou se os testes já falhavam. Sem código a alterar, sai com 0.
- `npm run test:mutation -- --part=<parte>` roda uma parte inteira, a pedido.
- Ferramenta: Stryker 10 com `tap-runner`, `coverageAnalysis: 'perTest'`, `tap.nodeArgs: ['--test-reporter=tap']`, `tap.forceBail: true`, `disableTypeChecks: false`, `mutator.excludedMutations: ['StringLiteral']` e `tempDirName` fora da árvore.
