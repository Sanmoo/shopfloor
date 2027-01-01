# language: pt
Funcionalidade: A parada espera as Sandboxes

  # O time manda parar a Factory. Ela só se dá por parada quando nada dela pode mais agir: nenhuma
  # Sandbox rodando no Provedor, nem um agente com acesso a uma credencial. Não há prazo que a faça
  # desistir da prova.
  #
  # Aqui, só Recursos é de verdade. Os outros módulos e a conta do Provedor são simulados.

  Cenário: A parada espera o agente terminar e a Sandbox parar
    Dado que W1 usa uma Sandbox, e um agente dele tem acesso a uma credencial
    Quando às 10:05:00 o time manda parar
    Então a parada espera por:
      | a Sandbox de W1       | Execução ainda a usa          |
      | a Sandbox de W1       | o progresso não está guardado |
      | o acesso à credencial | o agente ainda pode usá-la    |
    Quando o agente termina, e Execução deixa a Sandbox
    Então a parada espera por:
      | a Sandbox de W1 | o progresso não está guardado |
    Quando às 10:06:00 Engenharia acaba de guardar o progresso
    Então a parada espera por:
      | a Sandbox de W1 | falta a prova de que ela parou |
    E às 10:06:10, com a prova de que a máquina parou, a parada é confirmada
    E nenhuma máquina roda na conta do Provedor

  Cenário: A parada chega com uma Imagem em construção
    Dado que a Imagem de W1 está sendo construída
    Quando às 10:05:00 o time manda parar
    Então a parada espera por:
      | a Sandbox que constrói a Imagem | a construção ainda roda nela |
    E em até 60 segundos a construção é largada, e a parada é confirmada
    E nenhuma máquina roda na conta do Provedor
    Quando o Controlador parte de novo, e W1 pede a Imagem outra vez
    Então a construção recomeça, e o `Dockerfile` não leva a culpa

  Cenário: Ninguém sabe se a Sandbox nasceu
    Dado que W1 pediu uma Sandbox, o Provedor saiu do ar, e a resposta dele se perdeu
    Quando às 10:05:00 o time manda parar
    Então às 11:59:59 a parada ainda espera por:
      | a Sandbox de W1 | ninguém sabe se ela foi criada |
    Quando o Provedor volta
    Então em até 60 minutos a Factory acha a Sandbox, a encerra, e a parada é confirmada
    E nenhuma máquina roda na conta do Provedor

  Cenário: O Provedor fica fora durante a parada, e o time não espera a próxima consulta
    Dado que W1 usa uma Sandbox, e um agente dele tem acesso a uma credencial
    Quando às 10:05:00 o time manda parar
    E o agente termina, e Execução deixa a Sandbox
    E às 10:06:00 Engenharia acaba de guardar o progresso
    E o Provedor sai do ar
    Então às 10:09:00 a parada ainda espera por:
      | a Sandbox de W1 | falta a prova de que ela parou |
    Quando o Provedor volta
    E o time roda a linha que a parada mostra
    Então a parada é confirmada
    E nenhuma máquina roda na conta do Provedor
