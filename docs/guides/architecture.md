# Arquitetura

As regras que valem para todo módulo. Como testar está em [Estratégia de testes](testing-strategy.md).

## Vocabulário

São termos da engenharia. Os do produto ficam no `GLOSSARY.md` do módulo dono.

| Termo                               | Quer dizer                                                                                                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Contexto, módulo**                | Uma área do produto com linguagem, dados e contratos próprios. Cada contexto é um módulo, num pacote de `packages/`. São oito; seis nascem na 0.1                 |
| **Parte**                           | Qualquer pacote de «Partes do programa», módulos inclusive. O nome dele é `@factory/<parte>`                                                                      |
| **Montagem**                        | A parte que cria os módulos e liga uns aos outros: `packages/assembly/`                                                                                           |
| **Contrato**                        | O que um módulo promete aos outros: a pasta `src/api/` dele, com os comentários e os casos                                                                        |
| **Assunto**                         | Um arquivo de `api/`                                                                                                                                              |
| **Contrato fornecido**              | Quem declara também implementa                                                                                                                                    |
| **Contrato invertido**              | Quem declara usa, e um ou mais módulos de cima implementam                                                                                                        |
| **Caso do contrato**                | Teste de uma promessa, que serve a qualquer implementação do assunto. Fica em `api-test/`                                                                         |
| **Substituto** (`<assunto>StandIn`) | Implementação pequena de um contrato, para os testes dos outros módulos. **Real:** a que vai para a Release                                                       |
| **Dublê**                           | Implementação em memória de uma porta do próprio módulo, só para testes                                                                                           |
| **Mecanismo**                       | Uma subpasta de `packages/shared/src/`, escrita aqui como `shared/clock/`                                                                                         |
| **Defeito**                         | Exceção que nenhum contrato prevê. Recusa e «sem conclusão» são respostas, e não defeito                                                                          |
| **Laço de trabalho**                | O código comum que executa as operações pendentes de um módulo                                                                                                    |
| **Operação**                        | Um trabalho que o laço executa, sobre um **objeto**, como um Trabalho. O par objeto e nome a identifica                                                           |
| **Marca** (`mark`)                  | O que foi pedido a uma operação. A mesma marca devida outra vez quer dizer que nada avançou                                                                       |
| **Mutex**                           | Fila em que só entra um trabalho por vez: enquanto um módulo grava com base num fato de outro, esse fato não muda                                                 |
| **E2E da solução**                  | Teste dos módulos reais juntos, num processo só, com dublê em tudo o que sai do processo                                                                          |
| **Etapa**                           | Uma das quinze entregas do plano, da 0.1 à 1.0, pelo número e pelo nome                                                                                           |
| **Conta, credencial**               | Os dados com que a Factory entra num provedor; a identidade sobre a qual ele aplica os limites. No GitHub, o App                                                  |
| **Balde** (`bucket`)                | Uma cota de uma credencial. No GitHub são três: `core` (REST), `graphql` e `app` (instalação, token e identidade)                                                 |
| **Janela de limite** (`window`)     | O intervalo em que nada sai num balde ou numa credencial, porque o provedor sinalizou limite                                                                      |
| **Finalidade** (`purpose`)          | Por que uma requisição é feita: leitura do ciclo, varredura, sob demanda, verificação antes de efeito, efeito, conferência de efeito incerto ou leitura do agente |
| **Versão**                          | O número que o job de Release calcula pelos commits. Pode se afastar do número da etapa                                                                           |

## Garantias que nenhuma Release dispensa

1. O agente não recebe credencial privilegiada. Push, PR, comentário e label são atos da Factory.
2. A Factory não faz merge antes da 0.13.
3. Um commit aceito é preservado na Instalação antes de qualquer passo que possa perdê-lo. Progresso recuperável não é descartado sozinho: se preservar falha, a Sandbox e a Vaga ficam até o time reparar a causa ou autorizar o descarte.
4. Um reinício confere os efeitos externos incertos antes de prosseguir. Nada se duplica nem se perde em silêncio.
5. Toda atividade tem limites finitos, e todo Trabalho tem limite total. A atividade de agente tem limite de tempo, de Tentativas e de consumo; «publicar» tem só Tentativas, e as esperas dela têm calendário fixo.
6. O time sempre consegue parar e cancelar um Trabalho, pelo Ticket e pela CLI.
7. Cada Trabalho registra o que foi admitido, com qual Definição, o que foi feito e quanto consumiu.
8. Texto de terceiros nunca vale como autorização.

## Quem autoriza

- Quem tem acesso administrativo à Instalação é de confiança. A Factory não tem cadastro nem permissão por pessoa: registra a identidade que observa.
- O time delega ao aplicar a Definição. O processo dela diz tudo o que a Factory pode fazer; skill, subagente ou ferramenta não ampliam isso.
- Uma proibição vence uma permissão. Um fato necessário que a Factory não conhece impede o ato, mas não prova que a autorização acabou.

## Stack

| Assunto               | Escolha                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linguagem e execução  | TypeScript em tudo o que roda na Instalação. O Node roda os `.ts` direto: não há JavaScript gerado, nem em desenvolvimento nem na Release                                   |
| Node                  | `>= 26.15.1 < 27`. O `mise.toml` traz `26.15.1`, o piso da faixa.                                                                                                           |
| Monorepo              | npm workspaces, com `install-strategy=linked` no `.npmrc`; o Turborepo escolhe e executa as tarefas                                                                         |
| Tipos                 | TypeScript 7, `tsc --noEmit`, incremental, com `composite`, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride` e `erasableSyntaxOnly` |
| Linter e formatador   | oxlint com regras de tipos; oxfmt                                                                                                                                           |
| Testes                | Vitest. Os cenários são em Gherkin: o parser e as expressões são os do Cucumber, e quem roda é o Vitest                                                                     |
| Banco                 | SQLite, pelo `node:sqlite`, com SQL escrito à mão. Sem ORM                                                                                                                  |
| Dados que vêm de fora | `zod`: arquivos do time, respostas de provedores, mensagens do processo de agente e texto produzido na Sandbox. O registro do próprio módulo não é dado de fora             |
| HTTP e Git            | `fetch` do Node; o programa `git` da máquina. O programa `gh` não é usado                                                                                                   |
| Só em desenvolvimento | Turborepo, jscpd, commitlint, git-cliff, Stryker, `graphql`, `@octokit/graphql-schema`, `@cucumber/gherkin`, `@cucumber/cucumber-expressions`                               |

- Todo import relativo leva `.ts`; entre partes, o import é pelo nome do pacote. `enum`, `namespace` com código, propriedade declarada no construtor, alias em `import` e decorator são proibidos.
- O Node recusa `.ts` de dentro de `node_modules`: o código da Factory nunca é copiado para lá.
- As versões exatas ficam no lockfile. TypeScript, oxlint, oxfmt, Turborepo, Vitest, os dois pacotes do Cucumber, Pi e a ponte só mudam por PR próprio.
- Não há framework web nem injeção de dependências. Uma biblioteca fora desta tabela pertence a um contexto só, fica atrás de um adaptador dele e está na spec dele.
- A única parte em outra linguagem é o programa em Go que verifica e opera a Sandbox, em `packages/resources/src/adapters/sandbox-program/`. Quem o traz é Recursos.

## Partes do programa

O repositório é um monorepo de npm workspaces. Cada parte é um pacote privado, em `packages/<parte>/`, com o nome `@factory/<parte>`, e só depende de partes de posição menor. A tabela inteira existe desde a 0.1.

| Posição | Pacote                                                                              | De que pode depender                                            |
| ------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 0       | `shared`                                                                            | Nenhuma outra parte                                             |
| 1 a 6   | `administration`, `definition`, `resources`, `execution`, `engineering`, `steering` | `shared` e os contextos de posição menor                        |
| 7, 8    | `retrospective` (0.10), `experimentation` (0.14)                                    | Idem                                                            |
| 9       | `queries`                                                                           | Os contextos e, de `shared`, só `clock`, `log` e `display-time` |
| 10      | `cli`, `dashboard` (0.6); um não depende do outro                                   | `shared`, `queries` e, só a `cli`, os contextos                 |
| 11      | `assembly`                                                                          | Tudo. Só ela importa `@factory/<parte>/module`                  |

- Os nomes das partes valem também em `records/`.
- O código em `packages/` é só `.ts`, com duas exceções: `packages/assembly/src/factory.mjs` e o programa em Go.
- Parte nova, troca de posição, mecanismo novo e mutex novo são decisões de arquitetura.

**Estrutura de um contexto**

```text
packages/resources/
├── package.json       # o que é público e de que depende
├── tsconfig.json      # só `extends` e `"include": ["."]`; em Execução e na montagem, também `skipLibCheck`, pelos tipos do Pi
├── GLOSSARY.md
├── src/
│   ├── api/
│   ├── domain/
│   ├── application/
│   ├── adapters/
│   └── module.ts
├── api-test/
└── test/
```

`src/` é o que vai na Release.

| Pasta              | O que tem                                                                                   | Pode importar                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/api/`         | O contrato, só tipos                                                                        | Só a própria `api/`                                                                                                                 |
| `api-test/`        | Casos e substituto de cada assunto                                                          | A `api/` do mesmo assunto, `api/types.ts`, `shared/contract-tests/`, `node:*` menos `node:sqlite`, e bibliotecas de desenvolvimento |
| `src/domain/`      | Regras de negócio                                                                           | `domain/`, a própria `api/`, e `retry` e `display-time` de `shared/`                                                                |
| `src/application/` | Casos de uso e as portas, que os adaptadores implementam                                    | O mesmo que `domain/`, `application/` e a `api/` das partes de que depende                                                          |
| `src/adapters/`    | Banco, rede, arquivos e processos                                                           | Tudo do módulo menos `test/`, a `api/` das partes de que depende, `shared/`, `node:*` e as bibliotecas permitidas                   |
| `src/module.ts`    | Cria o módulo com o que a montagem entrega                                                  | Como `adapters/`                                                                                                                    |
| `test/`            | `domain/`, `application/`, `e2e/`, `adapters/`, `doubles/` e, onde há, `samples/` e `real/` | Tudo do módulo, `node:*` e o que o pacote declara; dos outros módulos, só `api/` e `api-test/`                                      |

