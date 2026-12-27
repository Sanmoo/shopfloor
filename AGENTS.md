# Regras do repositório

`shopfloor` constrói a Software Factory: uma fábrica local que transforma tickets autorizados em PRs revisáveis, com agentes e merge humano. O usuário inicia um agente por ticket, na própria máquina.

## Antes de começar, leia

- **Antes de consultar, criar, reivindicar ou alterar uma issue:** `docs/agents/issue-tracker.md`.
- **Antes de pôr ou tirar uma label de triagem:** `docs/agents/triage-labels.md`.
- **Antes da primeira rodada de uma sessão de grilling, e antes de escrever uma spec ou um ticket:** `docs/agents/grilling.md`.
- **Antes de criar uma parte, importar de outra, mexer em `api/` ou usar um mecanismo de `src/shared/`:** `docs/guides/architecture.md`.
- **Antes de escrever código, um verbete de glossário ou uma mensagem de commit:** `docs/guides/coding-standards.md`.
- **Antes de criar ou alterar um teste, e quando uma validação falhar:** `docs/guides/testing-strategy.md`.
- **Antes de nomear algo do produto:** o `GLOSSARY.md` do módulo dono, que `GLOSSARY-MAP.md` aponta.
- **Antes de reverter uma decisão de arquitetura ou de engenharia:** a ADR dela, em `docs/adr/`.

## Trabalho no repositório

| Passo                                                                                                   | Quem                               |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Reivindicar o ticket (assignee e comentário com a branch) e criar a worktree em `.worktrees/`           | Agente                             |
| Implementar, com `test:fast` no ciclo; depois `test:ci`, `test:mutation` e uma revisão em contexto novo | Agente                             |
| Fazer o push da própria branch e abrir o PR                                                             | Agente                             |
| Validar                                                                                                 | Actions                            |
| Revisar e fazer o merge, por rebase                                                                     | Usuário. Um agente nunca faz merge |

- **O corpo do PR** traz:
  - a síntese e `Closes #n`. O PR de um script de aceite não usa `Closes`: o ticket fecha quando o cenário passa num ensaio;
  - o teste que cobre cada mecanismo do ticket e o que mudou por parte afetada;
  - a contagem da mutação e uma linha por sobrevivente explicado;
  - se entrega algo que só uma pessoa confere, que a conferência foi feita.

  O resultado do `ci` fica fora: vale o check.

- **Fluxo completo:** o PR que completa um fluxo de ponta a ponta traz o cenário principal dele, com a marca `@principal`.
- **Conflito com a `main`:** rebase, `test:ci` de novo e `git push --force-with-lease` na própria branch. Sem conflito, a branch não é atualizada.
- **Controles** são os arquivos que decidem se uma mudança passa: o mecanismo de validação (`scripts/validation/`), o teste de arquitetura, as violações plantadas, a configuração do linter e dos tipos, os scripts de aceite que já existem, o `AGENTS.md`, `docs/agents/` e `.factory/`. **Um PR só altera um controle, ou `.github/workflows/`, se o ticket pede,** com uma frase que diz isso. Senão, quem revisa devolve o PR.
- **Falta uma decisão, ou a spec se contradiz:** pare e comente no próprio ticket.
- **Actions fora do ar:** o usuário tira o check da exigência do ruleset, integra com o relatório local do `ci` colado no PR e religa a exigência.
- **Token de teste** é escrito em partes, porque o push protection recusa um push com credencial de formato conhecido.
- **Resultado de prova e de pesquisa** fica em comentário da issue. O repositório só recebe código, documentação e amostras: nem arquivo nem branch de pesquisa, mesmo que uma skill peça.
- **Um módulo só ganha `AGENTS.md` próprio** quando tem algo que só vale nele.

## Validação

