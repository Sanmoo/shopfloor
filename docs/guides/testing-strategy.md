# Estratégia de testes

Como cada módulo é testado, o que cada comando de validação roda e o que reprova uma mudança. As partes, os contratos e os mecanismos estão em [Arquitetura](architecture.md).

## Vocabulário

São termos da engenharia. Os do produto ficam no `GLOSSARY.md` do módulo dono.

| Termo                               | Quer dizer                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Contexto, módulo**                | Uma área do produto com linguagem, dados e contratos próprios. Cada contexto é um módulo, num pacote de `packages/`. São oito; seis nascem na 0.1                                                      |
| **Parte**                           | Um pacote de `packages/`, com o nome `@factory/<parte>`. **Módulo:** a parte de um contexto, como `packages/resources/`. **Montagem:** `packages/assembly/`, que cria os módulos e liga uns aos outros |
| **Contrato**                        | O que um módulo promete aos outros: a pasta `src/api/` dele, com os comentários e os casos                                                                                                             |
| **Assunto**                         | Um arquivo de `api/`                                                                                                                                                                                   |
| **Contrato fornecido**              | Quem declara também implementa                                                                                                                                                                         |
| **Contrato invertido**              | Quem declara usa, e um ou mais módulos de cima implementam                                                                                                                                             |
| **Caso do contrato**                | Teste de uma promessa, que serve a qualquer implementação do assunto. Fica em `api-test/`                                                                                                              |
| **Substituto** (`<assunto>StandIn`) | Implementação pequena de um contrato, para os testes dos outros módulos. **Real:** a que vai para a Release                                                                                            |
| **Dublê**                           | Implementação em memória de uma porta do próprio módulo, só para testes                                                                                                                                |
| **Mecanismo**                       | Uma subpasta de `packages/shared/src/`, escrita aqui como `shared/clock/`                                                                                                                              |
| **Defeito**                         | Exceção que nenhum contrato prevê. Recusa e «sem conclusão» são respostas, e não defeito                                                                                                               |
| **Laço de trabalho**                | O código comum que executa as operações pendentes de um módulo                                                                                                                                         |
| **Operação**                        | Um trabalho que o laço executa, sobre um **objeto**, como um Trabalho. O par objeto e nome a identifica                                                                                                |
| **Região protegida**                | Trecho em que um fato de um módulo não muda, para outro poder gravar com base nele                                                                                                                     |
| **E2E do módulo**                   | Teste do módulo inteiro, com os adaptadores reais dele. Os vizinhos são substitutos                                                                                                                    |
| **E2E da solução**                  | Teste dos módulos reais juntos, num processo só, com dublê em tudo o que sai do processo                                                                                                               |
| **Cenário principal**               | Cenário do E2E da solução com a marca `@principal`: um por fluxo de ponta a ponta, no caminho que dá certo                                                                                             |
| **Etapa**                           | Uma das quinze entregas do plano, da 0.1 à 1.0, pelo número e pelo nome                                                                                                                                |
| **Validação por mudança**           | `npm run test:ci`. Verde é condição para o merge                                                                                                                                                       |
| **Validação integral**              | `npm run test:full`: tudo, sem seleção e sem cache. Verde é condição para publicar                                                                                                                     |
| **Tarefa**                          | O que o Turborepo roda de uma vez num pacote, como os tipos ou os testes. O `turbo.json` diz de que arquivos cada uma depende                                                                          |
| **Aceite**                          | Os cenários que rodam numa Instalação real, com serviços reais                                                                                                                                         |

## Como todo módulo é testado

| Nível              | O que testa                                                     | O que é real                                                                                  | Onde                      |
| ------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------- |
| Unidade, domínio   | Funções puras                                                   | Não há dependência                                                                            | `test/domain/`            |
| Unidade, aplicação | Casos de uso                                                    | Nada: dublês e substitutos                                                                    | `test/application/`       |
| E2E do módulo      | Os casos de contrato no real e os cenários principais do módulo | SQLite em memória, pasta temporária e `git` local                                             | `test/e2e/`               |
| Adaptador          | Só os caminhos que o E2E do módulo não alcança                  | Nada, salvo quando o que se prova é o comportamento da dependência; um comentário diz por quê | `test/adapters/`          |
| E2E da solução     | A cooperação entre os módulos                                   | Os módulos e o SQLite em memória                                                              | `packages/assembly/test/` |