O `package.json` tem esta forma. Aqui, só com parte das dependências:

```json
{
  "name": "@factory/steering",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "types": "tsc -p . --pretty false",
    "test": "vitest run --config ../../vitest.config.ts",
    "duplication": "jscpd --threshold 3 src"
  },
  "exports": {
    "./api/*": "./src/api/*.ts",
    "./api-test/*": "./api-test/*.ts",
    "./module": "./src/module.ts",
    "./test/doubles/*": "./test/doubles/*.ts"
  },
  "dependencies": {
    "@factory/shared": "*",
    "@factory/resources": "*",
    "zod": "4.1.0"
  },
  "devDependencies": {
    "vitest": "5.1.2"
  }
}
```

- Uma pasta pode não existir. Não há código do módulo fora destas.
- `domain/` e `application/` só usam a linguagem: nem relógio, temporizador, sorteio, rede, `process`, `node:*` ou biblioteca. `Date` é proibido por inteiro ali, também como tipo; conta com instantes usa `Temporal`, sem `Temporal.Now`.
- **Em todo o `packages/`,** `globalThis`, `Date`, `Temporal.Now`, `performance`, temporizadores e `AbortSignal.timeout` só existem em `test/`, `shared/clock/` e `shared/command/`. A exceção é `factory.mjs`, em «Quem impõe as fronteiras». Um módulo recebe o relógio da montagem.
- **Rede.** `fetch`, `WebSocket`, `node:http`, `node:https`, `node:net` e `node:tls` são proibidos em Definição, Execução, Engenharia e Condução, fora de `test/`.
- **Bibliotecas:** `zod` em `adapters/` e `module.ts` de todo contexto, e em `cli/`; `yaml` em Administração e Definição; o SDK da Lizard e a `undici` em Recursos; o Pi e a ponte em Execução; `graphql` e `@octokit/graphql-schema` só em `shared/github-fake/`; `@cucumber/gherkin` e `@cucumber/cucumber-expressions` só em `shared/scenarios/`; o Vitest, dentro de `src/`, só em `shared/contract-tests/` e `shared/scenarios/`. Um teste pode usar qualquer biblioteca de desenvolvimento que a parte declara.
- `shared` expõe um caminho por mecanismo: `"./*": "./src/*/index.ts"`. Um mecanismo pode importar `node:*` e outro mecanismo, e os testes dele ficam em `packages/shared/test/<mecanismo>/`. `retry/` e `display-time/` são cálculo puro: nem relógio, `node:*`, biblioteca nem outro mecanismo.
- Não há ciclo entre arquivos, nem só de tipos.

## Dependências entre partes

1. **`exports` diz o que é público.** O resto do pacote não é importável: o Node e o `tsc` recusam.
2. **`dependencies` diz quem usa quem.** Um pacote só enxerga o que declara, entre partes e entre bibliotecas, porque o `.npmrc` traz `install-strategy=linked`. A exceção são as ferramentas da raiz, que todos alcançam; por isso, a raiz só declara ferramentas, e o `turbo boundaries` recusa um import que o `package.json` do pacote não declara. Toda parte declara o `vitest` em `devDependencies`.
3. **Dentro da parte,** import relativo, com `.ts`. **Entre partes,** pelo nome do pacote: `import type { Slots } from '@factory/resources/api/slots'`. Um caminho relativo que sai do pacote não compila: `composite`, ligado em `tsconfig.base.json`, recusa o arquivo, com `TS6307`.
4. **Uma dependência nova só entra se o ticket a nomeia,** seja de outra parte ou de uma biblioteca. Quem precisa de uma que o ticket não nomeia para e pergunta. O mesmo vale para alterar um arquivo de `api/`.
5. A permissão é por contexto, e não por assunto. A tabela «Assuntos usados na 0.1», da spec, é desenho: nenhuma ferramenta a confere.
6. Para saber quem usa um assunto: `rg '@factory/resources/api/slots' packages`.

## O contrato: `api/`

1. **Um arquivo por assunto,** em `packages/<parte>/src/api/<assunto>.ts`, sem subpasta e com nome em inglês, único em todo o `packages/`. Critério para dividir: um arquivo não tem função que algum dos consumidores não possa usar.
2. **Só tipos.** Nenhum código executável, constante ou classe. Tipos comuns a vários assuntos ficam em `api/types.ts`, sem funções.
3. **Só importa a própria `api/`.** Um arquivo não repassa tipos de outro módulo.
4. **Toda função devolve `Promise`,** e recebe no máximo um argumento, um objeto simples. A resposta de outro módulo não pode ser usada dentro de uma transação, que é síncrona.
5. **Dados simples e `readonly`:** texto, número, booleano, nulo, lista, objeto e bytes. Nunca entidade, conexão, SQL ou função. A exceção aos itens 4 e 5 é a função que segura um mutex, que recebe outra função.
6. **Toda resposta é um objeto com `kind`,** mesmo quando só há uma possível. Recusa e «sem conclusão» são respostas. Uma exceção é sempre defeito: quem chamou não a lê como recusa nem conclui que o efeito não aconteceu.
7. **Uma diferença que muda a reação de quem chama é outro `kind`,** e não um campo.
8. **Uma resposta com mais de um `kind` é tratada com `switch` que lista todos, sem `default`.** Um `switch` sobre texto livre pode ter `default`.
9. **Um pedido com variantes vira uma função por variante.** É variante quando mudam os campos do pedido ou as respostas possíveis. A única exceção é `ticket-commands.give`, de Condução, que recebe o texto do comando.
10. **Entre partes, só `import type`.** Fogem disso `shared`, a montagem e os testes que importam `api-test/`.

**Contrato invertido.** Quando um módulo precisa de algo que só um módulo acima sabe, ele declara a necessidade na própria `api/`, e o de cima a implementa. Exemplo: Engenharia declara `packages/engineering/src/api/work-authorization.ts`; Condução importa esse assunto e o implementa; a montagem entrega a implementação a Engenharia. Quem importa em `src/` um assunto invertido o implementa, e roda os casos dele no real. A exceção é a montagem. Um aviso para cima segue a mesma forma. Para baixo, quem avisa chama a função que o outro já expõe.

**Arquivo ou pasta grande passa por contrato como caminho emprestado.** O dono não o altera nem apaga enquanto o empréstimo vale. Na entrada, quem recebe só lê e copia o que quiser guardar; vale durante a chamada, salvo outro prazo no contrato. Na resposta, quem chama informa uma pasta vazia sua, ou o dono devolve um caminho, com o prazo e o SHA-256.

**Dados**

1. A montagem entrega a cada módulo só `records/<módulo>/`. O banco é `records.db`; o resto da pasta é conteúdo do módulo. Nenhum módulo abre a pasta de outro.
2. Caminhos de fora de `records/` vão só a quem precisa: a raiz, o `config.yaml` e `state.json`, a Administração; a pasta de credenciais, a Administração e Recursos; a chave do GitHub App, à peça do GitHub, pela conta que Administração devolve. O valor de uma credencial nunca passa por `api/`.
3. Só `shared/sqlite/` importa `node:sqlite`. Nos contextos, `node:fs` só aparece em `adapters/` e `module.ts`, fora de `test/`.
4. **Ordem de gravação.** O arquivo ou o commit fica em disco primeiro; só depois a transação grava a referência. Uma queda no meio deixa no máximo um arquivo sem referência.
5. **Sobras de uma queda** saem só na partida, em `recover`, antes de o módulo aceitar gravações.

## Mudar um contrato

Um módulo promete aos outros só o que está **escrito**: os tipos; o comentário de cada função, com o que o tipo não mostra (o que cada resposta garante e não prova, repetição, queda, ordem, limites, prazos, o que se espera de quem chama); e os casos. Mexer em qualquer um dos três é mudança de contrato. O que não está escrito não é promessa, e ninguém depende disso.

**Casos e substituto.** Cada `api/<assunto>.ts` que tem função tem um `api-test/<assunto>.ts` na mesma parte, escrito por quem declara. Vale para os módulos e para `queries/`. Ele exporta `<assunto>ContractTests` e, **depois** dos casos, `<assunto>StandIn`.

```ts
// in packages/resources/api-test/slots.ts
export const slotsContractTests = contractTests<Slots, SlotsSetup>("slots", "provided", {
  request: { granted: {/* … */}, ended: {/* … */} },
});
export function slotsStandIn(limit: number): Slots & SlotsControls {
  /* … */
}
// in packages/resources/test/e2e/slots.test.ts: who declares
slotsContractTests("stand-in", async (t) => standInSetup(t));
slotsContractTests("real", async (t) => realSetup(t));
// an inverted contract, in the test of who implements it, with the kind it never answers and the reason
safeStopContractTests("real", setup, {
  check: { inconclusive: "Resources reads only its own records" },
});
```

