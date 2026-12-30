# language: pt
Funcionalidade: Da Vaga à conta vazia

  # Um Trabalho recebe uma Vaga e uma Sandbox nela. A Sandbox só é encerrada depois que Execução diz
  # que acabou de usá-la e Engenharia diz que o progresso está salvo. A Vaga só volta com a prova de
  # que a máquina parou.

  Cenário: O ciclo comum de uma Sandbox
    Dado que o Trabalho W1 recebeu às 10:00:00 a única Vaga do Provedor, e pediu uma Sandbox nela
    Quando a Sandbox de W1 fica pronta
    Então Execução e Engenharia são avisadas de que ela abriu
    E a Sandbox de W1 está viva
    Quando às 11:00:00 Execução retira a Proteção de uso
    Então às 11:00:01 a Factory ainda não mandou encerrar a Sandbox
    Quando Engenharia retira a Proteção de preservação
    Então a Factory manda encerrar a Sandbox às 11:00:01
    Quando W1 devolve a Vaga
    Então a Vaga ainda não voltou
    Mas às 11:00:11 o Provedor mostra que a Sandbox parou, e a Vaga volta
    E Execução e Engenharia são avisadas de que ela acabou
    E a conta do Provedor está vazia
    Quando o Trabalho W2 pede uma Vaga
    Então W2 recebe a Vaga, e a Sandbox dele começa a ser criada
    E nenhuma falha aparece no log
