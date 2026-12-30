# 0016. Os commits do Builder vêm para a Instalação e são conferidos ali

## Contexto

O **Builder** é o agente que escreve o código de um Trabalho. Ele trabalha numa **Sandbox**, uma máquina isolada que pode sumir a qualquer momento, e não tem credencial do GitHub. Tudo ali é dele, também o `git`.

A Factory precisa de duas coisas: que os commits sobrevivam à Sandbox, e saber se a entrega está mesmo pronta. Perguntar ao `git` da Sandbox não basta. Um exemplo:

1. O Builder altera `config.ts` e roda `git update-index --assume-unchanged config.ts`, que manda o `git` ignorar as alterações naquele arquivo.
2. Ele entrega o trabalho sem commitar `config.ts`.
3. O `git status` da Sandbox responde que está tudo commitado. Uma conferência feita ali acreditaria nele.

## Decisão

A **Instalação**, que é a pasta da Factory na máquina do time, mantém um repositório Git para cada repositório do GitHub em que a Factory trabalha. Ele não tem pasta de trabalho: só guarda commits.

Cada commit do Builder é trazido para lá e ganha uma referência própria, com o nome do Trabalho e do commit. Só depois disso o banco o dá por salvo. É a referência que impede o `git` de apagá-lo numa limpeza.

Todo julgamento sobre os commits lê desse repositório, e só dele sai o que vai para o GitHub.

## Alternativas

- **Enviar ao GitHub de dentro da Sandbox,** como na v1. Exige uma credencial nela, e nada seria salvo enquanto o GitHub estivesse fora do ar.
- **Guardar um arquivo por versão,** com os commits dela (_bundle_, um formato do próprio Git). Cada comparação obrigaria a remontar um repositório.
- **Conferir na Sandbox.** Confia num ambiente que o agente controla, como no exemplo.

## Consequências

- **A Instalação ocupa o espaço do histórico inteiro de cada repositório.**
- **Cada Sandbox nova recebe esse histórico,** e a primeira demora num repositório grande.
- **Um commit com uma credencial fica guardado na Instalação.** Quem o recusa no envio é a push protection do GitHub, a proteção que procura credenciais no que chega.
- **Se o repositório da Instalação se perde, o que não foi publicado só volta de uma cópia de segurança.**
