# language: pt
Funcionalidade: Parar os agentes quando alguém manda

  # Quem manda parar recebe a resposta na hora, e o agente pode levar até meio minuto para terminar.
  # A partir da resposta, nada do que ele faz vale. O time para um Trabalho; a parada da Instalação
  # para todos; e um agente sem Sandbox não tem onde trabalhar.

  Contexto:
    Dado que um agente trabalha na Execução do processo E1
    E que o Controlador está rodando, sem nada a fazer agora

  Cenário: A Instalação só para depois do agente
    Dado que o processo do agente não termina, nem à força
    Quando a Instalação começa a parar
    Então a parada espera por «O processo do agente ainda não terminou.»
    Quando o processo do agente enfim termina
    Então a parada não espera mais nada
    E a mesma Tentativa continua

  Cenário: Partir de novo não solta o que o time interrompeu
    Quando o time interrompe E1
    Então o agente termina na mesma hora
    Quando a Instalação para e parte de novo
    Então a Instalação não segura mais nada, e E1 continua interrompida

  Cenário: A Sandbox some
    Quando Recursos avisa que a Sandbox de E1 sumiu
    Então o agente termina na mesma hora
    E a Tentativa falhou, e a próxima não usa aquela Sandbox

  Cenário: Retomar antes de o último comando parar
    Dado que um comando do agente demora a parar na Sandbox
    Quando o time interrompe E1
    E o time retoma E1, com o processo do agente já encerrado
    Então nada começa na Sandbox
    Quando o comando enfim para
    Então a mesma Tentativa volta a andar na mesma hora
