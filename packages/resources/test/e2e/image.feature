# language: pt
Funcionalidade: A Imagem do `Dockerfile` do time

  # Toda Sandbox de trabalho nasce de uma Imagem. A Factory a constrói a partir do `Dockerfile` do
  # time, dentro da Vaga do primeiro Trabalho que precisa dela, e confere se ela serve. Construir
  # leva minutos: os mesmos arquivos só são construídos uma vez, também para outro repositório.
  #
  # Aqui, só Recursos é de verdade. Os outros módulos e a conta do Provedor são simulados.

  Cenário: A Imagem de um Trabalho serve aos seguintes
    Dado que construir a Imagem leva 170 segundos, e conferi-la, 220
    E que W1 tem uma Vaga
    Quando às 10:00:00 W1 pede a Imagem do `Dockerfile` dele
    Então ela começa a ser construída, com os arquivos do time e o programa da Factory
    E às 10:03:00, com a primeira Sandbox encerrada, outra começa a conferi-la
    E às 10:06:39 ela ainda não está pronta
    E às 10:06:40 ela está pronta, e Execução e Engenharia são avisadas
    Quando W1 acaba, e uma hora depois W2, de outro repositório, pede a Imagem dos mesmos arquivos
    Então ele a recebe na hora, sem construir de novo
    E a Sandbox de W2 nasce dela
    E nenhuma falha aparece no log

  Cenário: Um `Dockerfile` que não constrói
    Dado que a linha 4 do `Dockerfile` falha
    E que W1 tem uma Vaga
    Quando às 10:00:00 W1 pede a Imagem do `Dockerfile` dele
    Então ela é recusada, com o fim do que a construção escreveu: `Dockerfile:4: npm: not found`
    Quando W1 acaba, e W2 pede a Imagem dos mesmos arquivos
    Então ele recebe a mesma recusa, sem construir de novo
    Quando a causa deixa de existir, e o time manda W2 tentar de novo
    Então a Imagem é construída outra vez, e fica pronta
    E nenhuma falha aparece no log
    E nenhuma máquina fica na conta do Provedor

  Cenário: O Trabalho é cancelado no meio da construção
    Dado que construir a Imagem leva 1500 segundos, e conferi-la, 220
    E que W1 tem uma Vaga
    Quando às 10:00:00 W1 pede a Imagem do `Dockerfile` dele
    E às 10:15:00 o time cancela W1, e ele devolve a Vaga
    Então a Vaga ainda não voltou, porque a construção ainda roda
    Mas em até 50 segundos a construção para, e a Vaga volta
    E nenhuma máquina fica na conta do Provedor
