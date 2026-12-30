# language: pt
Funcionalidade: Trocar a versão da Definição

  # O time troca a Definição com Trabalhos em curso. A versão que quebraria um deles é recusada, e a
  # que serve passa a valer, sem ninguém parar a Factory. Quem digita os comandos é a pessoa `ops`.
  #
  # A revisão 1 da Configuração já vale. Quem sabe que agentes os Trabalhos ainda usam é Condução, o
  # módulo que os conduz. Aqui, ela é simulada.

  Cenário: Uma versão que tira o agente de um Trabalho não entra, e a seguinte entra
    Dado que o repositório da Definição tem estes commits:
      | commit | conteúdo                                                     |
      | c1     | a Definição de exemplo                                       |
      | c2     | a de c1, com o agente `builder` renomeado para `implementer` |
      | c3     | a de c1, com outro texto na skill `tdd`                      |
    Quando às 10:00:00 o time confere c1
    Então c1 pode ser aplicado, e nenhuma Definição está aplicada ainda
    Quando às 10:00:00 o time aplica c1
    Então c1 é a primeira Definição aplicada
    Quando o Trabalho W1 começa com c1 e usa o agente `builder`
    E às 10:01:00 o time aplica c2
    Então c2 é recusado, porque tira um agente que o Trabalho W1 ainda usa
    Quando às 10:02:00 o time aplica c3
    Então c3 é aplicado no lugar de c1, e só muda `skills/tdd/SKILL.md`
    E a situação da Definição mostra c3, aplicado às 10:02:00 por ops, com a cópia íntegra
    E mostra que a última leitura da fonte foi a de c3, às 10:02:00, sem problema
    E o histórico mostra as duas aplicações, sem a recusa:
      | número | versão | anterior | revisão da Configuração | quem | quando   |
      | 2      | c3     | c1       | 1                       | ops  | 10:02:00 |
      | 1      | c1     | nenhuma  | 1                       | ops  | 10:00:00 |
