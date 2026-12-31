# language: pt
Funcionalidade: Partir depois de uma queda, com um agente no meio do trabalho

  # O agente de uma atividade roda num processo desta máquina, e os comandos dele, na Sandbox. Uma
  # queda corta os dois no meio. Antes de pôr outro agente no lugar, a Factory prova que o anterior
  # parou, guarda a conversa dele, para o próximo continuar, e conta o que ele gastou.

  Contexto:
    Dado que um agente trabalha na Execução do processo E1, com um comando rodando na Sandbox
    E que ele deixou na máquina um programa que ignora os pedidos de parar
    E que a conversa dele já tem 12 mensagens, três delas de custo desconhecido, e a Factory ainda não contou as duas últimas
    Quando o Controlador cai, com o agente ainda vivo

  Cenário: A Factory encerra o agente, guarda a conversa dele e põe outro no lugar
    Quando o Controlador parte de novo
    Então nada do agente roda mais nesta máquina
    E o comando dele na Sandbox foi interrompido, e não rodou de novo
    E a Factory guarda a conversa dele uma vez, inteira
    E o custo de cada mensagem foi contado uma vez
    E nenhum acesso dele a uma credencial continua aberto
    E a pasta do agente não existe mais
    E só depois disso outro agente começou, na mesma Tentativa, e continua a conversa

  Cenário: O registro de outra Execução do processo está estragado
    Dado que o registro de E2, que tem uma conversa guardada, não pode ser lido
    Quando o Controlador parte de novo
    Então nada do agente roda mais nesta máquina
    E a conversa guardada de E2 continua lá
