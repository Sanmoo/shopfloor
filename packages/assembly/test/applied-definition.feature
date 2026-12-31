# language: pt
Funcionalidade: Da Configuração à Definição aplicada

  # Numa Factory recém-instalada, o time aplica a Configuração, que diz em que repositório está a
  # Definição. Depois, confere e aplica a Definição. As linhas são as mesmas com o Controlador parado
  # ou rodando.
  #
  # Nas linhas e nas respostas, `c1` está no lugar dos 40 dígitos do commit, e `repositório`, no do
  # caminho do repositório da Definição. Os comandos que aplicam também escrevem, à parte, uma
  # «Identidade do comando», que muda a cada vez e não aparece aqui.

  Cenário: Com o Controlador parado, da primeira Configuração à Definição aplicada
    Dado que o `config.yaml` aponta para o repositório da Definição, que tem o commit c1
    Quando o time digita `factory config apply`
    Então a resposta traz:
      | Aplicado. A Configuração vigente é a revisão 1. |
    Quando o time digita `factory definition check`
    Então a resposta é:
      | O commit c1 pode ser aplicado.               |
      | É a primeira Definição desta Instalação.     |
      | Para aplicar: `factory definition apply c1`. |
    Quando o time digita `factory definition apply c1`
    Então a resposta é:
      | Aplicada a Definição repositório@c1. Antes: nenhuma. |
      | É a primeira Definição desta Instalação.             |
    Quando o time digita `factory definition`
    Então a resposta traz:
      | O Controlador está parado. Isto é o que estava gravado. |
      | Versão repositório@c1                                   |
    Quando o time digita `factory definition --history --limit 1`
    Então o histórico mostra c1, aplicado por quem digitou a linha

  Cenário: Com o Controlador rodando, e o que parte depois dele tem a mesma Definição
    Dado que o `config.yaml` aponta para o repositório da Definição, que tem o commit c1
    E que o Controlador partiu
    Quando o time digita `factory config apply`
    Então a resposta traz:
      | Aplicado. A Configuração vigente é a revisão 1. |
    Quando o time digita `factory definition check`
    Então a resposta é:
      | O commit c1 pode ser aplicado.               |
      | É a primeira Definição desta Instalação.     |
      | Para aplicar: `factory definition apply c1`. |
    Quando o time digita `factory definition apply c1`
    Então a resposta é:
      | Aplicada a Definição repositório@c1. Antes: nenhuma. |
      | É a primeira Definição desta Instalação.             |
    Quando o time digita `factory definition --history`
    Então o histórico mostra c1, aplicado por quem digitou a linha
    Quando o time digita `factory definition`
    Então a resposta traz:
      | Versão repositório@c1 |
    Quando o Controlador é parado
    Então ele sai por uma parada segura
    Quando outro Controlador parte
    E o time digita `factory definition`
    Então a resposta é igual à que o primeiro Controlador deu

  Cenário: A Configuração não toma uma credencial da Definição aplicada
    # Nenhum agente recebe uma credencial que a própria Factory usa.
    Dado que o `config.yaml` aponta para o repositório da Definição, que tem o commit c1
    E que a Configuração e a Definição, que cita a credencial `claude-login`, estão aplicadas
    Quando o time troca a chave do Provedor de Sandbox, no `config.yaml`, de `lizard-key` para `claude-login`
    E o time digita `factory config check`
    Então a Configuração é recusada, e a resposta traz:
      | O `config.yaml` não pode ser aplicado. Nada mudou. |
      | A Definição `repositório@c1` cita `claude-login`, que passaria a ser da própria Factory. |

  Cenário: Uma Definição que manda dados para onde o alvo não permite não serve
    Dado que o `config.yaml` aponta para o repositório da Definição, em que o alvo só permite mandar dados para `openai-codex`
    Quando o time digita `factory config apply`
    E o time digita `factory definition check`
    Então a Definição é recusada, e a resposta traz:
      | O agente `builder` usa `claude-bridge`, que o alvo `shop` não permite. |

  Cenário: Uma Definição que pede um modelo que não existe não serve
    Dado que o `config.yaml` aponta para o repositório da Definição, em que um perfil pede o modelo `claude-sonet`
    Quando o time digita `factory config apply`
    E o time digita `factory definition check`
    Então a Definição é recusada, e a resposta traz:
      | Esta Release não conhece o modelo `claude-sonet` no provider `claude-bridge`. |
