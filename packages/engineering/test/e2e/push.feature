# language: pt
Funcionalidade: Enviar a branch de um Trabalho

  # A Factory aceitou a entrega do agente, e envia os commits para a branch do Trabalho no GitHub. Se o
  # GitHub recusa, ela não insiste: diz o motivo, e só outra Tentativa envia de novo. Se ninguém sabe
  # se o envio chegou, ela lê a branch antes de qualquer outra coisa. O que uma pessoa pôs na branch
  # fica como está.

  Contexto:
    Dado que um agente trabalha no Trabalho W1, a partir da `main` de `acme/shop`

  Cenário: A resposta do GitHub se perde, e o Controlador cai
    Dado que a Factory aceitou o commit `c1`
    E que o GitHub vai receber o próximo envio, e a resposta vai se perder
    Quando o processo publica
    Então ninguém sabe se o envio chegou
    Quando o Controlador parte de novo, e a branch é confirmada
    Então a branch de W1 está em `c1`, com um envio só

  Cenário: O Controlador cai depois do envio, antes de registrar que ele chegou
    Dado que a Factory aceitou o commit `c1`
    E que o Controlador vai cair depois do envio, antes de registrar que ele chegou
    Quando o processo publica
    E o Controlador parte de novo, e a branch é confirmada
    Então a branch de W1 está em `c1`, com um envio só

  Cenário: A mudança altera um workflow, e o GitHub App não pode
    Dado que a Factory aceitou o commit `c1`, que altera `.github/workflows/ci.yml`
    E que o GitHub vai recusar o próximo envio, por causa de `.github/workflows/ci.yml`
    Quando o processo publica
    Então a publicação para, e o motivo é:
      | esta mudança altera `.github/workflows/ci.yml`, e o GitHub App não pode escrever workflows |
    E a branch de W1 não existe no GitHub
    Quando uma pessoa envia `c1` à branch de W1, e o time manda tentar de novo
    Então a branch de W1 está em `c1`, com um envio só

  Cenário: A `main` mudou um workflow, e o GitHub App não pode levá-lo
    Dado que a Factory aceitou o commit `c1`
    E que a `main` mudou depois que W1 começou
    E que o GitHub vai recusar o próximo envio, por causa de `.github/workflows/ci.yml`
    Quando o processo publica
    Então a publicação para, e o motivo é:
      | a `main` mudou `.github/workflows/ci.yml` depois que este Trabalho começou, e o GitHub App não pode escrever workflows |
    E a branch de W1 não existe no GitHub

  Cenário: Um commit tem uma credencial, e a proteção do GitHub recusa o envio inteiro
    Dado que a Factory aceitou o commit `c1`
    E que o GitHub vai recusar o próximo envio, com esta mensagem:
      | error: GH013: Repository rule violations found for refs/heads/factory/42-9f3a1c2e. |
      | - Push cannot contain secrets |
      | path: keys.txt:1 |
    Quando o processo publica
    Então a publicação para, e o motivo é:
      | o GitHub recusou o envio |
    E o time lê a mensagem do GitHub:
      | push declined due to repository rule violations |
      | error: GH013: Repository rule violations found for refs/heads/factory/42-9f3a1c2e. |
      | - Push cannot contain secrets |
      | path: keys.txt:1 |
    E a branch de W1 não existe no GitHub
    Quando uma pessoa envia `c1` à branch de W1, e o time manda tentar de novo
    Então a branch de W1 está em `c1`, com um envio só

  Cenário: Alguém cria a branch `factory` durante o envio
    Dado que a Factory aceitou o commit `c1`
    E que uma pessoa vai criar a branch `factory` durante o próximo envio
    Quando o processo publica
    Então a publicação para, e o motivo é:
      | já existe uma referência com o nome da branch |
    E o time lê o nome da referência, `refs/heads/factory`
    E a branch de W1 não existe no GitHub

  Cenário: Alguém já pôs outro commit na branch de W1
    Dado que a Factory aceitou o commit `c1`
    E que uma pessoa pôs outro commit na branch de W1
    Quando o processo publica
    Então a publicação para, e o motivo é:
      | já existe uma referência com o nome da branch |
    E o time lê o nome da referência, `refs/heads/factory/42-9f3a1c2e`
    E a branch de W1 está como a pessoa deixou, sem nenhum envio
