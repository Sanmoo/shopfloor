# language: pt
Funcionalidade: Esperar a cota do modelo, e voltar sozinha

  # A assinatura tem uma janela de uso. Quando ela acaba, nada falhou: a Execução do processo espera, sem
  # gastar Tentativa nem dinheiro e sem pedir ninguém, e continua sozinha quando a cota volta.

  Contexto:
    Dado que são 23:00, e um agente trabalha na Execução do processo E1

  Cenário: A fila à noite
    Quando a cota do modelo dele acaba, e volta às 04:00
    E a Execução do processo E2 começa, com uma Vaga e o mesmo modelo
    E chega 04:00
    Então as duas esperam e devolveram a Vaga, e E2 nem pediu Sandbox
    Quando chega 04:02
    Então as duas têm um agente, cada uma na Tentativa em que estava

  Cenário: O Controlador cai no meio da espera
    Quando a cota do modelo dele acaba, e volta às 04:00
    E o Controlador cai à 01:00 e volta às 05:00
    Então E1 tem outro agente na mesma hora, na mesma Tentativa
    E nenhum outro começa depois dele

  Cenário: O time aplica outro modelo
    Quando a cota do modelo dele acaba, e volta às 04:00
    E às 23:10 o time aplica uma Definição com outro modelo
    Então em até 1 minuto E1 tem outro agente, com o modelo novo

  Cenário: O relógio da máquina está 90 s adiantado
    Quando a cota do modelo dele acaba, e volta às 04:00
    E às 04:01 o modelo ainda recusa, com uma hora que já passou
    Então E1 espera até as 05:01
    Quando chega 05:02
    Então E1 tem outro agente, na mesma Tentativa

  Cenário: A cota acaba para um subagente
    Quando o agente chama outro, cujo modelo não tem cota até as 04:00
    E chega 04:00
    Então E1 espera pelo modelo do subagente, e nenhum agente está vivo
    Quando chega 04:02
    Então o agente continua a conversa, e lê que a delegação foi interrompida