| Contrato  | Roda com o substituto | Roda com o real                                                         |
| --------- | --------------------- | ----------------------------------------------------------------------- |
| Fornecido | Quem declara          | Quem declara                                                            |
| Invertido | Quem declara          | Todo módulo que importa o assunto em `src/`: importá-lo é implementá-lo |

- **`setup`** dá ao caso o que ele precisa de qualquer implementação: pôr a situação, reabrir sobre os mesmos registros, mover o relógio e observar o efeito que a resposta não mostra. O caso não sabe qual implementação testa.
- **Dispensar um `kind`** só vale num contrato invertido, no real, com o motivo, e o ticket nomeia. O que só alguns implementadores têm fica em caso próprio.
- **O compilador exige** um grupo por função e por `kind`. Além disso, cada promessa pede o seu caso: repetir com a mesma identidade, sem segundo efeito, e com outro conteúdo; reabrir depois da resposta; dois pedidos ao mesmo tempo, quando só um obtém; o mais novo antes do atrasado; no limite e logo depois; ausente e expirado.
- **Um `kind` entra** no tipo e nos casos no PR do passo que consegue produzi-lo.
- O que se espera de quem chama é provado nos testes de quem chama. Um caso já é teste de quem implementa: não se escreve outro para a mesma promessa.
- Casos com `git` real podem rodar juntos, cada um na própria pasta, dentro de um `describe.concurrent`. Cenários em Gherkin, não.

**Regras do substituto.** Passa em todos os casos, sem dispensa. Numa situação que nenhum caso cobre, lança erro, e não inventa resposta. O conteúdo que o contrato só transporta vem do teste do consumidor. O estado dele vive fora do consumidor, para o teste de queda recriar o consumidor sobre ele. Um consumidor não escreve outro substituto; pode embrulhá-lo para lançar ou atrasar, nunca para trocar a resposta.

**Mudança de significado.** Quem consome é protegido pelo nome; quem implementa, pelo caso.

| Mudança                                                                                                                        | Nome novo? | Caso novo? |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------- | ---------- |
| A resposta vale em outra situação, garante outra coisa ou garante menos                                                        | Sim        | Sim        |
| A resposta garante mais, nas mesmas situações                                                                                  | Não        | Sim        |
| Campo obrigatório novo no pedido; campo opcional cuja ausência mantém o comportamento; limite menor com a recusa que já existe | Não        | Sim        |
| Esclarecer um texto, sem mudar a promessa                                                                                      | Não        | Não        |

**Como entra**

1. Um PR só muda tipos, comentário, casos, substituto, implementação real e todas as partes afetadas: quem declara e toda parte que importa o assunto. O PR diz, por parte afetada, o que mudou nela ou por que nada mudou.
2. **Se não cabe num ticket, são passos,** com os tickets criados juntos. Contrato fornecido: função nova ao lado da antiga, um consumidor por ticket, remover a antiga. Invertido: assunto novo ao lado do antigo, um implementador por ticket, remover o antigo. Nenhuma Release sai com as duas formas.
3. **Função ou campo novo num contrato invertido que já tem quem o implemente** é um ticket só, que nomeia os dois módulos: sem as duas pontas, não compila.
4. **Um contrato fornecido entra junto da implementação real.** Ninguém começa a consumir só com o contrato e o substituto. Um invertido pode entrar antes dos implementadores.

| Ação do Builder                                                                                                          | O ticket precisa nomear? |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| Alterar um arquivo de `api/`; alterar ou remover um caso; mudar uma resposta que o substituto já dá; dispensar um `kind` | Sim                      |
| Acrescentar um caso para uma promessa já escrita; acrescentar um controle ao substituto ou refazer o código dele         | Não                      |

Quando o ticket não nomeia, o Builder para e pergunta. **Um caso que falha numa mudança interna indica defeito na implementação:** corrige-se a implementação. Um defeito entre dois módulos começa pela promessa que faltava e pelo caso dela; o ticket do defeito já autoriza essa mudança.

Um marcador no Ticket, um comando do time, um código da CLI e a forma da Definição são promessas ao time, e não contrato entre módulos: o ticket nomeia a mudança.

## Formatos, em todo contrato e em todo banco

| Dado               | Formato                                                                                                                     | Exemplo                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Instante           | Texto UTC, com três casas de milissegundo e `Z`. O campo termina em `At` ou se chama `since`, `at`, `from`, `to` ou `until` | `endedAt: '2026-12-24T19:20:27.123Z'` |
| Dia civil          | Texto, em UTC                                                                                                               | `day: '2026-12-24'`                   |
| Duração            | Inteiro, com a unidade no nome                                                                                              | `timeoutSeconds: 120`                 |
| Dinheiro           | Inteiro, em milionésimos de dólar. O nome termina em `MicroUsd`                                                             | US$ 0,0123 é `costMicroUsd: 12300`    |
| Resumo de conteúdo | SHA-256 em hexadecimal minúsculo                                                                                            |                                       |
| Sem valor          | `null`. Nunca campo ausente nem texto vazio                                                                                 | `endedAt: null`                       |

- A ordem do texto de um instante é a ordem do tempo: o SQL compara e ordena direto. No domínio, o instante é um `Temporal.Instant`. Quem converte é o adaptador do banco e a função que monta a resposta do contrato.
- Um valor de fora, como a data do GitHub ou o custo que o Pi informa, é convertido no adaptador. O custo de cada mensagem é arredondado para cima.
- Num texto fixo que o time lê, todo horário sai no formato de `showInstant(…, 'UTC')`: `2026-12-24 10:00 UTC`.

## Modelo tático

`shared/`, Consultas, CLI, Painel e montagem não têm agregado, serviço nem evento de domínio. O que segue vale para a spec de cada contexto.

**A seção de cada spec** tem três tabelas, com uma linha por item. A última coluna diz a etapa.

| Tabela              | Colunas                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| Agregados           | Agregado e raiz · Existe um para cada · Entidades internas · Objetos de valor · Etapa |
| Serviços de domínio | Nome · O que decide · De que agregados tira os dados · Etapa                          |
| Eventos de domínio  | Nome, no passado · Agregado de origem · Quem recebe · Função do contrato · Etapa      |

1. A raiz tem o nome do agregado. De fora, só se lê e se altera o agregado por ela. Outro agregado guarda a identidade da raiz, e nunca uma parte interna.
2. «Existe um para cada» é a identidade: a chave com que o repositório o busca.
3. Um agregado é um arquivo em `domain/`, com tipos `readonly` e funções puras que recebem o valor atual e devolvem o novo. Não há classe base nem fábrica. Não há Event Sourcing.
4. Em Definição, Execução, Engenharia e Condução, «não há» serviço ou evento pede uma frase com o motivo. Em Administração e Recursos, não.
5. A seção vive na spec. Depois de implementado, o código é a verdade, e nenhum guia copia as tabelas.

**Como reconhecer cada elemento**

| Elemento           | Teste                                                                                                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entidade interna   | Tem identidade dentro do agregado **e** muda depois de criada. Mudar de situação conta como mudar                                                                    |
| Objeto de valor    | O resto do agregado: para mudar, troca-se o valor inteiro. Só entra na tabela se tem regra própria ou nome num contrato ou glossário                                 |
| Serviço de domínio | Regra pura que usa dados de mais de um agregado, serve a mais de um ou roda antes de existir um. Recebe os dados prontos: não carrega, não grava e não chama ninguém |
| Registro técnico   | Serve ao mecanismo, e não ao negócio: recibo, falha do laço, calendário de leitura                                                                                   |

Uma transação altera **um** agregado. Um registro técnico na mesma transação não conta como segundo agregado. Uma regra que só usa um agregado é função do arquivo dele.

**É evento de domínio** o que cumpre as três condições: já aconteceu num agregado, e quem recebe não pode recusar o fato; outro contexto grava uma consequência própria por causa dele; e o dono fica devendo a entrega até a confirmação. A entrega é uma função do contrato por evento, repetida pelo laço. Não há classe de evento, lista de eventos no agregado nem barramento. Não são eventos: um aviso que só manda reler, um pedido, uma pendência operacional e o que passa de um agregado a outro do mesmo contexto. Na dúvida, não é.

Os da 0.1, que as specs das duas pontas declaram com a mesma função:

| Evento                                                                    | De → para                                 | Função                                                                                 |
| ------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------- |
| Parada aberta; Parada resolvida; Ambiente necessário; Ambiente dispensado | Execução → Condução                       | `run-events.stopOpened`, `.stopResolved`, `.environmentNeeded`, `.environmentReleased` |
| Concluída; Encerrada                                                      | Execução → Condução e Engenharia          | `run-endings.concluded`, `.ended`                                                      |
| Resposta de Atividade nativa mudou                                        | Engenharia → Execução                     | `native-answers.published`                                                             |
| PR próprio integrado; integrado fora do destino                           | Engenharia → Condução                     | `observed-integration.integrated`, `.integratedElsewhere`                              |
| Unidade encerrada                                                         | Condução → Engenharia e, depois, Execução | `work-units.end`, `run-units.end`                                                      |
| Descarte feito                                                            | Condução → Engenharia                     | `preservation-risk.discarded`                                                          |

