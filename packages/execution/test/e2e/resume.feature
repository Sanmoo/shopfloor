# language: pt
Funcionalidade: Segurar a preparação de um ambiente, e retomá-la

  # Deixar um ambiente pronto pode levar meia hora. Quem manda parar no meio é atendido na hora: o que
  # já foi pedido termina, nada mais começa, e a Vaga volta para quem precisa dela. Quem retoma recebe
  # outra Sandbox, sem gastar uma Tentativa.

  Contexto:
    Dado que a Engenharia está pondo o código na Sandbox da Execução do processo E1

  Esquema do Cenário: <ordem>
    Quando <ordem>
    E a Engenharia termina
    Então nada mais vai para a Sandbox, e E1 devolve a Vaga
    Quando <volta>
    Então a preparação termina noutra Sandbox, na mesma Tentativa

    Exemplos:
      | ordem                       | volta                      |
      | o time suspende E1          | o time retoma E1           |
      | o time interrompe E1        | o time retoma E1           |
      | a Instalação começa a parar | a Instalação parte de novo |

  Cenário: A Sandbox não responde
    Quando Recursos avisa que a Sandbox não responde
    E a Engenharia termina
    Então nada mais vai para a Sandbox
    Quando Recursos avisa que a Sandbox voltou
    Então a preparação termina na mesma hora, na mesma Sandbox e na mesma Tentativa

  Cenário: A Sandbox some
    Quando Recursos avisa que a Sandbox sumiu
    E a Engenharia termina
    Então a Tentativa falhou, e só ela
