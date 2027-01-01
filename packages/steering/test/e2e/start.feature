# language: pt
Funcionalidade: Terminar na partida o que ficou pela metade

  # O Controlador pode cair a qualquer momento. O que ele ainda devia está nos registros, e a partida seguinte
  # termina tudo sozinha, uma vez só.

  Cenário: O Controlador cai com um pouco de tudo por fazer
    Dado que os agentes de `#41` e `#42` estão em curso
    E que o Trabalho de `#41` foi cancelado, e ninguém confirmou que sabe do fim dele
    E que o comando `a1 resume minutes 60` já mudou o limite de `#42`, e a atividade ainda não seguiu
    E que a execução de `#43` foi pedida, e a resposta se perdeu
    E que a Vaga de `#44` foi pedida, e a resposta se perdeu
    E que a Reivindicação de `#45` foi enviada, e a resposta se perdeu
    Quando o Controlador cai, e parte de novo
    Então o Ticket `#41` diz uma vez que o Trabalho foi cancelado, e a Vaga dele foi devolvida
    E o comando em `#42` teve a resposta: `a1 resolvido: limite de tempo de 30 para 60 minutos. Estado: na fila.`
    E o agente de `#43` está em curso, numa execução só
    E o agente de `#44` está em curso, na Vaga que já era dele
    E `#45` tem uma Reivindicação só
    E nada aparece quebrado