| Comando                 | Quando                                                                                                               | Serve para entregar?   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `npm run test:fast`     | No ciclo de trabalho                                                                                                 | Não                    |
| `npm run test:ci`       | Antes de abrir o PR, e depois de um rebase                                                                           | Sim, quando verde      |
| `npm run test:mutation` | Uma vez, com o `ci` verde, antes de abrir o PR. Cada sobrevivente ganha um teste que o acuse ou uma explicação no PR | Vai no corpo do PR     |
| `npm run test:full`     | No job de Release, ou quando alguém pede                                                                             | Condição para publicar |

A base é `origin/main`. Num PR empilhado, passe a branch de baixo ao `ci` e à mutação: `-- --base=<ref>`. O comando não busca nada na rede: faça `git fetch` antes.

| Execução, em 2 CPUs e 4 GB |                         Meta a quente | Teto a quente | Teto a frio |
| -------------------------- | ------------------------------------: | ------------: | ----------: |
| `fast`                     |                Mais rápido que o `ci` |          20 s |        60 s |
| `ci`, classe interna       | 10 s; 20 s se toca `sandbox-program/` |         180 s |       300 s |
| `ci`, classe contrato      |                                  30 s |         180 s |       300 s |
| `ci`, classe transversal   |                                 120 s |         180 s |       300 s |
| Integral (`test:full`)     |                                10 min |        10 min |      15 min |
| Mutação                    |                                     — |        10 min |      10 min |

A classe sai dos arquivos alterados, e o relatório a diz. Frio é o ambiente com dependências instaladas em que falta preparar o cache de uma ou mais etapas.

- **Acima da meta,** o relatório avisa e não reprova. Se a mudança introduziu a regressão, ela não está pronta para o merge até melhorar ou o usuário aceitar a exceção no PR.
- **Acima do teto,** a execução para, relata o que ficou incompleto e nunca é verde. Ache a causa antes de rodar de novo: só se repete quando ela é da infraestrutura. Senão, corrija a mudança.
- **A mutação que chega ao teto** termina «incompleta», e isso não impede o PR.
- Não se ganha tempo tirando cobertura, isolamento ou verificação. Só o usuário muda estes números.

A máquina precisa de `bubblewrap` e de namespaces de usuário liberados: sem eles, os testes que os usam falham. Mexer em Recursos (`src/resources/`) pede o Go na máquina. Mexer em `sandbox-program/`, ou rodar tudo, pede também o `gcc`.

## Partes e lista de permissões

Uma parte é uma pasta de primeiro nível de `src/`: `shared/`, com os mecanismos comuns; um módulo por contexto; `queries/`; `cli/`; `dashboard/`; e `assembly/`, que cria os módulos e os liga. Cada uma só usa partes de posição menor, na ordem que `docs/guides/architecture.md` dá.

A lista de permissões é o `include` do `tsconfig.json` de uma parte: tudo o que ela pode usar das outras.

- **Uma linha nova só entra se o ticket a nomeia.** Quem precisa de uma que o ticket não nomeia para e pergunta. O mesmo vale para alterar um arquivo de `api/`.
- São livres, sem ticket: `contract-cases` e `controlled-clock`, de `shared/`; e a linha de `api-test/` cujo assunto de `api/` o ticket já nomeou.
- A lista de permissões não é controle: basta o ticket nomear a linha.

## Release

- **O pedido do job com `publish` é a aprovação da Release.** Um agente só o faz quando o usuário manda, naquela conversa.
- Um ensaio, que é o pedido sem `publish`, qualquer agente pode fazer. Depois do merge de um script de aceite, peça um.

## Idioma

| Português                                                                         | Inglês                                         |
| --------------------------------------------------------------------------------- | ---------------------------------------------- |
| Specs, tickets, guias, ADRs, glossários, `AGENTS.md` e cenários                   | Código, nomes e comentários do código          |
| Tudo o que a Factory diz ao time, inclusive `message` e `fix` de todo diagnóstico | Tudo o que a Factory diz ao agente; os códigos |

O que o agente da Factory escreve ao time segue a língua do Ticket ou do repositório.
