# 0006. Só `shared/` fala com o GitHub e o Jira

## Contexto

Três módulos precisam do GitHub: Definição busca o repositório em que o time diz como a Factory trabalha, Engenharia cuida das branches e dos PRs, e Condução lê e comenta os Tickets. Os três entram com a mesma credencial, a de um GitHub App.

O provedor conta os limites de uso por credencial, e não por módulo. Um exemplo: Engenharia faz requisições demais, e o GitHub responde que nada deve chegar nos próximos dez minutos. Se cada módulo tivesse o próprio cliente, Condução não saberia disso e continuaria a pedir, com a mesma credencial, durante a espera.

## Decisão

Um mecanismo comum, em `shared/github/`, é o único lugar que envia requisições ao GitHub. Ele guarda o token e respeita, por todos os módulos, a **janela de limite**, que é o intervalo em que nada pode sair, e o teto de quatro requisições ao mesmo tempo. O módulo diz o que enviar e decide o que a resposta significa. O Jira, quando entrar, segue a mesma regra.

Esses três módulos não têm rede, nem Execução, e o linter recusa que a usem. Os três só recebem o token no ambiente de cada comando `git`.

O token é um só, reaproveitado até perto de vencer. Na v1, cada escrita pedia o próprio token. Isso deixou de ser necessário porque o token não sai mais da máquina que guarda a chave do App.

## Alternativas

- **Um cliente em cada módulo.** Um não saberia da janela de limite do outro, como no exemplo.
- **Um contexto próprio para o GitHub.** Juntaria num lugar só regras que são de Ticket, de PR e de Definição, e que pertencem a módulos diferentes.

## Consequências

- **Uma mudança no mecanismo roda os testes de todos os módulos.**
- **Um defeito poderia escrever em outro repositório do time,** porque o token alcança todos em que o App está instalado. Quem impede é a conferência do repositório que o módulo faz antes de cada escrita.
- **A Factory atende uma conta do GitHub por Instalação.** Com o App instalado em duas, ela não escolhe: para e pede que o time remova uma.