1. **Ordem de escrita:** domínio, aplicação e E2E do módulo; medir a cobertura; só o que faltou nos adaptadores ganha teste próprio.
2. **Todo teste confere o resultado ou o estado que ficou,** e não quais funções foram chamadas. A exceção é provar que algo não foi chamado, ou em que ordem, quando essa é a regra.
3. O relógio é sempre o controlado. O que roda só em memória, como `region/`, `retry/` e um leitor puro, não ganha dublê.
4. O teste de aplicação cria os casos de uso direto, sem `create<Módulo>`. Para o trabalho do laço, chama `plan` e executa as operações uma a uma. O laço ligado só aparece no E2E do módulo.
5. Um teste usa o próprio módulo e, dos outros de que ele depende, só os tipos e o `api-test/`. O que precisa de dois módulos reais fica em `packages/assembly/test/`, a única parte que importa `test/doubles/` de outra.
6. Um teste não deixa estado global, só lê a própria parte, os pacotes que ela declara e pastas temporárias, salvo o que o `turbo.json` declara em `inputs`, e não deixa nada aberto. Quem precisa encerrar um processo inicia um processo filho.
7. Todo teste de uma parte roda quando ela é alcançada.

**Dublês.** Um por porta, em `test/doubles/`, com estado, como um banco pequeno. O do repositório guarda um valor imutável, sem copiar na leitura.

**Queda.** Toda gravação durável é uma chamada de porta própria, que acontece inteira ou não acontece. Os dublês de um teste dividem um contador de gravações. O teste roda o ato uma vez e conta N; depois o repete N + 1 vezes, e na repetição k só as k primeiras gravações acontecem, e daí em diante toda chamada lança. Ele descarta os casos de uso, cria outros sobre os mesmos dublês, recupera como a partida faria e confere. Cada escrita num provedor externo é mais um ponto de parada: o pedido foi feito, e a resposta se perdeu. O módulo que aceita atos com o Controlador parado prova também a queda seguida de um ato do time antes da partida.

**Acontecimento concorrente.** O teste faz algo «ao mesmo tempo» de dentro de um dublê, por um `AsyncLocalStorage.snapshot()` tirado antes do ato, e espera ali mesmo. Se o acontecimento precisa da região que o ato tem aberta, o teste espera depois do ato.

**Banco.** Os testes usam `memoryDatabase`. O banco em arquivo só aparece nos testes de `shared/sqlite/`, nos da montagem sobre os próprios arquivos e no **teste de abertura**, um por módulo: cria os registros numa pasta temporária, chama `migrateRecords` e `recordsVersion`, cria o módulo sem o segundo parâmetro, lê algo e fecha.

**Exceção ao real.** Num caso de contrato, uma porta externa pode ser dublê quando o contrato não promete nada sobre ela e um cenário do E2E do módulo prova o adaptador real. Num provedor pago, as amostras gravadas e uma passada na conta real ficam no lugar desse cenário. A spec do módulo a nomeia.

**Quem fala com o GitHub testa com a peça verdadeira,** ligada a `provider-double`. O módulo escreve só os dados do mundo dele. As respostas que o esquema oficial não cobre (REST, `git push`, corpos de erro) ficam em `test/samples/<etapa>/<nome>.json`, com pedido, status, cabeçalhos lidos e corpo. Quem as grava é o roteiro que uma pessoa roda contra o GitHub real. Ele troca toda credencial por `[secret]` e todo e-mail por `someone@example.invalid`, e falha se ainda achar uma forma de credencial. Ninguém edita uma amostra à mão. O adaptador lê cada amostra e devolve o fato escrito no teste.

**E2E da solução**

1. Dublê em tudo o que sai do processo: rede, programas, `git` inclusive, e disco. O SQLite fica em memória. A pasta que passa de um módulo a outro, e a que Execução e Condução guardam, são temporárias e reais.
2. Cada módulo que fala com o GitHub tem o próprio mundo, e o provedor falso responde com o de quem chamou. O que uma pessoa faz e dois módulos veem é uma função de `packages/assembly/test/` que age nos dois: integrar um PR com `Closes` fecha também a issue.
3. Reiniciar é fechar os módulos e criá-los de novo sobre os mesmos bancos e dublês.
4. Um cenário entra aqui só se o que ele prova depende de dois módulos reais.
5. Os `.feature` são em português, com os termos dos glossários. Os principais já vêm escritos na spec. O usuário revisa o texto no PR, junto do código; o ticket não para por isso.
6. **Um agente chamado sem roteiro no cenário derruba o cenário.** Não há resposta padrão para o agente.
7. Há um cenário principal por fluxo de ponta a ponta. Só o ticket que o nomeia põe ou tira a marca. Cada um tem o próprio `.feature`, porque a divisão entre processos é por arquivo.

**Colunas calculadas de um documento:** o módulo que as tem confere, no E2E dele, que elas são iguais às do documento.

**Correção de defeito:** o PR traz um teste que falha sem a correção.

Um teste em particular roda direto: `node --test packages/steering/test/application/start.test.ts`.

