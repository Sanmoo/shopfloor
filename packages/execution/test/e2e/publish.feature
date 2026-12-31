# language: pt
Funcionalidade: Publicar o que foi aceito

  # Quem envia o código e abre o PR é Engenharia. Execução pede uma vez, espera e grava cada resposta.
  # Enquanto ninguém sabe se o PR saiu, nada é pedido de novo: outro pedido poderia abrir dois.

  Contexto:
    Dado que o resultado de um agente foi aceito na Execução do processo E1, com uma versão do código

  Cenário: O PR é aberto
    Então a Factory pede para publicar a versão aceita, com o título e o texto que o agente escreveu
    Quando Engenharia abre o PR
    Então E1 chega ao fim, com os alertas do agente para o time ver
    E a Factory pediu para publicar uma vez

  Cenário: Ninguém sabe se o PR foi aberto, e o Controlador parte de novo
    Quando o GitHub não responde a Engenharia
    Então E1 espera
    Quando o Controlador parte de novo
    E passa uma hora
    Então E1 espera
    Quando as consultas de Engenharia ao GitHub acabam sem resposta
    Então E1 para, com o motivo de Engenharia
    Quando Engenharia descobre que o PR foi aberto
    Então E1 chega ao fim, com os alertas do agente para o time ver
    E a Factory pediu para publicar uma vez

  Cenário: Alguém tem de consertar algo antes
    Quando Engenharia diz que já existe uma referência com o nome da branch
    Então E1 para, com o motivo de Engenharia
    Quando o time conserta e manda verificar de novo
    Então a Factory pede outra vez, na mesma Tentativa
    Quando o GitHub recusa o envio
    Então E1 para, com o motivo de Engenharia
    Quando o time dá mais uma Tentativa
    Então a Factory pede outra vez, noutra Tentativa
    Quando Engenharia abre o PR
    Então E1 chega ao fim, com os alertas do agente para o time ver

  Cenário: A resposta chega com o Trabalho interrompido
    Quando o time interrompe E1
    E Engenharia abre o PR
    Então E1 não anda
    Quando o time retoma E1
    Então E1 chega ao fim, com os alertas do agente para o time ver
