# language: pt
Funcionalidade: Conferir o que o agente entregou

  # O agente diz que terminou, e a Factory não acredita: ela lê o que ele deixou na Sandbox, sem usar a
  # configuração do `git` dele, e traz os commits para a Instalação. O que está errado volta ao agente
  # de uma vez só, com tudo o que falta corrigir. O código só vira versão quando não falta nada.

  Contexto:
    Dado que um agente trabalha no Trabalho W1, a partir da `main` de `acme/shop`

  Cenário: A entrega tem tudo errado, e a seguinte passa
    Dado que ele parou no meio de um rebase, com o HEAD solto
    E que ele deixou um stash
    E que ele alterou `src/pay.ts` e pôs a alteração no índice
    E que ele alterou `README.md` e não a pôs
    E que ele criou `src/new.ts`, que nenhum `.gitignore` cobre
    E que uma ferramenta criou a pasta `.cache`, com o próprio `.gitignore`
    Quando ele entrega
    Então a Factory devolve a entrega, e diz ao agente, em inglês:
      | A rebase, merge or cherry-pick is not finished. Finish or abort it. |
      | HEAD is not on the branch `factory/42-9f3a1c2e`. Go back to it, with your commits there. |
      | These files have changes that are not committed: `README.md`, `src/pay.ts`. Commit or undo them. `git status` may not show all of them. |
      | These new files are not committed, and no .gitignore covers them: `src/new.ts`. Commit, ignore or delete them. |
      | There is a stash. Apply and commit it, or drop it. |
    E W1 ainda não tem versão
    Quando ele termina o rebase, commita tudo na branch e tira o stash
    E entrega de novo
    Então a Factory aceita a entrega
    E o último commit dele é a versão vigente de W1, com `src/new.ts` e sem `.cache`

  Cenário: As mensagens de alguns commits fechariam uma issue no GitHub
    Dado que ele fez um commit com cada um destes textos no corpo da mensagem:
      | Fixes #12 |
      | Card payments, closes: GH-12 |
      | Resolved acme/api#12 |
      | fix https://github.com/acme/shop/issues/12 |
      | fix: soma o total, como pede #12 |
    E que a `main` ganhou um commit com a mensagem `Closes #7`, e ele o trouxe num merge que diz `Merge main, fixes #13`
    Quando ele entrega
    Então a Factory devolve a entrega, e diz quais commits são, e o trecho de cada um:
      | Fixes #12 | Fixes #12 |
      | Card payments, closes: GH-12 | closes: GH-12 |
      | Resolved acme/api#12 | Resolved acme/api#12 |
      | fix https://github.com/acme/shop/issues/12 | fix https://github.com/acme/shop/issues/12 |
      | Merge main, fixes #13 | fixes #13 |
    E W1 ainda não tem versão
    Quando ele refaz só essas mensagens, do jeito que a Factory disse
    E entrega de novo
    Então a Factory aceita a entrega
    E o código é o mesmo de antes

  Esquema do Cenário: O agente esconde uma alteração do próprio `git`: <como>
    Dado que <como>
    E que o `git status` dele diz que não falta nada
    Quando ele entrega
    Então a Factory devolve a entrega, e diz ao agente, em inglês:
      | <o que ele lê> |

    Exemplos:
      | como                                                            | o que ele lê |
      | ele alterou `README.md` e mandou o `git` ignorar a alteração     | These files have changes that are not committed: `README.md`. Commit or undo them. `git status` may not show all of them. |
      | ele criou `notes.txt` e o pôs na lista de exclusão do repositório | These new files are not committed, and no .gitignore covers them: `notes.txt`. Commit, ignore or delete them. |
