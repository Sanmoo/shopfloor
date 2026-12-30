# language: pt
Funcionalidade: Mudar um Provedor em uso

  # O time troca os Provedores no `config.yaml`. O que deixaria uma Sandbox rodando fora do alcance
  # da Factory é recusado. Para tirar um Provedor em uso, o time baixa a capacidade dele a zero,
  # espera a última Sandbox acabar e só então o tira.
  #
  # Aqui, só Recursos é de verdade. Os outros módulos e a conta do Provedor são simulados.

  Cenário: A troca de um Provedor por outro, com uma Sandbox viva
    Dado que o Provedor main tem a única Vaga, e W1 usa uma Sandbox nela
    Quando o time tira main do `config.yaml` e põe outro no lugar, com o nome b
    Então a Factory recusa a mudança, por causa da Sandbox e da Vaga de W1:
      | O que houve | O Provedor `main` ainda tem Sandbox ou Vaga em uso, e não pode sair.                                       |
      | O que fazer | Declare a capacidade 0 nele e mantenha a soma em outro, ou espere, e repita depois do fim da Sandbox. |
    Quando o time muda a região de main
    Então a Factory recusa a mudança, por causa da Sandbox e da Vaga de W1:
      | O que houve | O Provedor `main` ainda tem Sandbox ou Vaga em uso, e não pode mudar de `region`.                          |
      | O que fazer | Declare a capacidade 0 nele e mantenha a soma em outro, ou espere, e repita depois do fim da Sandbox. |
    Quando o time baixa a capacidade de main para 0 e acrescenta b, com capacidade 1
    Então a Factory aceita a mudança
    E a Sandbox de W1 continua viva
    E W2 pede uma Vaga e não a recebe, porque W1 ainda ocupa a única que há
    Quando W1 acaba, a Sandbox dele para, e a Vaga volta
    Então Condução é avisada de que há Vaga, e W2 pede de novo e recebe uma em b
    Quando o time tira main do `config.yaml`
    Então a Factory aceita a mudança