**O que tem teste.** O código do produto, em `packages/`, sempre tem teste. Uma ferramenta de desenvolvimento só tem quando um erro nela aprovaria tudo em silêncio ou vazaria um segredo; nas outras, e na configuração, quem muda mostra no PR que funciona.

## Validação

| Comando                             | O que é                                                                           | Limite |
| ----------------------------------- | --------------------------------------------------------------------------------- | -----: |
| `npm run test:ci [-- --base=<ref>]` | Validação por mudança. Verde é condição para o merge                              |  5 min |
| `npm run test:full`                 | Validação integral: tudo, sem seleção e sem cache. Verde é condição para publicar | 15 min |

A base é um argumento, e não uma variável de ambiente: uma variável esquecida no terminal faria a validação seguinte rodar menos. Com o cache, repetir o `test:ci` só roda o que mudou desde a última vez que passou.

O limite é um só por comando, contado do começo ao fim. Passou, a execução para, encerra os processos e reprova. Só o usuário muda estes números. Não se ganha tempo tirando cobertura ou verificação.

**O Turborepo escolhe e executa.** O `turbo.json` diz de que arquivos cada tarefa depende. Ele compara a árvore de trabalho com o ancestral comum da base, contando commits, edições sem commit, arquivos novos e apagados. A base é `origin/main`; num PR empilhado, `--base=<ref>` diz a branch de baixo. Uma base que não existe é falha, e também não haver diferença nenhuma: nada seria validado. Nada é buscado na rede.

| O que muda                                                                                                                              | Tipos                               | Testes                               |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------ |
| Interno de uma parte                                                                                                                    | Ela e a montagem                    | Todos os dela                        |
| `src/api/` de uma parte                                                                                                                 | Ela, quem depende dela e a montagem | Todos os dela                        |
| `api-test/` de uma parte                                                                                                                | Ela, quem depende dela e a montagem | Todos os dela e de quem depende dela |
| `test/doubles/` de uma parte                                                                                                            | Ela e a montagem                    | Todos os dela                        |
| `packages/shared/src/`                                                                                                                  | Todas                               | Todos                                |
| `packages/assembly/`                                                                                                                    | A montagem                          | Todos os da montagem                 |
| `model-definition/`                                                                                                                     | —                                   | Todos os da montagem                 |
| `scripts/validation/`, `test/architecture/`                                                                                             | Eles mesmos                         | Os que dependem da peça que mudou    |
| `.github/`, `package.json` da raiz, `.gitignore`, lockfile, `.npmrc`, `mise.toml`, `tsconfig.base.json`, `.oxlintrc.json`, `turbo.json` | Todas                               | Tudo                                 |
| Só documentação                                                                                                                         | —                                   | Nenhum, salvo o que lê aquele guia   |

- Várias linhas se somam.
- **«Tudo»** são todos os testes, os em Go inclusive. Os testes em Go rodam também quando a pasta deles muda.
- **Documentação:** `docs/`, os `.md` da raiz, o `GLOSSARY.md` e o `AGENTS.md` de cada parte. `docs/guides/installation.md` tem um teste que o lê: o do `config.yaml` de exemplo.

**No repositório inteiro, a cada `test:ci`,** porque levam segundos: formatação, linter, teste de arquitetura, links, duplicação e mensagem de commit.

O `test:full` roda no job de Release ou quando alguém o chama: todos os tipos, «Tudo» e as verificações do repositório inteiro, menos a mensagem de commit. As provas contra provedores reais não rodam em nenhum dos dois. O `test:ci` executa tudo o que escolheu, mesmo depois de uma falha, e mostra todas.

- **Complexidade:** regra do linter, limite 10, variante `modified`: um `switch` conta como um caminho.
- **Duplicação:** jscpd com 50 tokens e 5 linhas, até 3% das linhas de cada parte, sem `test/` nem `api-test/`. Entre partes, só informa.
- **Mensagem de commit:** `tipo(escopo opcional): assunto`, até 120 caracteres. Tipos: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `style`, `chore`, `build`, `ci`, `revert`. `!` marca mudança incompatível. Lê os commits do PR, menos os de merge.
- **Formatação:** o oxfmt com a configuração padrão. Reprova também o que tiraria um arquivo dela ou do linter: um arquivo versionado que o Git ignora e, em qualquer pasta, `.oxfmtrc.json`, `oxfmt.config.*`, `.prettierignore`, `.eslintignore` e `.editorconfig`.
- **Links:** todo link relativo de um `.md` aponta para um arquivo que existe no repositório.

