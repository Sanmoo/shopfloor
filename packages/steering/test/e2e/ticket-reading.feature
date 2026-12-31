# language: pt
Funcionalidade: O agente lê o Ticket e outros itens da fonte

  # O agente não tem acesso ao GitHub. Ele pede à Factory, que só lê o que é do repositório do
  # Ticket. A primeira leitura de um item vale para o Trabalho inteiro: quem o implementa e quem o
  # revisa leem o mesmo texto.

  Contexto:
    Dado que o Trabalho do Ticket `#41`, de `acme/a`, está em andamento

  Cenário: A leitura continua a mesma depois de uma edição e de uma queda
    Dado que `#12` tem 250 comentários do time e um de uma pessoa de fora
    E que o agente leu `#12` inteiro, sem o comentário da pessoa de fora
    Quando alguém troca o texto de `#12`
    E a Factory cai, e deixa um arquivo que ninguém cita
    E o Controlador parte de novo
    Então o agente lê em `#12` o mesmo de antes, e o GitHub não recebe outra pergunta
    E só restam o arquivo do Pedido e o da leitura

  Cenário: O registro das leituras não pode ser lido
    Dado que o agente leu `#12`
    E que a Factory deixou um arquivo que ninguém cita
    Quando o registro das leituras se estraga
    E o Controlador parte de novo
    Então nenhum arquivo foi apagado
    E o agente ouve que `#12` não pôde ser lido, e continua a ler `#41`
    Quando o registro das leituras volta a ser o que era
    E o Controlador parte de novo
    Então o agente lê em `#12` o mesmo de antes, e o GitHub não recebe outra pergunta

  Cenário: O que não é da fonte, ou não é uma issue, não chega ao agente
    Dado que `#13` foi transferido para outro repositório
    E que `#14` foi apagado
    E que `#57` é um pull request
    E que `acme/b` é outro repositório da mesma conta, com o próprio `#12`
    Então o agente pede cada um destes, e ouve:
      | #13                                  | outside-source: only items of acme/a can be read.                        |
      | #14                                  | not-found: #14 does not exist, or the factory cannot see it.             |
      | #99                                  | not-found: #99 does not exist, or the factory cannot see it.             |
      | #57                                  | not-an-issue: #57 is a pull request.                                     |
      | acme/b#12                            | outside-source: only items of acme/a can be read.                        |
      | https://github.com/acme/b/issues/12  | outside-source: only items of acme/a can be read.                        |
      | o botão                              | invalid-reference: use #12, owner/name#12 or the URL of the item.        |

  Cenário: A Instalação para no meio de uma leitura
    Dado que o GitHub demora a responder
    Quando o agente pede `#12`, e a Instalação para
    Então o agente ouve na hora que a leitura não foi possível
