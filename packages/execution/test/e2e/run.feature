# language: pt
Funcionalidade: Acompanhar uma Execução do processo

  # O time acompanha o trabalho de um agente sem o interromper: em que passo ele está, o que já gastou e por
  # que não segue. O que se lê no meio do caminho e o que fica depois do fim contam a mesma história. Aqui o
  # agente é um processo de verdade, isolado nesta máquina. Só o modelo é de mentira.

  Cenário: Do início ao fim
    Dado que um agente trabalha na Execução do processo E1, com um comando rodando na Sandbox
    Então o time vê a atividade em curso, com o comando e o que ela gastou até ali
    Quando o comando termina, e o agente entrega um resultado fora do formato
    Então o mesmo agente ouve o que está errado, e entrega de novo
    E o time vê o resultado aceito, e o PR sendo publicado
    Quando a Engenharia abre o PR
    Então Condução e Engenharia ouvem que E1 concluiu
    E o histórico mostra uma Tentativa só, com as duas Vezes do agente e o resultado como ele o escreveu
    E em disco sobra só a Sessão dele, que o time consegue copiar

  Cenário: O processo do agente quebra
    Dado que o agente de E1 escreve um texto na saída de erro, e o processo dele termina
    Então E1 para, porque o agente parou sem entregar o resultado
    E o texto que ele escreveu está no log do Controlador, e em nada do que o time lê