**Repositórios.** Um por agregado: uma interface em `application/`, implementada em `adapters/`. Cada módulo declara estes tipos, porque `application/` não importa `shared/receipts/`.

```ts
// packages/steering/src/application/repositories.ts
export type Answer = { readonly kind: string };
export type Conflict = { readonly kind: "conflict" };
export type Receipt = {
  readonly id: string;
  readonly at: string;
  readonly author: string | null;
  readonly act: string;
  readonly input: object;
};
/** What is saved in the same transaction and is not the aggregate. Each module lists its own kinds. */
export type TechnicalRecord =
  | {
      readonly kind: "ended-command";
      readonly ticket: string;
      readonly command: string;
      readonly result: object;
    }
  | { readonly kind: "kept-answer"; readonly request: string; readonly answer: Answer }
  | { readonly kind: "renew"; readonly object: string; readonly operation: string }
  | { readonly kind: "forget"; readonly object: string };
export type Decision<Aggregate, A extends Answer> = {
  readonly aggregate: Aggregate;
  readonly answer: A;
  readonly records?: readonly TechnicalRecord[];
};
export type Repository<Id, Aggregate> = {
  find(id: Id): Aggregate | undefined;
  /** One transaction. Throws if it already exists. */
  create<A extends Answer>(id: Id, decision: Decision<Aggregate, A>): A;
  create<A extends Answer>(
    id: Id,
    decision: Decision<Aggregate, A>,
    receipt: Receipt,
  ): A | Conflict;
  /** One transaction: loads, applies `decide`, saves. Throws if it does not exist. */
  update<A extends Answer>(id: Id, decide: (current: Aggregate) => Decision<Aggregate, A>): A;
  update<A extends Answer>(
    id: Id,
    decide: (current: Aggregate) => Decision<Aggregate, A>,
    receipt: Receipt,
  ): A | Conflict;
};
/** One per module, for what belongs to no aggregate. Each module adds its own functions. */
export type TechnicalRecords = {
  /** The answer already given to this command. */
  received<A extends Answer>(receipt: Receipt): A | Conflict | undefined;
  /** Keeps an answer that changes no aggregate: a refusal, an unknown unit. */
  keep<A extends Answer>(receipt: Receipt, answer: A): A | Conflict;
};
```

1. **Uma chamada, um agregado, uma transação.** O que vai junto entra na mesma chamada: a dívida de entrega é dado do agregado; a resposta gravada, o comando terminado, o `renew` e o `forget` vão em `records`; o recibo é o último parâmetro.
2. **`create` e `update` são separados de propósito.** Criar o que existe e alterar o que não existe são defeitos. Quem não sabe se existe chama `find` logo antes.
3. **`decide` é pura.** Não lê nada, nem outro repositório.
4. **Não há `await` entre a primeira leitura que a decisão usa e a gravação.** Depois de um `await`, o caso de uso lê de novo. Por isso não há versão a comparar.
5. **Com recibo,** a chamada passa por `once`: o comando repetido devolve a resposta gravada, sem criar nem decidir de novo. O ato que prepara antes chama `received`. A resposta sem agregado usa `keep`.
6. Agregado que nunca muda não oferece `update`.
7. Unicidade entre agregados é um índice único da tabela. O caso de uso confere antes; se o índice recusa, é defeito.
8. As buscas do laço são buscas próprias dos repositórios, acrescentadas por composição.
9. A porta de registros técnicos guarda também o que muda sozinho, como o estado do ciclo de consulta, e lê o próximo número de um contador.
10. Uma leitura de `api/` que não altera nada pode ir direto ao banco, sem repositório nem caso de uso.

Os nomes das interfaces, dos `kind` de `TechnicalRecord` e dos arquivos são do Builder. O fixo é: uma interface por agregado, as três operações, a porta de registros técnicos e estas dez regras. Quem guarda o agregado como documento compõe `documentRepository` com as buscas próprias, sem herança.

## Mecanismos comuns

Um mecanismo só entra em `shared/` quando dois módulos já precisam dele e uma cópia errada perde dados, repete uma ação ou para um Trabalho; ou quando só funciona se houver um único. Na dúvida, fica no módulo. Ficam fora: barramento de eventos, Outbox ou Inbox comum, ciclo de consulta comum, cache e o sorteio dos marcadores.

Quem usa um mecanismo o importa pelo nome do pacote, como `@factory/shared/clock`. **Antes de usar um, leia `packages/shared/src/<mecanismo>/index.ts`:** os tipos e o comentário de cada função estão lá. Este guia diz só o que cada um garante. Os quatro últimos da tabela são só de teste.

| Mecanismo             | O que faz                                                                      |
| --------------------- | ------------------------------------------------------------------------------ |
| `clock`               | Único lugar que lê o relógio                                                   |
| `retry`               | As séries de repetição                                                         |
| `log`                 | Uma linha por defeito                                                          |
| `files`               | Gravação que resiste à queda; conteúdo por SHA-256; leitura de arquivo privado |
| `mutex`               | Um trabalho de cada vez, entre módulos                                         |
| `sqlite`              | Abre, confere, faz transação, cria e migra                                     |
| `receipts`            | Um comando repetido não repete o efeito                                        |
| `work-loop`           | Executa o que está pendente e repete o que quebrou                             |
| `command`             | Roda `git` e outros programas, com prazo e limite                              |
| `document-repository` | Guarda um agregado como documento JSON                                         |
| `display-time`        | Escreve um instante para uma pessoa                                            |
| `rate-limiter`        | Janela de limite, teto de 4, ordem e contadores                                |
| `github`              | Requisições ao GitHub, token, acesso do `git`                                  |
| `controlled-clock`    | Relógio que o teste move                                                       |
| `contract-tests`      | Testes de contrato                                                             |
| `github-fake`         | GitHub falso, também para o `git`                                              |
| `scenarios`           | Roda um `.feature` como testes do Vitest                                       |

### Banco: `sqlite/`

1. **Configuração igual em todos:** WAL, `synchronous=FULL`, SQLite 3.51.3 ou posterior, chaves estrangeiras ligadas e `ATTACH` proibido (`limits: { attach: 0 }`), o que também barra `VACUUM`. Quem abre confere e recusa seguir se algum valor não vale. O tipo da conexão não dá acesso aos limites.
2. **Versão** é o número de passos aplicados, em `PRAGMA user_version`. **Abrir nunca cria nem migra:** se o arquivo não existe, ou se a versão não é o número de passos da Release, recusa sem tocar em nada. Migrar também recusa um arquivo ausente ou vazio.
3. **Leitura e escrita em conexões separadas.** `transaction` começa com `BEGIN IMMEDIATE` e desfaz tudo se a função lança. A conexão recebida só funciona enquanto a transação está aberta.
4. **Só o mecanismo abre e fecha transação.** O SQLite recusa, por `setAuthorizer`, um `BEGIN`, `COMMIT`, `ROLLBACK` ou `SAVEPOINT` escrito pelo módulo ou por um passo. Recusa também todo `PRAGMA` deles, que poderia devolver a escrita a `read` ou mudar a versão.
5. **Tabelas `STRICT`,** todas. Criar e migrar recusam a que não for.
6. **Passos.** Até a 1.0, cada módulo tem um só, que cria tudo e pode ser editado. Um passo é SQL ou uma função que recebe a conexão, e não importa código do módulo. Os passos rodam numa transação só, com as chaves estrangeiras desligadas durante eles e conferidas antes de confirmar. O passo do módulo inclui `receiptsTable` e, em quem usa `work-loop`, `failuresTable`.
7. **`memoryDatabase`** abre `file:<uuid>?mode=memory&cache=shared`, segura uma conexão aberta e lê com `PRAGMA query_only=ON`. Ler por `read` com uma transação aberta lança, em vez de mostrar o valor antigo. Não prova WAL, durabilidade nem trava de arquivo.

### Laço: `work-loop/`

Cada módulo tem um laço, menos Definição, que só ganha o dela na 0.6. O módulo diz **o que está pendente,** em `objects` e `plan`, que só leem o próprio banco. O laço diz **quando** e cuida do que quebra. O banco é a lista de pendências: não há fila de tarefas gravada.

1. O laço pede os objetos e o plano de cada um, começa o que está em `due` e dorme até o menor `next`, até um `wake` ou por 60 s. Ao terminar uma operação, planeja de novo.
2. **Uma operação por objeto de cada vez.** Objetos diferentes andam juntos. O que precisa andar em paralelo tem objeto próprio: a cessação de `E8` é `E8/cessation`.
3. **`wake` só antecipa.** Perdê-lo atrasa no máximo 60 s. Todo contrato que grava algo a fazer chama `wake`.
4. **Toda operação pode ser repetida.** Ela usa uma identidade gravada antes da primeira tentativa e relê o estado ao começar.
5. O que depende de outro módulo é lido dentro da operação, que grava o instante do próximo passo; `plan` o devolve em `next`.

| Fim da operação                                                                                           | O que o laço faz                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Termina sem valor                                                                                         | Planeja de novo. A mesma operação em `due` com a **mesma marca** não avançou: conta como falha. Com outra marca, ou fora de `due`, avançou, e a falha que houvesse some                                                                                    |
| Devolve `{ waitSeconds }`: ainda não pode, e a regra é perguntar de novo. Sem outro número decidido, 60 s | Pergunta depois desse tempo. Não é falha, e não mexe numa falha que já existia. `wake(objeto)` libera a espera daquele objeto, e `wake()`, todas. Um `wake` com a operação em curso reduz a espera a 1 s. Fica só na memória: na partida, pergunta na hora |
| Lança: defeito                                                                                            | Registra a falha e repete                                                                                                                                                                                                                                  |

