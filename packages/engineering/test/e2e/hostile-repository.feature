# language: pt
Funcionalidade: Guardar o trabalho de um repositório hostil

  # O `git` roda programas que o próprio repositório escolhe, e deixa esconder uma alteração. Quem manda no
  # repositório da Sandbox é o agente. Ao guardar o trabalho, a Factory não roda nenhum desses programas,
  # nem na Sandbox nem na Instalação, e guarda também o que foi escondido.

  Cenário: Programas que rodariam sozinhos, e duas alterações escondidas
    Dado que um agente trabalha no Trabalho W1, a partir da `main` de `acme/shop`
    E que ele configurou o `git` da Sandbox para rodar:
      | um hook |
      | um filtro de conteúdo |
      | um driver de merge |
      | um conversor de texto para o diff |
      | um programa de diff |
      | um monitor de arquivos |
    E que cada um deles roda quando o agente usa o `git`
    E que ele alterou `README.md` e mandou o `git` ignorar a alteração
    E que ele criou `notes.txt` e o pôs na lista de exclusão do repositório
    Quando a atividade é interrompida
    Então nenhum daqueles programas rodou
    E o último commit guardado é da Factory, e traz as duas alterações
    Quando a Sandbox acaba, e a atividade continua em outra
    Então nenhum daqueles programas rodou
