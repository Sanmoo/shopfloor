# language: pt
Funcionalidade: Avisar o time no Ticket

  # Quando um Trabalho para, a Factory diz no Ticket o que houve, quem resolve e o comando a dar. Cada coisa é dita
  # uma vez. Se ela muda, sai outro Aviso, no lugar do primeiro.

  Cenário: Um Aviso para cada coisa que precisa de uma pessoa, e só enquanto ela dura
    Dado que o agente do Ticket está em curso
    Quando as Tentativas da atividade dele acabam
    Então o Ticket diz uma vez, no Aviso `a1`, que `build` falhou 3 vezes
    E o Trabalho não pede uma Vaga enquanto espera uma pessoa
    Quando o Controlador parte de novo, e os modelos da fila também acabam
    Então o Ticket diz, no Aviso `a2`, que nenhum modelo respondeu, e que ele substitui o `a1`
    Quando a Parada se resolve
    Então nenhum Aviso continua aberto, e o Ticket não diz mais nada
