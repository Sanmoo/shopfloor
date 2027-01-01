# language: pt
Funcionalidade: Disputar a Vaga e começar

  # Um Trabalho admitido espera a vez dele. Quando há uma Vaga, a Factory a dá ao primeiro da fila, prepara
  # a execução e a entrega a Execução, com tudo o que o Trabalho ainda pode gastar. Uma Vaga pedida ou é
  # usada, ou volta: nenhuma fica presa a quem não começou.

  Contexto:
    Dado que a única Vaga da Instalação está em uso
    E que os Tickets `#41` e `#42` foram admitidos, nesta ordem

  Cenário: A Vaga vai ao primeiro da fila, e depois ao segundo
    Quando a Vaga fica livre
    Então a execução de `#41` começa, com 180 minutos e 20 dólares
    E o agente de `#41` recebe de que Ticket é o trabalho
    E Engenharia conhece a branch de `#41`
    E o Trabalho de `#42` está: `na fila`
    Quando a execução de `#41` conclui, com o PR aberto
    Então a execução de `#42` começa, com 180 minutos e 20 dólares
    E a Vaga de `#41` foi devolvida

  Cenário: A Instalação para entre a Vaga e o começo
    Dado que a Instalação vai parar assim que `#41` receber a Vaga
    Quando a Vaga fica livre
    Então nenhuma execução começa
    Quando o Controlador parte de novo
    Então a execução de `#41` começa uma vez só, na mesma Vaga

  Cenário: A Instalação para entre a Vaga e o começo, e a label some antes da partida
    Dado que a Instalação vai parar assim que `#41` receber a Vaga
    Quando a Vaga fica livre
    Então nenhuma execução começa
    Quando alguém tira a label de `#41`
    E o Controlador parte de novo
    Então a execução de `#42` começa, com 180 minutos e 20 dólares
    E a Vaga de `#41` foi devolvida
    E a execução de `#41` nunca começou

  Cenário: O Controlador cai sem saber se a execução começou
    Dado que Execução aceita o começo de `#41`, e a resposta se perde
    Quando a Vaga fica livre
    E o Controlador cai, e parte de novo
    Então a execução de `#41` começa uma vez só, na mesma Vaga

  Cenário: Alguém altera o Pedido que a Factory guardou
    Dado que alguém altera o Pedido guardado de `#41`
    Quando a Vaga fica livre
    Então a execução de `#42` começa, com 180 minutos e 20 dólares
    Quando o Controlador parte de novo
    Então a execução de `#41` nunca começou
