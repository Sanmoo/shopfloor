# language: pt
Funcionalidade: Do registro à integração

  # O caminho inteiro de um Trabalho. A Factory copia o repositório, entrega o código ao agente, guarda
  # o que ele faz, publica a branch, abre o PR e mantém nele um comentário só, que ela refaz quando há
  # algo novo a dizer. Quem integra é uma pessoa.

  Cenário: Um Trabalho é registrado, um agente o faz, e uma pessoa integra o PR
    Dado que a Instalação ainda não tem o repositório `acme/shop`
    E que outras pessoas já abriram 6 PRs nele
    Quando o Trabalho W1 é registrado, e um agente começa
    Então a Instalação tem o repositório, e o ambiente do agente é o do commit em que W1 começa
    E o agente compara o que faz com a `main`, sem nenhum acesso ao GitHub
    Quando o agente faz o commit `c1` e pede para o guardar
    E faz `c2` e `c3`, e entrega
    Então `c1` e `c3` estão guardados, e a versão 1 é `c3`
    Quando Condução informa o estado «espera a revisão do PR»
    E o processo publica, com um alerta e um texto para o time
    Então a branch de W1 está em `c3`, e o PR é o #7
    E o PR tem um comentário só, com estas partes, nesta ordem:
      | **Prontidão:** esta versão da Factory não avalia a prontidão.                     |
      | _A Factory escreveu isto em                                                       |
      | **Trabalho:** espera a revisão do PR                                              |
      | _Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._ |
      | - Falta testar o estorno.                                                         |
      | > 42 testes passam.                                                               |
    Quando uma pessoa integra o PR na `main`
    Então Condução é informada, uma vez, de que o PR #7 chegou ao destino
    Quando Condução informa o estado «entregue»
    E o Trabalho termina
    Então o PR tem um comentário só, com estas partes, nesta ordem:
      | **Integrado** em `main`, no commit |
      | **Trabalho:** entregue             |
      | - Falta testar o estorno.          |
    E nada mais fica por fazer
