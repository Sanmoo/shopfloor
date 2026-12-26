# language: pt

@principal
Funcionalidade: Vagas

  Cenário: Um Ticket espera a Vaga que outro ocupa
    Dado uma Factory com 1 Vaga
    Quando o time cria o Ticket "t1" com a label "ready"
    Então o Trabalho dele está em "started"
    Quando o time cria o Ticket "t2" com a label "ready"
    Então o Trabalho dele está em "queued"
