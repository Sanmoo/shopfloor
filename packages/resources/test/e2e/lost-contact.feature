# language: pt
Funcionalidade: A Factory perde o contato com a Sandbox

  # Os comandos de um agente rodam dentro da Sandbox, longe da Instalação. A rede entre as duas pode
  # cair, e elas também. Mesmo assim, um comando nunca roda duas vezes, e nada fica rodando
  # esquecido. O programa que roda dentro da Sandbox, aqui, é o de verdade.

  Cenário: A rede cai no meio de um comando, e volta logo
    Dado que W1 usa uma Sandbox
    Quando Execução roda nela um comando, e a rede cai por 10 segundos no meio dele
    Então a Factory insiste, e espera 1, 5 e 15 segundos entre uma vez e outra
    E recebe a resposta do comando, que terminou sem erro e rodou uma vez só
    Quando ninguém mais precisa da Sandbox
    Então a conta do Provedor fica vazia, e nada fica rodando

  Cenário: A rede cai no meio de um comando, e demora a voltar
    Dado que W1 usa uma Sandbox
    Quando Execução roda nela um comando, e a rede cai no meio dele
    Então a Factory insiste, e espera 1, 5 e 15 segundos entre uma vez e outra
    E responde a Execução que não alcança a Sandbox
    Quando a rede volta, e Execução pede o mesmo comando
    Então recebe a resposta do comando, que terminou sem erro e rodou uma vez só
    Quando ninguém mais precisa da Sandbox
    Então a conta do Provedor fica vazia, e nada fica rodando

  Cenário: A ordem de interromper chega antes do comando
    Dado que W1 usa uma Sandbox
    E que Execução mandou rodar nela um comando, e a rede atrasa o pedido
    Quando o time interrompe o Trabalho, e a ordem chega primeiro
    E o pedido atrasado chega
    Então o comando não roda
    Quando ninguém mais precisa da Sandbox
    Então a conta do Provedor fica vazia, e nada fica rodando

  Cenário: O Controlador e o programa da Sandbox caem juntos
    Dado que W1 usa uma Sandbox
    E que dois comandos, c50 e c51, rodam nela
    Quando os dois lados caem, e o Controlador parte de novo
    Então c50, mandado interromper, responde que está parado
    E c51, pedido de novo, responde que se perdeu, sem rodar outra vez
    E nada do que os dois começaram ainda roda na Sandbox
    Quando ninguém mais precisa da Sandbox
    Então a conta do Provedor fica vazia, e nada fica rodando
