# language: pt
Funcionalidade: O que a Factory não resolveu sozinha

  # A Factory mostra ao time o que ela não consegue resolver, desde quando, e o que fazer. O problema
  # some quando se resolve, sem ninguém o marcar como resolvido.

  Cenário: Sem crédito por uma tarde inteira
    Dado que o Provedor main está sem crédito
    Quando às 10:00:00 o Trabalho W1 pede uma Sandbox
    Então a Factory mostra um problema só, desde as 10:00:00:
      | O que houve | O Provedor main recusa criar Sandboxes, por cota, crédito ou armazenamento.                     |
      | O que fazer | Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha. |
    Quando se passam 6 horas
    Então a Factory mostra um problema só, desde as 10:00:00:
      | O que houve | O Provedor main recusa criar Sandboxes, por cota, crédito ou armazenamento.                     |
      | O que fazer | Veja o plano, o crédito e o armazenamento no painel da Lizard. A Factory tenta de novo sozinha. |
    E W1 ainda espera, com a Vaga
    Quando o time paga
    Então em até 60 segundos a Sandbox de W1 nasce
    E a Factory não mostra problema nenhum

  Cenário: O arquivo da chave some, e a Sandbox não pode ser encerrada
    Dado que W1 usa a Sandbox S1
    E que o arquivo da chave do Provedor main sumiu
    Quando às 16:00:00 ninguém mais precisa da Sandbox
    Então até às 16:09:59 a Factory não mostra problema nenhum
    Mas às 16:10:00 ela pede ajuda com a chave, e não com a Sandbox, desde as 16:00:00:
      | O que houve | O arquivo da chave do Provedor main falta ou não é privado.          |
      | O que fazer | Corrija o arquivo em `credentials/`. A Factory tenta de novo sozinha. |
    Quando às 16:20:00 o time corrige o arquivo
    Então em até 60 segundos a Factory manda encerrar a Sandbox
    E 10 segundos depois a Sandbox de W1 está encerrada
    E a Factory não mostra problema nenhum

  Cenário: O Provedor recusa três vezes, e o time encerra a Sandbox no painel
    Dado que W1 usa a Sandbox S1
    E que o Provedor main se nega a encerrar Sandboxes
    Quando às 22:00:00 ninguém mais precisa da Sandbox
    Então às 22:50:00 a Factory mostra um problema só, desde as 22:00:00:
      | O que houve | Uma Sandbox que ninguém mais usa pode continuar ligada, com custo, e segura a Vaga.                                               |
      | O que fazer | No painel da Lizard, na conta do Provedor main, encerre a Sandbox com `S1` na etiqueta `resource`. Depois, peça nova verificação. |
    Quando o time encerra a Sandbox no painel
    Então a Factory ainda mostra o mesmo problema, até ler o Provedor de novo
    Quando o time pede nova verificação
    Então a Sandbox de W1 está encerrada
    E a Factory não mostra problema nenhum
    E ela só pediu ao Provedor que a encerrasse nestes horários:
      | 22:00:00 |
      | 22:05:00 |
      | 22:40:00 |
