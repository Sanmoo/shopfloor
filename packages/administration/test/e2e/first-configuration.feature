# language: pt
Funcionalidade: Primeira Configuração

  # Numa Instalação nova, o time preenche o `config.yaml` que a Factory criou e o aplica. O que
  # ele escreve errado é recusado, e um segredo colado no lugar errado não fica guardado em lugar
  # nenhum.

  Cenário: Da Instalação recém-criada à revisão 1
    Dada uma Instalação preparada, com o `config.yaml` ainda por preencher
    Quando o time aplica a Configuração
    Então ela é recusada, porque faltam 6 campos
    Quando o time cola a chave do GitHub App em `githubApp.privateKey`, no lugar do nome do arquivo
    E o time aplica a Configuração
    Então ela é recusada, porque o valor de `githubApp.privateKey` não serve
    E a chave não aparece na resposta, na consulta da Configuração, no log nem nos registros da Factory
    Quando o time preenche o `config.yaml` com valores que servem
    E o time aplica a Configuração
    Então a revisão 1 passa a valer
    E o `config.yaml` continua como o time o escreveu
    E os módulos leem o que o time preencheu:
      | repositório da Definição       | acme/factory-definition    |
      | branch da Definição            | main                       |
      | modo de aplicação da Definição | explicit                   |
      | Provedor de Sandbox            | main                       |
      | arquivo da chave do Provedor   | lizard-key                 |
      | número do GitHub App           | 123456                     |
      | arquivo da chave do GitHub App | credentials/github-app.pem |
      | referências reservadas         | github-app.pem, lizard-key |
    E leem o padrão no que o time não preencheu:
      | região do Provedor                     | us-east-1 |
      | tamanho das Sandboxes                  | small     |
      | segundos entre as leituras do GitHub   | 60        |
      | novas tentativas quando o modelo falha | 5         |
      | subagentes ao mesmo tempo              | 4         |
      | fuso horário                           | UTC       |
