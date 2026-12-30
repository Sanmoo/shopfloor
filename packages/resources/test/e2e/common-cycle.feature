# language: pt
Funcionalidade: Da Vaga à conta vazia

  # Um Trabalho recebe uma Vaga. A Factory constrói a Imagem do `Dockerfile` dele, confere se ela
  # serve e abre uma Sandbox. A Sandbox só é encerrada depois que Execução a deixa e que Engenharia
  # diz que o progresso está guardado. A Vaga só volta com a prova de que a máquina parou.
  #
  # O programa que confere a Imagem e que roda os comandos na Sandbox é o de verdade. A conta do
  # Provedor e a construção da Imagem são imitadas.

  Cenário: O ciclo comum de uma Sandbox
    Dado que a Instalação tem uma Vaga só, do Provedor main
    Quando às 10:00:00 o Trabalho W1 recebe a Vaga e pede a Imagem do `Dockerfile` dele
    E a construção termina, às 10:03:00
    Então a Factory confere a Imagem numa Sandbox à parte, e ela serve
    Quando essa Sandbox acaba, e W1 pede uma da Imagem
    Então ela nasce na conta do Provedor main, com a etiqueta que a identifica
    E Execução e Engenharia são avisadas de que ela abriu
    Quando Execução manda para a Sandbox um arquivo com três linhas fora de ordem
    E roda nela `sort linhas.txt -o em-ordem.txt`
    Então o comando termina sem erro
    E o arquivo `em-ordem.txt` chega da Sandbox com as três linhas em ordem
    Quando o Trabalho W2 pede uma Vaga
    Então ele não a recebe, porque W1 ocupa a única que há
    Quando às 11:00:00 Execução deixa a Sandbox
    Então às 11:00:01 a Factory ainda não mandou encerrá-la
    Quando Engenharia diz que o progresso está guardado
    Então a Factory manda encerrar a Sandbox às 11:00:01
    Quando W1 devolve a Vaga
    Então a Vaga ainda não voltou
    Mas às 11:00:11 o Provedor mostra que a Sandbox parou, e a Vaga volta
    E Execução e Engenharia são avisadas de que ela acabou
    E a conta do Provedor fica vazia, e nada fica rodando
    Quando o Trabalho W2 pede uma Vaga
    Então ele a recebe
    E nenhuma falha aparece no log
