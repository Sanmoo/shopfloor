# language: pt
Funcionalidade: Cancelar, entregar e encerrar

  # Um Trabalho acaba de um destes dois jeitos: entregue, quando o PR dele chega à branch de destino, por quem
  # for; ou cancelado, pelo time. Cancelado só depois de o agente parar, e de a Factory conferir o PR uma última
  # vez. Quando ele acaba, a Factory tira a label, e diz no Ticket por que parou ou fecha a issue.

  Contexto:
    Dado que o Trabalho tem um agente em curso, e o PR #7 aberto

  Cenário: Alguém tira a label com o agente em curso
    Dado que o Ticket diz como cancelar, e que a resposta pode levar meia hora
    Quando alguém tira a label do Ticket
    Então Execução sabe que o agente tem de parar
    E o Trabalho está: `cancelando`
    E o Ticket ainda não diz nada
    Quando o agente para
    Então o Ticket diz que o Trabalho foi cancelado, com o PR que ficou aberto
    E Engenharia e Execução sabem do fim da Unidade
    E o Trabalho está: `cancelado: a Factory não cuida mais deste Trabalho`
    Quando alguém põe a label de volta, e Engenharia falha na primeira pergunta
    Então o Ticket não entra: `previous-pr-open`
    Quando o registro do Trabalho se estraga em Engenharia
    Então o Ticket espera: `a Factory não conseguiu ler o que o Trabalho w1 deixou`
    Quando o registro volta a ser o que era, e alguém fecha o PR
    Então o Ticket entra de novo, em outro Trabalho

  Cenário: Alguém tira a label, e fecha o Ticket antes de o agente parar
    Quando alguém tira a label do Ticket
    E alguém fecha o Ticket
    E o agente para
    Então o Ticket diz que, para recomeçar, é preciso reabri-lo

  Cenário: O merge fecha o Ticket, e o GitHub demora a falar do PR
    Dado que o agente concluiu
    Quando alguém integra o PR, e o merge fecha o Ticket, e ninguém consegue ler o PR
    Então o Trabalho está: `espera uma leitura do Ticket ou do PR`
    Quando o PR volta a ser lido, integrado no destino
    Então o Trabalho está: `entregue`
    E a label sai do Ticket, e ele não diz que foi cancelado
    Quando o Controlador parte de novo
    Então o Pedido continua guardado, e nada falta fazer
