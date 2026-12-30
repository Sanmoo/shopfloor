# language: pt
Funcionalidade: Queda ao aplicar uma Definição

  # A Factory pode cair a qualquer momento, como numa falta de luz. Aqui, ela cai enquanto guarda uma
  # versão nova da Definição. Quando o Controlador parte de novo, ele apaga o que ficou pela metade, e
  # a versão que estava aplicada continua valendo.

  Cenário: O que a queda deixou pela metade é apagado, e o time repete o comando
    Dado que o commit c1 da Definição está aplicado
    Quando o time aplica c2, que só muda um prompt, e a Factory cai antes de terminar de guardá-lo
    E a queda deixa no disco uma cópia incompleta do repositório
    Então no disco há um arquivo a mais que os de c1
    Quando o Controlador parte de novo
    Então no disco só há os arquivos de c1
    E a Definição aplicada é a de c1
    Quando o time repete o mesmo comando
    Então c2 é aplicado no lugar de c1