A marca diz o que foi pedido: a versão, o número do acontecimento, o instante marcado do passo. Nunca o instante em que a operação roda.

**Defeito**

1. **Ninguém captura uma exceção de outro módulo.** Um adaptador traduz a exceção de biblioteca que o contrato dele prevê. Qualquer outra sobe até o laço, o servidor da CLI ou Consultas, que a registram no `log`. **Há uma exceção só:** Recursos captura a falha de `slot-changes` e a registra no `log`, porque perder esse aviso só custa tempo.
2. **A mesma operação é repetida** pela série dela. A contagem e o próximo instante ficam na tabela `failures` do banco do módulo e sobrevivem à queda. As outras operações continuam, inclusive as do mesmo objeto.
3. **Se a quinta repetição falha,** em qualquer série, a falha fica esgotada, e o laço chama `exhausted`, se o módulo a informou. Chama de novo a cada falha seguinte; se ela mesma falha, repete pela série, e essa falha do aviso não aparece nas consultas. Um módulo pode ter o próprio código para uma operação.
4. **A operação continua** no intervalo `afterwards` da série, e uma vez a cada partida. Quando avança, a linha some. Não há ato do time. Com `stopsWhenExhausted`, `plan` continua a pedi-la, e o laço a segura até `renew` ou a partida. Na partida, uma resposta `{ waitSeconds }` conserva a tentativa até a operação poder rodar.
5. **A contagem não some porque `plan` deixou de pedir a operação.** Ela some quando a operação avança, com `forget` ou depois de 24 h seguidas sem ser pedida, de Controlador rodando, e só enquanto `plan` funciona. Essas 24 h são contadas em memória, e recomeçam a cada partida.
6. **Defeito em `plan`** segura só aquele objeto, com a operação `plan`, e `wake` não o apressa. **Em `objects`,** segura o módulo, com o objeto `module`.
7. **O texto guardado** é o de `describe`. Aparece só em consulta: nunca vai para o Ticket nem para outro módulo.
8. **Relógio que volta.** Se o que falta para a próxima repetição passa do intervalo dela, o instante é regravado. A mesma regra vale para todo prazo gravado de qualquer módulo.

**`stop`** não começa mais nada, avisa as operações em curso pelo `signal` e espera que terminem. O que termina depois disso não conta como falha: se lançou, fica só no `log`.

**Retirada de autoridade não espera o laço.** Interromper, cancelar e encerrar gravam a restrição na própria chamada de contrato. A cessação que decorre dela é uma operação com objeto próprio.

**Falha do armazenamento.** O Controlador termina com 1, em qualquer módulo, quando o banco ou um arquivo dá um destes erros. A conferência fica só no `log`, porque todo defeito passa por ele.

| De onde  | Erros                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite   | `SQLITE_FULL`, `SQLITE_IOERR`, `SQLITE_CORRUPT`, `SQLITE_NOTADB`, `SQLITE_READONLY` e `SQLITE_CANTOPEN`, com os códigos estendidos deles |
| Arquivos | `ENOSPC`, `EDQUOT`, `EIO` e `EROFS`                                                                                                      |

Qualquer outro é defeito daquela operação, e o laço o repete: um arquivo que não existe (`ENOENT`), um sem permissão (`EACCES`) ou uma restrição violada. Um **banco** sem permissão dá `SQLITE_CANTOPEN`, e está na tabela.

### Séries: `retry/`

| Série             | Uso                                                                                                                                                                                                                                                        | Fim          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `effectCheck`     | Conferir um efeito externo. São 30 passos: 10 s, 30 s, 1, 5 e 10 min depois de o efeito ficar devido, e daí a cada 30 min                                                                                                                                  | Acaba        |
| `observation`     | Leitura periódica e sob demanda; passos do Trabalho                                                                                                                                                                                                        | A cada 900 s |
| `internalFailure` | Defeito, no laço                                                                                                                                                                                                                                           | A cada 900 s |
| `urgent`          | Administração, para avisar os módulos e para confirmar a parada; Execução, para cessar, preservar, dispensar, concluir e encerrar; Condução, para dizer a Execução o que ela pode fazer, para avaliar um Trabalho, e para dar a Vaga, começar e devolvê-la | A cada 60 s  |

Numa leitura periódica, o próximo passo conta do instante marcado do anterior, e não do fim da leitura. No laço, conta da hora em que a falha é registrada: assim, uma operação lenta não é repetida sem intervalo. Uma série que só um módulo usa fica nele.

### Entrega entre módulos

1. **Quem deve** grava, na mesma transação que muda o agregado, que o outro ainda não confirmou. Esse campo é a pendência.
2. **O laço** chama a função do contrato até ela responder. A resposta confirma o processamento, e quem deve a grava.
3. **Quem recebe** grava o que fez antes de responder e reconhece a repetição pela identidade.
4. **Só Execução tem fila com ordem,** por Execução do processo e consumidor, num objeto como `E8/steering`. Uma entrega que falha segura as seguintes daquele par, e mais nada.
5. Um aviso que só adianta uma releitura é uma chamada simples, sem registro.

### Um de cada vez: `mutex/`

Um fato de um módulo não pode mudar entre a leitura e a gravação de outro. O dono do fato oferece uma função que recebe o trabalho e o executa numa fila em memória, um de cada vez. No contrato, `result` é o que o trabalho devolveu, e os outros `kind` são os do dono:

```ts
// in packages/definition/src/api/definition-binding.ts
whileApplied<T>(work: (applied: Applied) => Promise<T>): Promise<{ kind: 'done'; result: T } | { kind: 'nothing-applied' }>;
```

| Dono e posição   | O fato que não muda                                      | Quem entra                                                                                              |
| ---------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Administração, 1 | A Configuração vigente                                   | Administração, ao aplicar; Definição, ao promover; Recursos, ao conceder Vaga e ao registrar um Recurso |
| Definição, 2     | A Definição aplicada e o conjunto das versões vinculadas | Definição, ao promover; Condução, ao gravar um vínculo                                                  |

1. **Dentro** cabem transações do próprio banco e chamadas a funções que o contrato diz serem leitura local. Nunca rede, arquivo grande, programa externo nem espera.
2. **Quem segura um mutex só pega outro de posição maior.** O contrário lança na hora. Por isso dois módulos nunca esperam um pelo outro.
3. **A memória basta:** só um processo atua pela Instalação, o Controlador ou a CLI com a trava. Uma exceção dentro do mutex libera a fila.

### Enviar para fora

Todo envio de efeito a um provedor segue esta ordem, também por `git` ou a um Provedor de Sandbox:

1. Preparar tudo: conteúdo, leituras do provedor, credencial e a vez entre as requisições.
2. Perguntar por último, e tudo junto: a condição de operação e, quando o contrato pede, a autorização do Trabalho.
3. Se uma resposta é diferente da que a preparação usou, recomeçar.
4. Com todas positivas, gravar a tentativa e começar o envio, **sem nenhum `await` entre a última resposta e o começo.**

**O dono do efeito responde por ele,** da intenção à conferência: Condução, pelos efeitos no Ticket; Engenharia, pela branch, pelo PR e pelo comentário do PR; Recursos, pelas Sandboxes. Um efeito de resultado incerto é lido antes de repetir, e só se repete com prova de que não aconteceu.

No GitHub, os passos 2 a 4 são a função `confirm`. Num `git push`, o módulo pede o acesso, faz a última pergunta e inicia o comando. Uma restrição gravada entre a resposta e a gravação da tentativa não impede aquele envio, que conta como em voo e é conferido por quem o fez.

### Comando repetido: `receipts/`

1. Identidade nova: `once` executa `work` e grava o ato, o conteúdo, a autoria, a ordem e a resposta. Conhecida, com o mesmo ato e conteúdo: devolve a resposta gravada. Com outro ato ou conteúdo: `conflict`. A ordem das chaves do objeto não conta.
2. **Todo ato da CLI que muda estado e leva identidade segue isso.** Toda resposta conclusiva é gravada, também a recusa. Se o ato só termina depois, a resposta gravada é a do aceite.
3. **Identidade:** `<época>-<UUID>`, gerada pela CLI. O módulo lê a Época antes da transação. Se a da identidade é anterior e o comando é desconhecido, grava `stale-epoch` sem executar.
4. As linhas não expiram. Os comandos escritos no Ticket ficam fora.

### Arquivos, programas, `log` e credenciais

