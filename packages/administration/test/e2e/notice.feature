# language: pt
Funcionalidade: Avisar os módulos de uma mudança

  # Quando a Configuração muda, o Controlador avisa cada módulo, para que ele a leia de novo. O time
  # também pode aplicá-la com o Controlador parado: nesse caso, o aviso sai quando ele parte. Aqui,
  # o módulo que se observa é Execução, que conduz os agentes.

  Cenário: O que a CLI aplicou chega aos módulos quando o Controlador parte
    Dado que o Controlador está parado
    Quando o time aplica uma Configuração
    Então um minuto depois Execução não recebeu nenhum aviso novo
    Quando o Controlador parte
    Então Execução é avisada na hora
    Quando o time aplica uma Configuração diferente
    Então Execução é avisada na hora
    Quando o Controlador é parado
    E o time aplica uma Configuração diferente
    Então um minuto depois Execução não recebeu nenhum aviso novo
