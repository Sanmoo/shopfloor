# 0001. A Factory é TypeScript no Node, sem compilação, com um SQLite por contexto

## Contexto

Três escolhas de base, feitas juntas: em que linguagem escrever, como rodar o código e onde guardar os dados.

O que mais pesou é que os agentes da Factory rodam no **Pi**, que só existe em Node. Além disso, a Factory é instalada numa máquina do time, por uma pessoa, e tem de ser simples de instalar e de manter. E ela é dividida em contextos, como Recursos, Execução e Condução, que não podem mexer nos dados um do outro.

## Decisão

- **TypeScript no Node,** em tudo o que roda na Instalação.
- **Sem compilação.** O Node roda os arquivos `.ts` direto. O que vai na Release são os mesmos arquivos que os testes rodaram, e uma pilha de erro aponta para a linha certa.
- **Um banco SQLite para cada contexto,** num arquivo que só ele abre.

A única exceção é o programa que verifica e opera a Sandbox, em Go.

## Alternativas

- **Go ou Rust.** O compilador protegeria melhor as fronteiras entre os contextos. Mas o processo de agente continuaria em Node: seriam duas linguagens para manter, e os dados trocados entre elas teriam de ser descritos duas vezes.
- **Postgres.** É mais capaz, mas é um serviço à parte, que o time teria de instalar, atualizar e copiar. Só um processo usa o banco, e o SQLite dá conta.
- **Um banco só para todos os contextos,** como na v1. Permitiria uma transação entre eles, mas também que um dependesse das tabelas do outro.

## Consequências

- O TypeScript não impede, sozinho, que um contexto use o interior de outro. A [ADR 0002](0002-each-context-is-a-package-of-a-monorepo-without-build.md) cuida disso.
- Não há transação entre dois contextos. A [ADR 0005](0005-two-modules-do-not-record-contradictory-decisions-because-they-pass-through-a-queue-in-memory.md) cuida dos casos em que faria falta.
- Só vale a parte do TypeScript que o Node sabe apagar. `enum`, por exemplo, é proibido.