- **`files/`.** Arquivo que a Factory lê depois de uma queda é gravado por `writeDurably` ou por `add`. Arquivos `0600`, pastas `0700`. `readPrivateFile` nunca traz o conteúdo recusado na resposta nem no erro.
- **`command/`.** Prazo e limite de saída são obrigatórios; ao estourar um deles, o grupo de processos inteiro é encerrado. Também quando o programa termina bem: um filho em segundo plano não fica para trás. Sem shell. O programa só vê `PATH` e o `env` informado. Uma credencial vai em `env`, nunca em `args`. **`runGit`** ignora a configuração da máquina, desliga hooks, monitor de arquivos, perguntas, ajudantes de credencial e manutenção automática, usa `core.fsync=all` e cria todo repositório em SHA-1, o formato do GitHub. Uma transferência parada por 60 s é encerrada pelo próprio `git`. O processo de agente não usa este mecanismo, porque precisa morrer com o Controlador.
- **`log/`.** O erro sai com a pilha e a causa. Serve a defeito, partida e término do Controlador; o histórico de um Trabalho fica no banco do dono.
- **Credenciais.** A Factory não tenta reconhecer uma credencial pelo formato: ele é dos outros e muda sem aviso. O que as protege:
  - quem tem o valor na mão não o escreve em resposta, erro nem `log`. A exceção é o `env` que `git()` devolve. Um teste procura o valor nos três, em cada forma em que ele circula: o token do GitHub, também em base64. Se uma biblioteca de fora pode repeti-lo num erro, o adaptador troca cada uma dessas formas por `[secret]`;
  - uma mensagem sobre o `config.yaml` ou a Definição cita o campo, e nunca o valor recusado;
  - nenhuma credencial entra na Sandbox. Num commit, a única barreira é a push protection do GitHub, que o time liga em cada alvo. Ela só recusa os formatos que conhece e, em repositório privado, é paga.

## GitHub

Toda requisição passa por `shared/github/`, que cuida do transporte, da autenticação, da janela de limite e do teto de 4 requisições ao mesmo tempo. O módulo diz o que enviar e decide o que a resposta significa. Nunca recebe o token, menos no ambiente de um comando `git`.

1. A montagem cria a peça uma vez por processo e entrega a cada módulo um acesso com o nome dele, por `of(módulo)`.
2. A peça chama `account` a cada requisição. Se o App ou o caminho da chave mudou, descarta o token, a instalação e a identidade. Se só o conteúdo do arquivo mudou, o token em uso serve até vencer. As janelas ficam: pertencem à credencial.
3. Ela não repete requisição, não guarda resposta e não usa ETag.

| Resposta       | O que garante                                                               | O que o módulo faz                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `answered`     | O provedor respondeu, com qualquer status abaixo de 500, salvo limite e 401 | Interpreta. Um 403, 404 ou 422 é decisão dele                                                                                                              |
| `not-done`     | **Nada aconteceu** no provedor                                              | `limited`: tenta em `retryAt`, sem contar falha. `aborted` e `withheld`: foi o próprio módulo. Os outros: segue o recuo dele. Numa escrita, é «sem efeito» |
| `inconclusive` | **Nada**                                                                    | Numa leitura, segue o recuo, ou espera `retryAt` se for maior. Numa escrita, o efeito é incerto: lê antes de repetir                                       |

**Classificação,** na ordem. Vale a primeira linha que casa.

| O que veio                                                                                                                  | Resposta                                                                |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Um sinal de limite, da tabela seguinte                                                                                      | `limited`, e a janela abre                                              |
| 401                                                                                                                         | `credential-refused`, e o token é descartado                            |
| Status 500 ou maior                                                                                                         | `server-error`; `retryAt` vem de `Retry-After`                          |
| Status abaixo de 300, com corpo não vazio que não é JSON válido                                                             | `malformed`                                                             |
| Corpo maior que 8 MiB; mais de 15 s desde o envio                                                                           | `too-large`; `timeout`                                                  |
| `ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH` ou `UND_ERR_CONNECT_TIMEOUT`, em `error.cause.code` | `not-sent`                                                              |
| Outra falha de `fetch`                                                                                                      | `network`                                                               |
| O resto                                                                                                                     | `answered`. Sem corpo, ou recusa com corpo que não é JSON: `body: null` |

| Sinal                                                                                                                            | O que fecha          | Até quando                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| REST: 403 ou 429 com restante zero, sem `retry-after` e sem mensagem de limite secundário                                        | O balde da resposta  | O reset informado; ausente ou já passado, 60 s                                                                                        |
| GraphQL: erro de `type` igual a `RATE_LIMITED`, com qualquer status                                                              | O balde `graphql`    | Idem                                                                                                                                  |
| 403 ou 429 com `retry-after` ou com mensagem de limite secundário; 429 sem indicação; no GraphQL, a mensagem com qualquer status | A credencial inteira | `retry-after`, em segundos ou data; senão o reset, se o restante é zero; senão 60, 120, 240, 480 e 900 s, conforme os sinais seguidos |
| 403 sem `retry-after`, com restante maior que zero e sem a mensagem                                                              | Nada: é `answered`   |                                                                                                                                       |

- **Mensagem de limite secundário** é a que contém `secondary rate limit`, sem distinguir maiúsculas. Com 403 ou 429, é lida em `message`; no GraphQL, também em `errors[].message`. Num 200 do REST, não: `message` pode ser a de um commit.
- **Destino fixo:** `https://api.github.com`. Um caminho que leva a outro destino, ou que começa por `/search/`, é defeito e lança. Redirecionamento não é seguido: vem como `answered`, com o 3xx. A versão da API é `2026-03-10`.
- `sentAt` é o instante em que a requisição saiu, e decide qual de duas observações é a mais nova. `signal` abortado antes do envio dá `not-done`; depois, `inconclusive`.
- `body` é dado de fora: o módulo o valida.

**Token**

1. Uma conta por Instalação. Sem instalação conhecida, a peça lista onde o App está. Uma: usa e guarda em memória. Nenhuma, mais de uma ou suspensa: `no-account`, que não é guardado, então a correção do time vale sem reiniciar.
2. **Um token para tudo,** só em memória, reaproveitado até faltarem 5 minutos para vencer. Não há revogação. Uma lista e um pedido de token por vez: quem chega enquanto isso espera o mesmo resultado. O `signal` de uma requisição não aborta o pedido de token, que outros podem esperar.
3. **Recusa por permissão** (403 que não é limite, erro `FORBIDDEN` ou `git push` recusado): antes de tentar de novo, o módulo chama `permissions()`, que troca o token com mais de 1 minuto.
4. Pedido de token que falha não bloqueia o próximo. Sem conclusão ou não saiu: `token-unavailable`. 401: `credential-refused`. Limite: `limited`. Outra recusa: `no-account`, e a instalação é procurada de novo.
5. Uma permissão que falta só atinge a operação que precisa dela: o GitHub responde 403, e o módulo trata.
6. A chave é lida por `readPrivateFile` a cada pedido de token. Ausente, ilegível ou não privada: `credential-missing`.

**Passos de uma requisição**

1. Janela fechada: `limited`, sem enviar.
2. Obter o token, por estes mesmos passos, **antes** de entrar na fila.
3. Entrar na fila da credencial. Saem no máximo 4 ao mesmo tempo, somando todos os módulos. `periodic` e o pedido de token passam na frente; o resto segue a ordem de chegada.
4. Na vez, conferir de novo a janela e a conta. Se a conta mudou, recomeçar. Num `effect`, chamar `confirm`, que não pode falar com o GitHub: se tenta, lança na hora, porque ocupa uma das quatro posições. Com `true`, enviar sem nenhuma espera; com `false`, `withheld`, sem enviar nem contar; se ela lança, a vez é liberada, e a exceção sobe.
5. Enviar, contar e classificar.

**Fim da janela.** Para `periodic` e para o pedido de token, é o instante de fim. Para as outras finalidades, e para `git()`, `self()`, `permissions()` e `checkCredential()`, 5 s depois; `retryAt` já traz o instante certo. A duração fica entre 1 s e 24 h. O fim de uma janela aberta só pode ser adiado. **Contagem de sinais seguidos:** um sinal só conta como outro se a requisição saiu no fim da janela anterior ou depois. Só um `answered` de uma requisição assim zera a contagem; um 5xx e o balde `app`, não. O limite primário não mexe nela.

**O módulo, com uma leitura recusada:** só ela espera. O lote `periodic` sai em `retryAt`, mas nunca antes de uma cadência depois do último envio dele. As outras finalidades saem no primeiro passo depois de `retryAt`.

**`git()`** devolve o ambiente de **um** comando em `https://github.com/`, com o cabeçalho `Authorization: Basic` de `x-access-token:<token>` só para aquele endereço. Responde `limited` só se a janela fecha a credencial inteira ou, sem token em memória, se não dá para pedir um. Não conta no teto de 4 nem nos contadores.

**`checkCredential()`** pede `GET /app`: sucesso, `accepted`; 401, `refused`; janela ou limite, `limited`; o resto, também o arquivo ausente, `inconclusive`.

**Contadores.** Só na memória; zeram no reinício. Por módulo, credencial e finalidade, as chamadas e as unidades dos últimos 60 minutos: 1 por chamada REST; no GraphQL, o `cost` da resposta ou, sem ele, 1. Por isso toda operação `query` pede `rateLimit { cost }`. Uma mutação não tem esse campo, e conta 1. O que não saiu não é chamada. Ao fim de cada ciclo, o módulo informa o teto por hora dele. Passar do teto só marca o módulo.

## Consulta periódica ao GitHub

Vale para Condução e Engenharia, que leem o GitHub em ciclos. A Factory não recebe webhooks.

