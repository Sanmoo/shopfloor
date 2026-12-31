# language: pt
Funcionalidade: Terminar e avisar

  # Quem pediu uma Execução do processo só sabe dela o que ouve: que parou, que precisa de uma Vaga, que a
  # devolveu e que terminou. Nenhum aviso se perde, nem se repete como se fosse outro. E nada termina com
  # trabalho que ninguém guardou sem dizer isso.

  Cenário: Do início ao fim
    Dado que o resultado de um agente foi aceito na Execução do processo E1
    Quando a Engenharia abre o PR
    Então Condução ouve que a Vaga voltou e, depois, que E1 concluiu
    E Condução e Engenharia ouvem o fim uma vez só, com os alertas do agente e com o que E1 gastou
    E dos agentes de E1 sobra só a Sessão
    E a mesma Unidade começa outra Execução do processo

  Cenário: O fim é pedido com o trabalho em risco
    Dado que um agente mudou o código em E1, sem fazer um commit
    E que a Engenharia não alcança a Sandbox
    Quando Condução encerra E1
    Então Condução e Engenharia ouvem que E1 encerrou, e que a Vaga fica com o trabalho que ninguém guardou
    E ninguém ouve que a Vaga voltou

  Cenário: A causa de uma Parada já aberta muda
    Dado que um agente entregou, na última Tentativa de E1
    E que a Engenharia não alcança a Sandbox
    Então Condução ouve que E1 parou, com o trabalho em risco
    Quando a Sandbox some
    Então Condução ouve a mesma Parada, agora com as Tentativas esgotadas
    Quando o time dá mais uma Tentativa
    Então Condução ouve que essa Parada acabou, e outro agente começa
