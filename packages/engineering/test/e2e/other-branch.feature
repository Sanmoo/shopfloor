# language: pt
Funcionalidade: Guardar o trabalho de um agente que parou em outra branch

  # O agente recebe uma branch para trabalhar, mas pode parar em outra, com commits nas duas. A Factory
  # guarda as duas pontas. O trabalho continua da branch que ele recebeu, e o resto fica à mão.

  Contexto:
    Dado que um agente trabalha no Trabalho W1, a partir da `main` de `acme/shop`
    E que ele fez os commits `c1` e `c2` na branch que recebeu

  Cenário: Ele parou na `main`, com um commit nela
    Dado que ele foi para a `main`, e fez ali o commit `x1`
    Quando a atividade é interrompida
    Então o trabalho guardado de W1 está em `c2`
    Quando a Sandbox acaba, e a atividade continua em outra
    Então o código está em `c2`, e `x1` está fora da branch, como material avulso
    E o agente lê, em inglês:
      | Your earlier work on this task is back, at commit c2. |
      | There is earlier work outside your branch, in refs/factory/loose/x1. Use it if it helps. |

  Cenário: Ele parou na `main`, sem commitar o que mudou
    Dado que ele foi para a `main`, e alterou `README.md`
    Quando a atividade é interrompida
    Então o trabalho guardado de W1 está em `c2`
    Quando a Sandbox acaba, e a atividade continua em outra
    Então o código está em `c2`, e o que ele mudou está fora da branch, em um commit da Factory
