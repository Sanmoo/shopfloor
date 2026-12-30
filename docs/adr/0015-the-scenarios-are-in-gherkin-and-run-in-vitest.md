# 0015. Os cenários são em Gherkin e rodam no Vitest

## Contexto

Um **cenário** é um teste que conta uma história do começo ao fim: «o time manda parar, Recursos ainda tem uma Sandbox em curso, ela termina, e o Controlador sai». O usuário revisa esses cenários. Escritos em TypeScript, só um programador os entendia: o texto legível estava só na spec.

O **Gherkin** é uma linguagem feita para isso. Cada passo é uma frase comum, num arquivo `.feature`, e um trecho de código o executa. O **Cucumber** é o projeto que criou o Gherkin. Ele tem um programa que roda esses arquivos e publica as peças em separado: o leitor do Gherkin (parser) e o que liga uma frase ao código dela (expressões).

Os outros testes da Factory rodam no Vitest. O programa do Cucumber roda separado dele e traz dois problemas:

- termina com sucesso quando não há cenário nenhum para rodar;
- mede a cobertura à parte. As duas medidas não se somam com exatidão, e a regra dos 100% reprovaria sem nada a corrigir.

## Decisão

Os cenários são escritos em Gherkin, em português. O parser e as expressões são os do Cucumber, e quem roda é o Vitest: cada cenário vira um teste dele, na mesma medida de cobertura dos outros.

Quem junta as duas pontas é uma função nossa, em `shared/scenarios/`. Ela reprova o que passaria sem provar nada, como um arquivo sem cenário ou um «Então» que não confere.

**Toda linha do arquivo é lida, ou reprova.** O Gherkin aceita um texto livre depois de cada título, e o parser põe ali qualquer linha que não entende. Com um erro na palavra-chave, como «Cenário» sem os dois-pontos, o cenário inteiro vira texto e some. Por isso, aqui, um texto livre é um comentário, com `#`.

## Alternativas

Todas foram ensaiadas em 30 de dezembro de 2026.

- **O programa do Cucumber,** pelos dois problemas acima.
- **`quickpickle` e `@lotun/vitest-cucumber`,** bibliotecas que já rodam o Gherkin no Vitest. As duas aprovam um arquivo sem cenário e um cenário sem passo.
- **`@amiceli/vitest-cucumber`,** do mesmo tipo. Tem um parser próprio e não termina num arquivo sem cenário.

## Consequências

- **Umas 150 linhas são nossas,** e um erro nelas aprovaria tudo em silêncio. Por isso têm testes próprios.
- **A introdução de um `.feature` começa com `#` em cada linha,** o que não é o costume do Gherkin.
- **Uma versão nova do parser é um PR próprio.**
