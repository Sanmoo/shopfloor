# language: pt
Funcionalidade: Contar

  # Um texto livre é um comentário.

  Contexto:
    Dado que a conta começa em 2

  Cenário: Certo
    Quando às 10:00:00 alguém soma estes números:
      | 3 |
      | 4 |
    Então o total é 9
    E o `total` de Ana mudou às 10:00:00

  Esquema do Cenário: Somar <parcela>
    Quando às 10:00:00 alguém soma estes números:
      | <parcela> |
    Então o total é <total>

    Exemplos:
      | parcela | total |
      | 1       | 3     |
      | 5       | 8     |

  Regra: Quem confere

    Cenário: Não confere nada
      Então o total é 2
      E alguém olha a conta

    Cenário: É interrompido
      Quando alguém interrompe a conta
      Então o total é 2

    Cenário: Erra sem parar
      Então o total é 3, e a conta segue
      E o total é 2
