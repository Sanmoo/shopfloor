# language: pt
Funcionalidade: Guardar o trabalho de uma atividade interrompida

  # Uma atividade pode parar no meio: o time interrompe, a cota acaba, a Instalação para. A Sandbox vai
  # embora, e com ela iria o que o agente ainda não tinha commitado. Antes disso, a Factory faz ela mesma
  # um commit, o commit de emergência, e o traz para a Instalação. A Sandbox seguinte começa dele.

  Contexto:
    Dado que um agente trabalha no Trabalho W1, a partir da `main` de `acme/shop`
    E que ele fez o commit `c1`

  Cenário: O que não estava em nenhum commit volta na Sandbox seguinte
    Dado que ele alterou `src/pay.ts`
    E que ele apagou `old.txt`
    E que ele criou a imagem `logo.png`
    E que ele criou `.env`, que nenhum `.gitignore` cobre
    E que ele criou o executável `run.sh`
    E que ele criou o link `docs`, para `src`
    E que ele criou a pasta `tmp`, que é outro repositório Git
    Quando a atividade é interrompida
    Então a Factory guarda o trabalho, e só depois libera a Sandbox
    E o último commit guardado é da Factory, sobre `c1`, e diz:
      | wip: trabalho não commitado, salvo pela Factory |
      |  |
      | Este conteúdo pode estar incompleto. Reorganize-o em commits seus antes de concluir. |
      |  |
      | Factory-Emergency: 0 |
    Quando a Sandbox acaba, e a atividade continua em outra
    Então a pasta é a mesma, menos `tmp`, e o `git status` diz que não falta nada
    E o agente lê, em inglês:
      | Your earlier work on this task is back, at commit e1. |
      | The factory made the commit e1 with work you had not committed. Redo its content in commits of your own before you finish. |
      | The Git repository in `tmp/`, inside the code, was not saved. |
    Quando ele entrega sem mudar nada
    Então a Factory devolve a entrega, e diz ao agente, em inglês:
      | The factory made the commit e1 to save work you had not committed. Redo its content in commits of your own. |
    Quando ele refaz o conteúdo em um commit dele, e entrega
    Então a Factory aceita a entrega, e o commit dele é a versão vigente de W1

  Cenário: Só havia outro repositório Git
    Dado que ele criou a pasta `tmp`, que é outro repositório Git
    Quando a atividade é interrompida
    Então a Factory guarda o trabalho, e só depois libera a Sandbox
    E o último commit guardado é `c1`
    Quando a Sandbox acaba, e a atividade continua em outra
    Então a pasta é a mesma, menos `tmp`, e o `git status` diz que não falta nada
    E o agente lê, em inglês:
      | Your earlier work on this task is back, at commit c1. |
      | The Git repository in `tmp/`, inside the code, was not saved. |
