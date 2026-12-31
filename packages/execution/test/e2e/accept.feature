# language: pt
Funcionalidade: Aceitar o que o agente entregou

  # Engenharia confere o que o agente deixou na Sandbox. O que está errado volta, com tudo o que há a
  # corrigir. Um resultado só é aceito com o agente comprovadamente parado: vivo, ele ainda poderia
  # mudar o que acabou de ser conferido.

  Contexto:
    Dado que um agente trabalha na Execução do processo E1

  Cenário: O resultado é aceito, e o passo seguinte fica devido
    Quando ele entrega um resultado certo, com o código num commit
    Então o resultado é aceito, com a versão do código
    E nenhum agente está vivo
    E falta publicar

  Cenário: Nada mudou, e o processo chega ao fim
    Quando ele entrega um resultado certo, sem mudar o código
    Então E1 chega ao fim que pede a intervenção do time, com o motivo que o agente deu

  Cenário: O que está errado volta ao mesmo agente
    Quando ele entrega um resultado certo, com um arquivo fora do commit
    Então ele lê que o arquivo ficou de fora
    Quando ele entrega um resultado certo, com o código num commit
    Então o resultado é aceito, com a versão do código
    E só um agente trabalhou

  Cenário: O código que não se pode aceitar
    Quando ele entrega um resultado certo, com um histórico que não é o do código recebido
    Então E1 abre uma Parada, com o motivo de Engenharia
    E ninguém volta àquela Sandbox

  Cenário: O Controlador cai enquanto Engenharia confere
    Dado que Engenharia demora a responder
    Quando ele entrega um resultado certo, com o código num commit
    E o Controlador cai e parte de novo
    Então o resultado é aceito, com a versão do código
    E só um agente trabalhou

  Cenário: O time interrompe enquanto Engenharia confere
    Dado que Engenharia demora a responder
    Quando ele entrega um resultado certo, com o código num commit
    E o time interrompe E1
    E Engenharia responde
    Então nenhum resultado é aceito
    Quando o time retoma E1
    Então o resultado é aceito, com a versão do código
    E só um agente trabalhou
