# language: pt
Funcionalidade: Mostrar o que quebrou, sem parar o resto

  # Um registro que não pode ser lido para só o Trabalho dele. A Factory diz qual é, e os outros seguem.

  Esquema do Cenário: O registro de um <o quê> se estraga, e depois volta a ser o que era
    Dado que o agente do Ticket `#41` está em curso
    Quando o registro do <o quê> de `#41` se estraga, e passa meia hora
    Então a Factory mostra que não consegue ler <qual>
    E mostra um defeito que se repete há mais de cinco vezes
    E o agente de `#41` não ouve que pode seguir, e nenhum comando é aceito em `#41`
    Quando alguém põe a label no Ticket `#42`
    Então a Factory assume `#42`, e o agente dele começa
    E os registros não podem ser encerrados por causa de <estragado>
    Quando o registro volta a ser o que era, e passam quinze minutos
    Então nada aparece quebrado, e o agente de `#41` pode seguir

    Exemplos:
      | o quê    | qual                         | estragado                  |
      | Trabalho | `o Trabalho w1 de acme/a#41` | `Trabalho w1 de acme/a#41` |
      | Ticket   | `o Ticket acme/a#41`         | `Ticket acme/a#41`         |