1. **Em lote e por estado.** A cada ciclo, o módulo lê o próprio conjunto observado e compara com o último estado guardado no banco dele. Não há leitor nem cache comum. Nenhuma leitura periódica custa uma chamada por Ticket, Trabalho ou PR. A exceção é o Ticket que espera o PR de um Trabalho cancelado: Condução o lê sob demanda, uma chamada por ciclo, enquanto a recusa dura. Feed de eventos, cursor por data e índice de busca não são fonte de verdade.
2. **O que já é observado é lido por identidade.** Não aparecer numa lista filtrada não prova nada sobre o objeto. Uma lista cortada prova presença, nunca ausência. O fato é registrado pelo primeiro ciclo que começa depois de ele estar visível no GitHub.
3. **Cadência:** a de Administração, de 60 a 900 s. O próximo ciclo começa em `max(início anterior + cadência, fim do anterior)`. Há um ciclo em curso por módulo. O início do último fica no banco: depois de um reinício, vale a mesma conta.
4. **A verificação antes de cada efeito lê na hora,** e nunca usa o que o ciclo guardou. Teto de 3 leituras para um efeito no Ticket e de 15 para um no PR.
5. **De duas observações, vale a de `sentAt` mais novo.** Um fato irreversível, como PR integrado, não é desfeito por leitura posterior.
6. **Falha:** recuo pela série `observation`, nunca menor que a cadência; o primeiro sucesso o zera. Da quinta falha seguida em diante, aparece como pendência. Um lote de várias fontes que falha inteiro é refeito uma vez dividido por fonte: a que falhar segue sozinha, e as outras voltam ao lote. Um item ausente ou com erro fica sem conclusão e é relido no ciclo seguinte.
7. **Reserva.** Com menos de 20% de um balde, o módulo suspende nele a descoberta de Tickets novos. O lote do que já é observado, as verificações e os efeitos continuam.
8. **A leitura do tracker pelo agente** tem teto de 100 leituras por Ocorrência e fica fora dos tetos abaixo.

| Cenário de referência, a 60 s | Trabalhos; PRs; fontes       | Condução: chamadas por ciclo; unidades por hora | Engenharia: idem |
| ----------------------------- | ---------------------------- | ----------------------------------------------- | ---------------- |
| E0                            | 0; 0; 1                      | 1; 60                                           | 0; 0             |
| E1                            | 3; 3; 1, com 20 Tickets      | 2; 120                                          | 2; 120           |
| E2                            | 34; 17; 11, com 44 Tickets   | 2; 120                                          | 2; 120           |
| E3                            | 100; 50; 25, com 110 Tickets | 4; 360                                          | 4; 240           |

São médias em 10 ciclos sem mudança. Cada módulo prova os seus com `github-fake`. Um teto que não se alcança volta ao usuário.

## Montagem

`packages/assembly/` tem o ponto de entrada, a partida, a parada, o servidor da CLI, o modo `cli` e a ligação dos módulos. Ela não decide pelo negócio.

**Ponto de entrada.** `factory.mjs` é escrito à mão, com sintaxe que um Node antigo entende, executável, e começa por `#!/usr/bin/env node`. Ele confere a faixa do Node **antes** de importar qualquer `.ts`; fora dela, recusa com a versão encontrada e a exigida. Acha a raiz da Instalação pelo próprio lugar: duas pastas acima, pelo caminho real. O Node guarda ao lado dele, em `.compile-cache/`, o código que já preparou, e a linha seguinte abre em 40% menos tempo; apagar a pasta não perde nada. A versão sai do `release.json` ao lado. Não há variável de ambiente nem opção de raiz.

**Etapas de vida de um módulo**

| Etapa     | O que o módulo faz                                                          | Pode chamar outro módulo?                 |
| --------- | --------------------------------------------------------------------------- | ----------------------------------------- |
| `create`  | Abre o banco e monta os contratos                                           | Não                                       |
| `recover` | Remove as sobras de uma queda na própria pasta                              | Não                                       |
| `start`   | Inicia o laço. O que ele faz ao partir é a primeira coisa que o `plan` pede | Sim, pelas operações                      |
| `stop`    | Para o laço                                                                 | Sim, até as operações em curso terminarem |
| `close`   | Fecha o banco                                                               | Não                                       |

1. **Ordem.** Todos passam por uma etapa antes de o primeiro entrar na seguinte. Criar, recuperar e iniciar vão da posição 1 à maior; parar e fechar, na ordem inversa. Os contratos valem assim que todos foram criados.
2. **O que cada módulo recebe:** a pasta dele, o relógio, o `log`, os contratos que usa, o **modo** (`controller` ou `cli`) e, fora Definição e Administração, `off`. Em `cli`, a montagem nunca recupera nem inicia, e o módulo recusa o ato que exige o Controlador.
3. **Contrato de um módulo de cima** chega como função que só procura o outro quando é chamada. Uma chamada antes da hora falha na hora:

   ```ts
   const engineering = await createEngineering({
     /* … */ workAuthorization: {
       forRunEffect: (input) => steering.workAuthorization.forRunEffect(input),
     },
   });
   const steering = await createSteering({ /* … */ workUnits: engineering.workUnits });
   ```

4. **Participantes obrigatórios.** A montagem tem um tipo com os nomes que a Release exige em cada consulta, `RequiredParticipant`, em `packages/assembly/src/modules.ts`, e a lista de implementações tem de o cumprir. Esquecer um não compila.
5. **Recebem algo a mais:** Administração, a raiz, a versão, `readWindows`, `usage` e a função de saída; Recursos, a pasta de credenciais e a pasta dos programas da Sandbox. Definição, Engenharia e Condução recebem o acesso ao GitHub com o nome delas.

**O que está construído e ainda desligado**

A `main` pode ter código de uma capacidade incompleta, desde que nada numa Instalação o alcance. Uma Release pode sair a qualquer momento, por uma correção urgente.

1. **O que o time declara:** a tabela de capacidades futuras de Definição e de Administração recusa o nome, e **vence o schema,** mesmo que o tipo, a regra e o caso já existam. A tabela é um parâmetro da validação: o teste de uma regra nova a passa sem aquele nome.
2. **O que o time pede:** a CLI não oferece o comando.
3. **O que reage a um evento ou ao tempo:** a montagem passa o nome em `off`, uma constante escrita nela. O módulo não cria a operação e recusa o pedido como se a capacidade não existisse. Um teste por nome prova que nada acontece; os outros rodam com a lista vazia. O normal é ela ser vazia.
4. Não há outro mecanismo de liga e desliga: nenhuma variável, opção ou arquivo.
5. **Toda etapa termina com «Ligar e provar»,** que depende de todos os outros tickets dela. Ele esvazia as listas e as tabelas, apaga as condições que as liam, e traz a Definição modelo, os cenários E2E e os guias.

## Partida

| Requisito da máquina                              | Conferido por                                                   |
| ------------------------------------------------- | --------------------------------------------------------------- |
| Linux x86_64                                      | Montagem                                                        |
| Node `>= 26.15.1 < 27`                            | `factory.mjs`                                                   |
| `git` 2.47 ou posterior                           | Montagem                                                        |
| `flock`, do `util-linux`                          | Montagem                                                        |
| `bubblewrap`, com namespaces de usuário liberados | `machineChecks()`, de Execução, chamada pela montagem           |
| Claude Code, só se a Definição aplicada o usa     | `appliedDefinitionChecks()`, de Execução, chamada pela montagem |

O `git` da Sandbox tem o mesmo mínimo. O systemd não é exigido. A recusa diz de uma vez tudo o que falta, menos o Node, que é conferido antes de tudo, e o Claude Code, que só se confere com os registros abertos. Ele não vem na Release, e a partida nunca o exige por si: um time pode não o usar.

Um `git`, um `flock` ou um `bwrap` que não responde em 10 s não prova nada sobre a máquina: a partida sai com 1, e não com uma recusa, para o supervisor repetir.

1. Escrever `controller-starting` no `log`. Conferir a máquina e se o caminho do socket cabe, por `socket()`, de Administração. Com os dois aceitos, pegar a trava, que usa o `flock`. A trava é de Administração e diz quem a tem. Com um Controlador vivo, a partida é recusada na hora. Com uma CLI, tenta de novo por até 30 s e então sai com 1, para o supervisor repetir.
2. Ler a situação dos registros, por `openInstallation`, de Administração, e agir como ela manda: partir, criar, arquivar ou recusar. Arquivar é renomear `records/` inteira para `archive/<versão>-<createdAt>/`. Só se cria ou arquiva depois de aceitar a máquina e o `config.yaml`.
3. Para criar: apagar uma `records.new/` que tenha sobrado, montar ali o banco de cada módulo com `createRecords`, gravar `state.json` por último, sincronizar a pasta e renomeá-la para `records/`.
4. Criar os módulos; perguntar a Execução, por `appliedDefinitionChecks()`, se falta o Claude Code que a Definição aplicada usa; recuperá-los; e iniciá-los. Se falta, a partida é recusada, e nenhum módulo recupera nem inicia: `recover`, de Administração, já grava que a Factory partiu, e uma partida recusada pareceria uma queda. **Um banco só faz a partida ser recusada** quando falta, está vazio, é de outra versão ou não é um SQLite íntegro (`SQLITE_NOTADB`, `SQLITE_CORRUPT`). Qualquer outra falha ao abrir, como disco cheio ou permissão, é falha do armazenamento: `storage-failed`, com o arquivo e o motivo, e saída 1. Na partida, `start-refused` e `storage-failed` levam o arquivo e o motivo como texto, sem `error`: com ele, o `log` trataria a recusa como falha do armazenamento.
5. Abrir o socket da CLI e escrever `controller-started` no `log`. Antes disso, um ato poderia gravar um arquivo que `recover` ainda vai varrer.

Uma partida recusada escreve uma linha `start-refused`, com todos os motivos, e sai com 2. A recusa pelo Node escreve as mesmas duas linhas, sem carregar nenhum `.ts`. O `run/controller.sock` que sobrou de uma queda é apagado com a trava na mão, antes de abrir o novo.

