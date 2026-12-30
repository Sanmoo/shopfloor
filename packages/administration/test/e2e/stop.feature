# language: pt
Funcionalidade: Parada do Controlador

  # O time manda parar a Factory, e o Controlador só sai quando todo módulo confirma que nada dele
  # ficou em curso. Aqui são dois: Execução, que conduz os agentes, e Recursos, que cuida das
  # Sandboxes.

  Cenário: O Controlador sai quando todos os módulos confirmam a parada
    Dado que o Controlador partiu às 21:00:00, com a revisão 1 aplicada
    E que Recursos tem a Sandbox S3 em curso
    Quando às 22:00:00 o time manda parar
    Então Execução e Recursos são avisados na hora
    E às 22:00:15 a situação da Instalação mostra o Controlador parando, à espera da Sandbox S3, de Recursos
    E o Controlador ainda não saiu
    Quando a Sandbox S3 termina
    Então às 22:00:16 o Controlador sai, por uma parada segura
    E até ali o Controlador perguntou a Recursos a cada 2 segundos
    E nada pode começar até o Controlador partir de novo
    E a situação da Instalação mostra o Controlador parado às 22:00:16, por uma parada segura
    Quando o Controlador parte de novo
    Então o trabalho pode começar
    E nenhuma falha aparece no log

  Cenário: A ordem de parar não espera a nova tentativa de um aviso que falhava
    Dado que Execução falha a cada aviso que recebe
    E que o Controlador partiu às 21:57:00, com a revisão 1 aplicada
    E que o aviso da revisão 1 a Execução falhou nestes horários:
      | 21:57:00 |
      | 21:57:01 |
      | 21:57:11 |
      | 21:58:11 |
      | 21:59:11 |
    Quando às 22:00:00 o time manda parar
    Então às 22:00:00 Execução é avisada, sem esperar a próxima tentativa, que seria às 22:00:11
