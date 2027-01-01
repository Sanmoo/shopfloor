# language: pt
Funcionalidade: Decidir o que falta a um Trabalho

  # A cada ciclo, a Factory pergunta a Engenharia e a Execução como está cada Trabalho, e decide o que falta:
  # começar uma execução, esperar, ou chamar uma pessoa. A decisão sai do que elas dizem na hora. Se uma delas
  # não consegue dizer, nada é decidido, e o Trabalho ainda pode ser parado.

  Contexto:
    Dado que os Trabalhos dos Tickets `#41` e `#42` têm, cada um, uma execução corrente

  Cenário: Engenharia falha com um Trabalho, e a label dele some
    Dado que Engenharia falha quando alguém pergunta por `#41`
    Quando alguém tira a label de `#41`
    E a execução de `#42` conclui, com o PR aberto
    E a Factory lê os Tickets
    Então Execução sabe que a execução de `#41` tem de acabar
    E o Trabalho de `#41` está: `cancelando`
    E o Trabalho de `#42` está: `espera a revisão do PR`
    E só o Trabalho de `#41` aparece com defeito
    Quando Engenharia volta a responder
    Então nenhum Trabalho aparece com defeito

  Cenário: A execução conclui, e a mudança não está em PR nenhum
    Quando a execução de `#41` conclui, sem PR
    Então a Factory sabe que `#41` ficaria parado sem ninguém saber
    Quando o GitHub não responde a um ciclo
    E o Controlador parte de novo
    Então a Factory sabe disso desde a mesma hora
    Quando o PR de `#41` aparece
    E a Factory lê os Tickets
    Então `#41` não precisa mais de ninguém

  Cenário: A cota do modelo acaba, e o Controlador parte de novo
    Quando a execução de `#41` devolve a Vaga, e espera a cota até as 15:00
    Então o Trabalho de `#41` está: `espera a cota do modelo até 2026-12-26 15:00 UTC`
    Quando o Controlador parte de novo
    Então o Trabalho de `#41` está assim desde a mesma hora
