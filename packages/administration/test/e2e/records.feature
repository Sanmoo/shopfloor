# language: pt
Funcionalidade: Encerrar os registros

  # Antes de trocar de Release, o time encerra os registros da Factory. Se desiste da troca, ele os
  # reabre.

  Cenário: Os registros encerram quando nenhum módulo tem algo pendente, e reabrem
    Dado que o Controlador está parado
    E que nenhum módulo tem algo pendente
    Quando às 18:00:00 o time encerra os registros
    Então os registros estão encerrados desde as 18:00:00
    Quando o time reabre os registros
    Então os registros estão abertos
