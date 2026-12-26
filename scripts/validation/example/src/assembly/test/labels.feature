# language: pt

Funcionalidade: Labels

  Cenário: Um Ticket sem a label não ocupa a Vaga
    Dado uma Factory com 1 Vaga
    Quando o time cria o Ticket "t1" com a label "bug"
    Então o Trabalho dele está em "ignored"
