# language: pt
Funcionalidade: Parar o Controlador no meio do trabalho, e partir de novo
  # O commit do agente só existe na Sandbox, que a parada encerra: a Factory o guarda antes, na Instalação.

  Cenário: O time para o Controlador durante o trabalho e, na partida seguinte, W1 chega ao PR
    Dado o Trabalho W1, com o agente em curso e um commit que a Instalação ainda não preservou
    Quando às 10:05:00 o time manda parar
    E o Provedor só confirma o fim da Sandbox às 10:05:15
    Então às 10:05:02 a consulta mostra que a parada espera Recursos, pela Sandbox de W1
    E nenhum agente começa e nada é enviado ao GitHub depois das 10:05:00
    E o Controlador sai com a parada confirmada, e o commit está preservado na Instalação
    Quando às 10:10:00 o Controlador parte de novo
    Então W1 continua do commit preservado, numa Sandbox nova, na mesma Tentativa
    E há um PR só, com esse commit, e um comentário operacional só
