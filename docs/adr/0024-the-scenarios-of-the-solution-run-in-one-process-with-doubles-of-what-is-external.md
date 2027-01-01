# 0024. Os cenários da solução rodam num processo só, com dublês do que é externo

## Contexto

Um **cenário da solução** conta uma história que atravessa a Factory inteira: alguém põe a label num Ticket, um agente implementa, e nasce um PR. O usuário o lê em português e o revisa no PR, e ele roda a cada mudança.

Rodar essa história com uma Sandbox, um modelo e o GitHub de verdade é pago, lento e varia de uma vez para outra.

## Decisão

Os cenários da solução rodam a composição da Release, com os seis módulos de verdade, num processo só. O banco de dados e o `git` são de verdade, em pastas temporárias, e cada Sandbox é uma delas.

Só tem dublê, a imitação feita para o teste, o que é externo: o GitHub, o Provedor das Sandboxes e o processo de agente. O relógio é o do teste.

**Um agente chamado sem roteiro derruba o cenário.** O roteiro é o que o cenário diz que o agente faz.

## Alternativas

- **Rodar a Release como um processo, com programas falsos no `PATH`.** Pede outra família de dublês e espera em relógio de verdade: minutos por cenário.
- **Uma resposta padrão para o agente que o cenário não cita.** Deixaria passar a Factory chamando um agente a mais.

## Consequências

- **Um cenário verde não prova o que o dublê substitui.** Quem prova são os testes de contrato, as amostras gravadas do GitHub e da Lizard, e o aceite da Release.
- **`create`, na montagem, recebe os dublês por um parâmetro.** A Release não passa nenhum.
- **O texto do cenário entra pelo mesmo PR do código.** O ticket não espera uma aprovação à parte.
