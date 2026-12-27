# Regras do repositório

`shopfloor` constrói a Software Factory: uma fábrica local que transforma tickets autorizados em PRs revisáveis, com agentes e merge humano. O usuário inicia um agente por ticket, na própria máquina.

## Antes de começar, leia

- **Antes de consultar, criar, reivindicar ou alterar uma issue:** `docs/agents/issue-tracker.md`.
- **Antes de pôr ou tirar uma label de triagem:** `docs/agents/triage-labels.md`.
- **Antes da primeira rodada de uma sessão de grilling, e antes de escrever uma spec ou um ticket:** `docs/agents/grilling.md`.
- **Antes de criar uma parte, importar de outra, mexer em `api/` ou usar um mecanismo de `packages/shared/`:** `docs/guides/architecture.md`.
- **Antes de escrever código, um verbete de glossário ou uma mensagem de commit:** `docs/guides/coding-standards.md`.
- **Antes de criar ou alterar um teste, e quando uma validação falhar:** `docs/guides/testing-strategy.md`.
- **Antes de nomear algo do produto:** o `GLOSSARY.md` do módulo dono, que `GLOSSARY-MAP.md` aponta.
- **Antes de reverter uma decisão de arquitetura ou de engenharia:** a ADR dela, em `docs/adr/`.

## Trabalho no repositório

| Passo                                                                                         | Quem                               |
| --------------------------------------------------------------------------------------------- | ---------------------------------- |
| Reivindicar o ticket (assignee e comentário com a branch) e criar a worktree em `.worktrees/` | Agente                             |
| Implementar, com `test:ci`; depois `test:mutation` e uma revisão em contexto novo             | Agente                             |
| Fazer o push da própria branch e abrir o PR                                                   | Agente                             |
| Validar                                                                                       | Actions                            |
| Revisar e fazer o merge, por rebase                                                           | Usuário. Um agente nunca faz merge |

- **O corpo do PR** traz:
  - a síntese e `Closes #n`. O PR de um script de aceite não usa `Closes`: o ticket fecha quando o cenário passa num ensaio;
  - o teste que cobre cada mecanismo do ticket e o que mudou por parte afetada;
  - a contagem da mutação e uma linha por sobrevivente explicado;
  - se entrega algo que só uma pessoa confere, que a conferência foi feita.

  O resultado do `ci` fica fora: vale o check.

- **Fluxo completo:** o PR que completa um fluxo de ponta a ponta traz o cenário principal dele, com a marca `@principal`.
- **Conflito com a `main`:** rebase, `test:ci` de novo e `git push --force-with-lease` na própria branch. Sem conflito, a branch não é atualizada.
- **Controles** são os arquivos que decidem se uma mudança passa: o mecanismo de validação (`scripts/validation/`), o `turbo.json`, o `.npmrc`, o teste de arquitetura, a configuração do linter e dos tipos, os scripts de aceite que já existem, o `AGENTS.md`, `docs/agents/` e `.factory/`. **Um PR só altera um controle, ou `.github/workflows/`, se o ticket pede,** com uma frase que diz isso. Senão, quem revisa devolve o PR. O `package.json` de uma parte não é controle.
- **Mudou uma regra do linter ou dos tipos, ou a versão de uma ferramenta:** mostre no PR, com um arquivo temporário, que a regra ainda acusa.
- **Falta uma decisão, ou a spec se contradiz:** pare e comente no próprio ticket.
- **Actions fora do ar:** o usuário tira o check da exigência do ruleset, integra com a saída local do `test:ci` colada no PR e religa a exigência.
- **Token de teste** é escrito em partes, porque o push protection recusa um push com credencial de formato conhecido.
- **Resultado de prova e de pesquisa** fica em comentário da issue. O repositório só recebe código, documentação e amostras: nem arquivo nem branch de pesquisa, mesmo que uma skill peça.
- **Um módulo só ganha `AGENTS.md` próprio** quando tem algo que só vale nele.

## Validação

| Comando                 | Quando                                                                                                               | Serve para entregar?   | Limite |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------- | -----: |
| `npm run test:ci`       | No ciclo de trabalho, antes de abrir o PR e depois de um rebase                                                      | Sim, quando verde      |  5 min |
| `npm run test:mutation` | Uma vez, com o `ci` verde, antes de abrir o PR. Cada sobrevivente ganha um teste que o acuse ou uma explicação no PR | Vai no corpo do PR     | 10 min |
| `npm run test:full`     | No job de Release, ou quando alguém pede                                                                             | Condição para publicar | 15 min |

- **O Turborepo escolhe** o que roda, pelos arquivos alterados, e guarda o que passou: repetir o `test:ci` só roda o que mudou.
- **A base** é `origin/main`. Num PR empilhado, passe a branch de baixo ao `ci` e à mutação: `-- --base=<ref>`. O comando não busca nada na rede: faça `git fetch` antes. Sem nenhuma diferença para a base, o `ci` reprova, porque não validaria nada.
- **Acima do limite,** a execução para e nunca é verde. Ache a causa antes de rodar de novo: só se repete quando ela é da infraestrutura. Senão, corrija a mudança. A mutação que chega ao limite não impede o PR.
- Não se ganha tempo tirando cobertura ou verificação. Só o usuário muda os limites.

A máquina precisa de `bubblewrap` e de namespaces de usuário liberados: sem eles, os testes que os usam falham. Mexer em Recursos (`packages/resources/`) pede o Go na máquina. Mexer em `sandbox-program/`, ou rodar tudo, pede também o `gcc`.

## Partes e dependências

Uma parte é um pacote de `packages/`: `shared`, com os mecanismos comuns; um módulo por contexto; `queries`; `cli`; `dashboard`; e `assembly`, que cria os módulos e os liga. Cada uma só depende de partes de posição menor, na ordem que `docs/guides/architecture.md` dá.

O `exports` do `package.json` de uma parte diz o que é público; o `dependencies`, o que ela pode usar, das outras partes e das bibliotecas. Entre partes, o import é pelo nome do pacote.

- **Uma dependência nova só entra se o ticket a nomeia,** seja de outra parte ou de uma biblioteca. Quem precisa de uma que o ticket não nomeia para e pergunta. O mesmo vale para alterar um arquivo de `api/`.
- **A raiz só declara ferramentas.** Uma biblioteca fica no pacote que a usa.

## Release

- **O pedido do job com `publish` é a aprovação da Release.** Um agente só o faz quando o usuário manda, naquela conversa.
- Um ensaio, que é o pedido sem `publish`, qualquer agente pode fazer. Depois do merge de um script de aceite, peça um.

## Idioma

| Português                                                                         | Inglês                                         |
| --------------------------------------------------------------------------------- | ---------------------------------------------- |
| Specs, tickets, guias, ADRs, glossários, `AGENTS.md` e cenários                   | Código, nomes e comentários do código          |
| Tudo o que a Factory diz ao time, inclusive `message` e `fix` de todo diagnóstico | Tudo o que a Factory diz ao agente; os códigos |

O que o agente da Factory escreve ao time segue a língua do Ticket ou do repositório.