## Parada e saída

1. O sinal do host (`SIGTERM`, `SIGINT`) e o ato do time levam ao mesmo lugar, em Administração, que grava «em parada». O sinal não tem identidade de comando; repetido, não muda nada. **A montagem só passa a tratar o sinal depois de `recover`.** Antes disso vale o padrão do sistema: o processo morre na hora, como numa queda, e nada foi enviado para fora.
2. **Os laços continuam:** é por eles que cada módulo cessa e preserva a sua parte.
3. Quando Administração confirma a parada, chama a função de saída que recebeu da montagem, `exit('confirmed')`. Ela só avisa e devolve na hora.
4. A montagem para de aceitar pedidos no socket, entrega a resposta em curso, chama `stop` e `close` na ordem inversa e termina. A espera pela resposta em curso é de no máximo 10 s, e a pelas operações em curso dos módulos, de outros 10 s: um pedido preso no socket não tira o tempo dos módulos, e a saída pode levar até 20 s. Uma operação cortada ali vale como cortada por uma queda.

| Código | Quer dizer                                                                             | O que o supervisor do host faz                         |
| -----: | -------------------------------------------------------------------------------------- | ------------------------------------------------------ |
|      0 | Parada confirmada                                                                      | Nada                                                   |
|      1 | Exceção que chegou ao topo; falha do armazenamento; trava com uma CLI por mais de 30 s | Reinicia, até cinco partidas em 1 hora; depois desiste |
|      2 | Partida recusada                                                                       | Não reinicia                                           |

Quem escreve a linha com a causa: o ponto de entrada captura toda exceção no topo e escreve `controller-crashed`; a função de término que a montagem entrega a `createLog` escreve `storage-failed`; a espera pela trava escreve `lock-busy`, com o `pid` de quem a tem.

## Ligação da CLI

A CLI usa os contratos sem saber onde eles rodam. Quem decide é o ponto de entrada, pela trava.

| A trava está      | O que acontece                                                                                                                                                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Com o Controlador | A CLI fala com ele pelo socket. Se ele ainda não atende, tenta por até 5 s e desiste sem ter enviado                                                                                                                                                                                                                                   |
| Com outra CLI     | Espera por até 5 s e desiste, dizendo quem a tem                                                                                                                                                                                                                                                                                       |
| Livre             | A CLI a pega, e nenhum Controlador parte enquanto isso. Confere a situação dos registros antes de abrir banco. Com registros da própria Release, cria os módulos em modo `cli`, executa e fecha: o que o ato deixou pendente é feito na partida seguinte. Sem `records/`, o ato de aplicar a Configuração as cria como a partida faria |

**O que a CLI confere na máquina.** Antes da trava, só o `flock`. O ato que cria `records/` confere a máquina inteira, como a partida. A recusa usa os mesmos textos e sai com 2.

**Um banco que não abre, com a trava livre:** todo ato é recusado, com o nome do arquivo. As leituras seguem: a montagem põe no lugar daquele módulo contratos que lançam, e a parte dele aparece como indisponível. Neles, uma falha do armazenamento não termina a CLI.

1. **Protocolo:** HTTP do Node sobre `run/controller.sock`, acessível só ao dono. `POST /<assunto>/<função>`, com o argumento em JSON no corpo e a Release no cabeçalho `x-factory-release`. Antes de tudo, a CLI espera a resposta de um `GET /`, que não pede nada: um pedido a um Controlador preso ficaria na fila do socket e rodaria depois de ela dizer que nada foi enviado.
2. **Respostas:** 200, com a resposta do contrato; 409, quando a Release é outra, com a do Controlador; 404, para função que não existe ou não está exposta; 500, para defeito, que vai para o `log`, em `request-failed`, e o servidor segue atendendo. Um pedido incompleto é cortado, sem executar nada.
3. **Só é exposto** o que a CLI usa, em «Assuntos usados na 0.1». Uma função que segura um mutex nunca é exposta.
4. O prazo é da linha de comando, e fica na spec da CLI. Prazo vencido, conexão que cai depois do envio ou 500: a CLI não sabe o resultado, e repetir com a mesma identidade não repete o efeito.
5. Arquivo ou texto grande não passa pelo socket: a resposta traz o caminho, porque a CLI roda na mesma máquina, com o mesmo usuário.
6. **Toda leitura passa por Consultas; um ato vai direto ao dono.** Quatro leituras vão direto ao módulo, por usarem rede ou arquivos do time: `configuration-application.check`, `definition-application.check`, `change-export` e `run-sessions`.

## Quem impõe as fronteiras

| Peça                                        | O que cobre                                                                                                                                                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exports` e `dependencies`                  | Interno de outra parte; parte ou biblioteca não declarada                                                                                                                                                                                                                                         |
| `tsc`                                       | Caminho relativo que sai do pacote; resposta de outro módulo usada dentro de uma transação; função ou `kind` sem caso; função de contrato que não devolve `Promise`; variante sem tratamento                                                                                                      |
| oxlint, com um `.oxlintrc.json` só, na raiz | Camadas; `node:*`, relógio, rede e sorteio; `import type` entre partes; ciclos; quem importa `module`, `api-test/`, `test/doubles/` e os mecanismos de teste; chamada sem `await`, `switch` incompleto, carregamento que a análise não vê, `@ts-ignore` e parecidos, e `oxlint-disable` sem regra |
| `turbo boundaries`                          | Ciclo entre partes; parte ou biblioteca importada sem estar no `package.json`. O Turborepo ainda o chama de experimental                                                                                                                                                                          |
| Cobertura                                   | Código executável em `api/` que nenhum teste roda                                                                                                                                                                                                                                                 |
| Revisão do PR                               | Dependência nova sem ticket que a nomeie; `api/` que expõe entidade, conexão, SQL ou função; promessa sem caso; significado que mudou sem nome novo; marca de operação que muda a cada execução                                                                                                   |

**Testes de contrato.** Nenhuma ferramenta percebe que ninguém rodou os casos de um contrato na implementação real, e ela poderia divergir do substituto com tudo verde. Quem confere é a revisão do PR, abaixo.

**O que fica com a revisão do PR,** porque aparece no diff:

- parte nova sem os scripts `types`, `test` e `duplication`: o Turborepo a pularia e aprovaria;
- parte fora da tabela, dependência de posição igual ou maior que não forma ciclo, e `dashboard` que depende de contexto;
- código fora das pastas da estrutura, ou que não é `.ts`, salvo as duas exceções;
- regra de fronteira desligada, comentário de linter sem motivo, `jscpd:ignore`, `/* v8 ignore */`, `declare module` e `declare global`;
- em `src/`, uma biblioteca de `devDependencies` ou um import por dentro de `node_modules`; e, em `packages/`, `import()` com o caminho entre crases, que o linter não lê;
- um assunto com o nome de outro, e casos que importam outro assunto;
- assunto com função sem o arquivo em `api-test/`; e casos que ninguém roda com `'stand-in'` em quem declara, ou com `'real'` em quem implementa: tudo ficaria verde com a implementação real nunca testada.

**Desligar uma regra do linter** só com um comentário na linha ou na anterior, que nomeia a regra e dá o motivo: `// oxlint-disable-next-line eslint/complexity -- <motivo>`. `reportUnusedDisableDirectives` acusa a que sobrou. Não há arquivo de exceções para nenhuma verificação.

**Quem cria ou altera uma regra do linter ou dos tipos, ou atualiza uma dessas ferramentas,** mostra no PR, com um arquivo temporário, que a regra ainda acusa. O código do produto, em `packages/`, sempre tem teste. Uma ferramenta de desenvolvimento só tem quando um erro nela aprovaria tudo em silêncio; nas outras, e na configuração, quem muda mostra no PR que funciona.

**Regras de fronteira do linter,** que não se desligam: `no-restricted-imports`, `no-restricted-globals`, `no-restricted-properties`, `typescript/no-restricted-types`, `no-undef`, `import/no-cycle`, `import/no-dynamic-require`, `typescript/no-require-imports`, `typescript/consistent-type-imports`, `typescript/no-import-type-side-effects`, `typescript/triple-slash-reference`, `typescript/no-floating-promises`, `typescript/switch-exhaustiveness-check`, `no-eval` e `no-new-func`. A única exceção é `packages/assembly/src/factory.mjs`, que desliga `no-restricted-globals` na linha em que usa `Date`: ao recusar o Node, ele escreve o instante no `log`, e ainda não pode carregar nenhum `.ts`, nem `shared/clock/`. Além delas, `catch` e função vazios pedem comentário, fora de testes.

Cuidados com o oxlint: roda sempre com `--disable-nested-config` e `--type-aware`. O último `override` que casa com um arquivo substitui a regra inteira: o que vale ali tem de trazer `no-restricted-imports` completa. Quem altera uma regra repetida em vários `override` confere as irmãs. Num mesmo `no-restricted-imports`, um `group` só com `!`, para os pacotes permitidos, e `regex` para o resto, sem _lookahead_. Em `domain/` e `application/`, `no-undef` com só o ambiente `es2026`, mais `Temporal` como global de leitura, que o oxlint ainda não conhece. `import/no-cycle` com `ignoreTypes: false`; `no-floating-promises` com `ignoreVoid: false`; `switch-exhaustiveness-check` com `considerDefaultExhaustiveForUnions: false` e `allowDefaultCaseForExhaustiveSwitch: false`.