**Como o `turbo.json` diz isso.** Quatro tarefas não têm script, e só levam a mudança a quem depende do pacote: `api`, `cases`, `doubles` e `source`. As outras são as que rodam. Só duas partes têm um `turbo.json` próprio, na forma que o teste de arquitetura confere: `shared`, em que todo o `src/` é público, e `assembly`, que vê o interior de todas e lê `model-definition/` e o guia de instalação. O que está instalado também conta para o cache, por `node_modules/.package-lock.json`: o que passou com um `node_modules` velho não vale depois do `npm ci`.

**O que continua nosso.** O Turborepo só sabe se um comando saiu com 0. A tarefa `test` de cada parte chama `scripts/validation/`, que:

- roda os `*.test.ts` da parte num processo só, com o ponto de entrada e o _reporter_ abaixo;
- julga por «Um teste só conta como aprovado se passou de verdade»;
- mede a cobertura, com as regras de «Cobertura».

Os pacotes de `scripts/`, `test/architecture/` e `acceptance/` também são do monorepo, mas não são partes: mexer num deles roda os tipos e os testes dele, além do que a tabela diz. Os testes que têm ficam ao lado do código. O `tsconfig.json` de cada um só estende `tsconfig.base.json` e inclui a própria pasta.

**Regras do cache**

1. Só entra no cache o que passou.
2. Um teste só lê a própria parte, os pacotes que declara e pastas temporárias. O que ele lê de fora é declarado em `inputs`, no `turbo.json`. Sem isso, o cache daria um falso verde. Os testes da montagem executam o código de todas as partes, e por isso nunca vêm do cache.
3. As tarefas só recebem as variáveis de ambiente declaradas. Uma `NODE_OPTIONS` esquecida no terminal não chega aos testes.
4. `test:full` ignora o cache.
5. A seleção usa `affectedUsingTaskInputs`, que o Turborepo ainda marca como opção futura. A versão dele é fixa e só muda por PR próprio.

**Um processo por parte.** Partes diferentes rodam em paralelo, no máximo uma por CPU. O ponto de entrada é chamado com `node --test-timeout=10000`, e o limite vale para cada teste:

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

Os testes em Go rodam com `go test -race -json` e seguem as mesmas regras.

O ponto de entrada roda com um _reporter_ próprio, que emite uma linha por teste: arquivo, resultado, `skip`, `todo` e `expectFailure`. Quem julga é o mecanismo.

**Um teste só conta como aprovado se passou de verdade**

| Situação                                                      | Resultado, no `ci` e na integral |
| ------------------------------------------------------------- | -------------------------------- |
| `skip` com motivo `contract: …`                               | Passa                            |
| Outro `skip`; todo `todo` e `expectFailure`                   | Falha                            |
| Arquivo sem nenhum teste                                      | Falha                            |
| Arquivo ou verificação que devia rodar e não deixou resultado | Falha                            |

O que devia rodar são todos os `*.test.ts` da pasta que a tarefa cobre, e o teste de arquitetura confere que toda pasta com um deles é de alguma tarefa. Por isso, scripts de aceite e provas contra provedores reais não usam esse nome. Um `.feature` é recusado até haver uma tarefa que o rode.

**O que falta na máquina é falha.** Um teste não se pula porque um programa não está instalado: ele quebra, e a validação reprova. O `AGENTS.md` diz o que a máquina precisa ter.

**Saída.** A do Turborepo, com o texto só das tarefas que falharam, e as falhas por último. Numa execução verde, os casos dispensados e as exceções de cobertura não aparecem: quem revisa os vê no diff, com o motivo.

## Cobertura

**100% das linhas, dos ramos e das funções,** por parte, contando só os `*.test.ts` dela. Vale para os contextos, `shared/` (menos os três mecanismos de teste, os últimos da tabela em «Mecanismos comuns», de [Arquitetura](architecture.md)), `queries/`, `cli/` e, na 0.6, `dashboard/`. A montagem fica fora. O programa em Go não tem percentual.

- Conta todo `.ts` de `src/` da parte, menos `src/api/`. Um arquivo que nenhum teste carrega conta como zero, também numa parte sem teste nenhum; se, retirados os tipos e os comentários, não sobra texto, não há o que cobrir.
- O E2E da solução não soma. Quem mede é o Node, na tarefa `test` de cada parte.

**Exceção,** na linha de cima da instrução, com o motivo num comentário antes:

```ts
// The schema already refuses an empty list.
/* node:coverage ignore next */
if (profiles.length === 0) throw new Error("no profile");
```

1. Vale para a linha seguinte ou, com `ignore next <n>`, para as `n` seguintes. A forma `node:coverage disable` é recusada.
2. Só há dois motivos: o compilador exige o código, mas o tipo ou uma conferência anterior torna o caminho impossível; ou o caminho só acontece por uma falha da máquina que nem um dublê provoca.
3. Não precisa do ticket. A revisão do PR julga cada uma, pelo diff.
