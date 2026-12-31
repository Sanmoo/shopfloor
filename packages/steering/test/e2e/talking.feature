# language: pt
Funcionalidade: Falar com os outros módulos sem perder nada

  # O que um Trabalho decide só vale quando os outros módulos sabem: Execução para o agente, Engenharia
  # deixa de aceitar envios, Recursos solta a Vaga. Cada um tem a sua fila. Quem falha segura só a dele, e
  # nada se perde nem conta duas vezes.

  Contexto:
    Dado que os Trabalhos dos Tickets `#41` e `#42` têm, cada um, uma execução corrente

  Cenário: Engenharia falha por uma hora, e a label some
    Dado que o Trabalho de `#42` terminou, e que Engenharia falha a cada chamada
    Quando passa uma hora
    E alguém tira a label de `#41`
    E a Factory lê os Tickets
    Então Execução sabe que a execução de `#41` tem de acabar
    E Execução ainda não sabe do fim da Unidade de `#42`
    Quando Engenharia volta a responder
    Então Engenharia e Execução sabem do fim da Unidade de `#42`

  Cenário: Execução falha ao suspender, e a label some
    Dado que Execução falha a cada ordem de suspender
    E que o GitHub não responde a um ciclo
    Quando passa uma hora
    E alguém tira a label de `#41`
    E a Factory lê os Tickets
    Então Execução sabe que a execução de `#41` tem de acabar
    E o defeito com `#41` some

  Cenário: Execução não responde à ordem de encerrar
    Dado que Execução não responde a nenhuma ordem
    Quando alguém tira a label de `#41`
    E a Factory lê os Tickets, e passam cinco minutos
    Então a Factory repete a ordem de encerrar a execução de `#41` a cada minuto
    E o defeito com `#41` aparece
    Quando Execução volta a responder
    Então Execução sabe que a execução de `#41` tem de acabar
    E o defeito com `#41` some

  Cenário: A Instalação está parando, e o PR é integrado em outra branch
    Dado que o GitHub não responde a um ciclo
    E que Execução, parando, não aceita soltar a execução de `#41`
    Quando Engenharia conta que o PR de `#41` foi integrado em outra branch
    Então Execução sabe na hora que a execução de `#41` tem de acabar

  Cenário: A execução acaba antes de o aviso dela chegar
    Dado que a execução de `#41` já acabou, e o aviso ainda não chegou
    Quando alguém tira a label de `#41`
    E a Factory lê os Tickets
    Então o Trabalho de `#41` não tem mais execução corrente
    E a Vaga de `#41` ainda não foi solta
    Quando o aviso do fim da execução de `#41` chega
    Então a Vaga de `#41` é solta na hora, e o gasto conta uma vez
    Quando o Controlador parte de novo
    E o aviso do fim da execução de `#41` chega
    Então a Vaga de `#41` foi solta uma vez só, e o gasto conta uma vez

  Cenário: O GitHub falha durante uma publicação, e volta
    Dado que o GitHub não responde a um ciclo
    E que a execução de `#41` parou porque ninguém sabia se ela podia publicar
    Quando a Factory lê os Tickets
    Então a Factory manda Execução verificar de novo a Parada de `#41`
    Quando o GitHub não responde a um ciclo
    E o Controlador parte de novo
    Então a Factory mandou verificar de novo a Parada de `#41` uma vez só
