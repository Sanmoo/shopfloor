# language: pt
Funcionalidade: Pôr um agente para trabalhar

  # Um agente só começa com o ambiente pronto e tudo conferido de novo. Quem toma o lugar dele, depois de
  # uma interrupção ou de uma queda, continua a conversa que ele deixou, se ela está inteira.

  Contexto:
    Dado que um agente trabalha na Execução do processo E1

  Cenário: O agente encontra o que precisa
    Então ele vê a cópia do código e as skills dele

  Cenário: O agente entrega
    Quando ele entrega o resultado
    Então a entrega fica guardada, e ele espera vivo

  Esquema do Cenário: Uma ordem vale na resposta, antes de a Factory fazer mais alguma coisa: <ordem>
    Dado que o laço da Factory está parado
    Quando <ordem>
    Então o agente para na mesma hora

    Exemplos:
      | ordem                                |
      | o time interrompe E1                 |
      | a Instalação começa a parar          |
      | Recursos avisa que a Sandbox sumiu   |

  Cenário: Falta a credencial de um servidor que o agente usa
    Quando o time interrompe E1
    E a credencial do servidor "logs" some
    E o time retoma E1
    Então nenhum outro agente começa
    E a Execução do processo E1 para, e diz que a credencial do servidor "logs" não está configurada

  Cenário: O Controlador cai, e a conversa continua
    Quando o Controlador cai e parte de novo
    Então outro agente continua a conversa de onde ela parou
    E só um agente está vivo

  Esquema do Cenário: A conversa guardada <estado>
    Quando o time interrompe E1
    E a conversa guardada <estado>
    E o time retoma E1
    Então outro agente começa de novo, avisado de que ela <motivo>

    Exemplos:
      | estado       | motivo              |
      | some         | não foi encontrada  |
      | é alterada   | foi alterada        |
