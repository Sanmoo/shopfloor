# language: pt
Funcionalidade: Continuar depois de um defeito da Factory

  # Um defeito da própria Factory atinge só o que quebrou. A Factory repete sozinha, com intervalos cada vez
  # maiores. Depois de seis falhas seguidas, o defeito aparece para o time. E o Trabalho só para, à espera de
  # alguém, quando há algo que o time possa pedir. Os outros Trabalhos não percebem.

  Contexto:
    Dado que um agente trabalha em cada uma das Execuções do processo E8, E9, E10 e E11
    E que a Engenharia quebra toda vez que confere o trabalho de E8
    E que a Factory quebra, seis vezes seguidas, ao encerrar o agente de E10
    E que Condução quebra, sete vezes seguidas, ao ouvir que E11 parou
    Quando os agentes de E8, E9 e E10 entregam um resultado certo, e o modelo recusa o pedido do de E11

  Cenário: Cada defeito fica onde aconteceu
    Então o resultado de E9 é aceito em menos de um minuto, e o PR dele, pedido
    E o time vê o defeito que segura o agente de E10, sem nenhuma Parada
    E a Factory encerra o agente de E10 na sétima vez, e aceita o resultado dele
    E E8 para, por um defeito da Factory, e o time vê o erro e quantas vezes ele aconteceu
    Quando o time manda verificar E8 de novo
    Então E8 para outra vez, com outra Parada
    Quando Engenharia deixa de quebrar, e o Controlador parte de novo
    Então o que o primeiro agente de E8 entregou é aceito, sem ninguém pedir
    E Condução ouve que E11 parou e, só depois, que a Vaga dela voltou
    E o time não vê mais nenhum defeito
