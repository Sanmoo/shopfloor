# language: pt
Funcionalidade: Credencial colada na Definição

  # Um perfil de modelo diz o nome da credencial que usa, e nunca o valor dela. Se alguém cola o valor
  # no lugar do nome, a Factory recusa a versão e não repete nem guarda o que foi colado.

  Cenário: Um token no lugar do nome da credencial é recusado e não aparece em lugar nenhum
    Dado que alguém colou um token no lugar do nome da credencial de um perfil e fez o commit c1
    Quando o time confere c1
    Então ele é recusado, porque o valor da linha 3 de `factory.yaml` não serve
    Quando o time aplica c1
    Então ele é recusado, porque o valor da linha 3 de `factory.yaml` não serve
    E a recusa fica nos registros da Factory, sem nenhum arquivo de c1
    E o token não aparece em nenhuma das duas respostas, nem no log, nem nos registros
