# language: pt
Funcionalidade: Saber se um Trabalho ainda pode seguir

  # Execução pergunta antes de cada passo do agente, e Engenharia, antes de cada envio ao GitHub. A
  # resposta sai do que Condução gravou, sem perguntar a ninguém. Uma retirada vale assim que o
  # Ticket é lido, mesmo que o Trabalho ainda não saiba dela.

  Contexto:
    Dado que os Trabalhos dos Tickets `#41` e `#42` têm, cada um, uma execução corrente

  Cenário: A label some, e o Controlador cai antes de o Trabalho saber
    Quando alguém tira a label de `#41`
    E o Controlador lê o Ticket, e cai antes de mudar o Trabalho
    Então a execução de `#41` não pode seguir: `o Ticket não autoriza mais este Trabalho`
    Quando alguém põe a label de volta em `#41`
    E o Controlador parte de novo
    Então a execução de `#41` não pode seguir: `o Trabalho está sendo encerrado`
    E a execução de `#42` pode seguir
    E nenhum Trabalho aparece com defeito

  Cenário: O GitHub não responde a um ciclo
    Quando o GitHub não responde a um ciclo
    Então ninguém sabe se a execução de `#41` pode seguir
    E o registro dos Tickets continua como estava
    Quando o GitHub volta a responder
    Então a execução de `#41` pode seguir

  Cenário: O registro de um Trabalho não pode ser lido
    Quando o registro do Trabalho de `#41` se estraga
    Então ninguém sabe se a execução de `#41` pode seguir
    E a execução de `#42` pode seguir
    Quando alguém tira a label de `#42`
    E o Controlador parte de novo
    Então a execução de `#42` não pode seguir: `o Trabalho está sendo encerrado`
    E só o Trabalho de `#41` aparece com defeito
    Quando o registro do Trabalho de `#41` volta a ser o que era
    E o Controlador parte de novo
    Então a execução de `#41` pode seguir
    E nenhum Trabalho aparece com defeito

  Cenário: O registro de um Ticket não pode ser lido
    Quando o registro do Ticket `#41` se estraga
    E o Controlador parte de novo
    Então ninguém sabe se a execução de `#41` pode seguir
    E a execução de `#42` pode seguir
    E só o Trabalho de `#41` aparece com defeito
    Quando o registro do Ticket `#41` volta a ser o que era
    E o Controlador parte de novo
    Então a execução de `#41` pode seguir
    E nenhum Trabalho aparece com defeito
