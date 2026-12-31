# language: pt
Funcionalidade: Guardar o trabalho e devolver a Vaga

  # Quem não vai andar agora não segura uma Sandbox nem uma Vaga. Antes de soltá-las, a Factory pede a
  # Engenharia que guarde o que o agente fez. Sem a certeza de que está guardado, a Sandbox fica, e só o
  # time pode abrir mão do trabalho. Quando a Sandbox volta a responder, a Factory tenta guardar de novo sozinha,
  # uma vez só. Se não consegue, espera o time.

  Contexto:
    Dado que um agente mudou o código na Execução do processo E1, sem fazer um commit

  Cenário: O time interrompe, e retoma depois
    Quando o time interrompe E1
    Então o trabalho do agente está guardado, e E1 devolve a Vaga
    Quando o time retoma E1
    Então outro agente continua noutra Sandbox, na mesma Tentativa, com o código de onde o primeiro parou

  Cenário: O time retoma enquanto a Engenharia ainda guarda o trabalho
    Dado que a Engenharia demora a guardar
    Quando o time interrompe E1
    E a Engenharia começa a guardar
    E o time retoma E1
    Então nenhum agente volta àquela Sandbox
    Quando a Engenharia termina
    Então outro agente continua noutra Sandbox, na mesma Tentativa, com o código de onde o primeiro parou

  Cenário: O trabalho não pôde ser guardado
    Dado que a Engenharia não alcança a Sandbox
    Quando o time interrompe E1
    Então E1 para, com o trabalho em risco, e segura a Sandbox e a Vaga
    Quando a Engenharia volta a alcançar a Sandbox, e o time manda verificar de novo
    Então o trabalho do agente está guardado, e E1 devolve a Vaga

  Cenário: A Sandbox volta a responder antes de o time chegar
    Dado que a Engenharia não alcança a Sandbox
    Quando o time interrompe E1
    Então E1 para, com o trabalho em risco, e segura a Sandbox e a Vaga
    Quando a Sandbox volta a responder, e ninguém manda nada
    Então o trabalho do agente está guardado, e E1 devolve a Vaga

  Cenário: A Engenharia quebra ao guardar o trabalho
    Dado que a Engenharia quebra ao guardar
    Quando o time interrompe E1
    Então E1 para, com o defeito da Factory, e segura a Sandbox e a Vaga
    Quando a Engenharia volta a funcionar, e o time manda verificar de novo
    Então o trabalho do agente está guardado, e E1 devolve a Vaga

  Cenário: O time abre mão do trabalho, com a Instalação parando
    Dado que a Engenharia não alcança a Sandbox
    Quando a Instalação começa a parar
    Então E1 para, com o trabalho em risco, e segura a Sandbox e a Vaga
    Quando o time abre mão do trabalho, e manda continuar do último ponto seguro
    Então E1 devolve a Vaga, sem ninguém tentar guardar outra vez
