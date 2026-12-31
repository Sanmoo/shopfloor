# language: pt
Funcionalidade: Resolver uma Parada

  # Uma Parada diz por que a atividade não segue e o que o time pode pedir. Pedir não começa nada: tira o
  # que estava no caminho, e a Factory segue de onde parou, sem refazer o que já estava feito.

  Contexto:
    Dado que um agente trabalha na Execução do processo E1

  Cenário: O tempo acabou, e o time dá mais
    Quando o tempo da atividade acaba
    Então E1 para, porque o tempo da atividade acabou
    Quando o time manda prosseguir sem dar mais tempo
    Então ele lê que falta tempo da atividade, e nada muda
    Quando o time dá mais tempo e manda prosseguir
    Então outro agente continua, na mesma Tentativa
    E o resultado dele é aceito

  Cenário: Um defeito da Factory ao julgar o que o agente entregou
    Dado que Engenharia quebra a cada pergunta
    Quando o agente entrega um resultado certo
    Então E1 para, por um defeito da Factory
    E nenhum agente está vivo
    Quando o time manda verificar de novo
    Então E1 para outra vez, com outra Parada
    Quando Engenharia deixa de quebrar, e o Controlador parte de novo
    Então o que o primeiro agente entregou é aceito, sem ninguém pedir

  Cenário: O trabalho em risco, com a Instalação parando
    Dado que Engenharia não alcança a Sandbox
    Quando o agente entrega um resultado certo
    Então E1 para, com o trabalho em risco
    Quando a Instalação começa a parar
    E Engenharia volta a alcançar a Sandbox, e o time manda verificar de novo
    Então o trabalho está a salvo, e nada mais anda
    Quando a Instalação parte de novo
    Então o que o primeiro agente entregou é aceito, sem ninguém pedir

  Cenário: O time aplica uma Definição com outra fila de modelos
    Quando o modelo do agente falha, e não há outro na fila
    Então E1 para, porque nenhum modelo da fila respondeu
    Quando o time aplica uma Definição com outra fila
    Então outro agente começa, com o modelo da fila nova, sem ninguém pedir
