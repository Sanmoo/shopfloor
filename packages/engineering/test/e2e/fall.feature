# language: pt
Funcionalidade: Partir depois de uma queda

  # A Instalação guarda um repositório Git para cada repositório do GitHub em que trabalha. Ali
  # ficam os commits de cada Trabalho, que podem não existir em nenhum outro lugar. Uma queda no
  # meio de um comando do `git` deixa sobras. Ao partir de novo, o Controlador limpa as sobras e
  # não perde um commit.

  Cenário: A queda chega com o `git` no meio do trabalho
    Dado que o Trabalho W1 guarda o commit `a1`, a ponta da `main` de `acme/shop`
    E que o agente de W1 entregou o commit `c3`, e a queda chegou entre guardá-lo e registrar a conferência
    E que a queda deixou um `git` rodando no repositório guardado
    E que ela deixou ali travas, objetos pela metade e uma referência provisória
    E que ela deixou uma cópia pela metade entre os arquivos em trânsito
    E que o time tem um `gitk` aberto no repositório guardado
    E que um `git` do time roda em outra pasta, com uma trava
    Quando o Controlador parte de novo
    Então o `git` que sobrou terminou
    E o repositório guardado não tem trava, objeto pela metade nem referência provisória
    E não há arquivo em trânsito
    E o `gitk` e o `git` do time continuam rodando, e a trava dele continua lá
    E W1 guarda, inteiros, os commits:
      | a1 |
      | c3 |
    E W1 ainda não tem versão
    Quando a Factory confere de novo a entrega
    Então `c3` é a versão vigente de W1
    Quando a `main` avança para `a2`, e o Trabalho W2 começa dela
    Então W2 guarda, inteiros, os commits:
      | a2 |
    E W1 guarda, inteiros, os commits:
      | a1 |
      | c3 |
