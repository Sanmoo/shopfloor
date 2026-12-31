# 0020. A Declaração de ambiente sai do commit em que o código começa

## Contexto

Os agentes da Factory trabalham numa **Sandbox**, uma máquina isolada. Cada repositório em que a Factory trabalha descreve essa máquina em alguns arquivos, com um `Dockerfile`: é a **Declaração de ambiente**. Ela fica na pasta `.factory/` do próprio repositório ou, se o time prefere, numa pasta da Definição, o repositório em que ele diz como a Factory trabalha.

Um **Trabalho**, que é o que a Factory faz por um Ticket, pode esperar dias na fila. Um exemplo:

1. Na segunda, o Ticket é admitido.
2. Na quarta, a `main` ganha um `Dockerfile` com uma versão nova do Node, e um código que depende dela.
3. Na quinta, o Trabalho começa, com o código de quinta.

Se a Declaração fosse a de segunda, os testes falhariam sem que ninguém tivesse errado.

## Decisão

A Declaração e o código saem do mesmo commit: a **partida**. É a ponta da branch de destino no momento em que a Factory lê a Declaração da primeira Sandbox do Trabalho. Se a branch anda enquanto o ambiente é construído, o código continua a sair do commit lido. Depois disso, a partida não muda mais, e vale para todas as Sandboxes dele.

A Factory nunca lê a Declaração da branch em que o Builder, o agente que escreve o código, trabalha. O que o agente escreve não decide o ambiente dele.

Quando a Declaração fica na Definição, ela sai da versão que o Trabalho usa desde o começo. A partida é fixada do mesmo jeito.

## Alternativas

- **Fixar a Declaração quando o Ticket é admitido,** como a v1 já fez. Cria o descompasso do exemplo.
- **Ler sempre a ponta atual da branch de destino.** Daria um ambiente novo a um código antigo. E duas Sandboxes do mesmo Trabalho poderiam ser diferentes sem que o código mudasse.

## Consequências

- **Quem corrige a Declaração no repositório não socorre os Trabalhos que já começaram.** É preciso cancelar e começar de novo.
- **Se o GitHub não responde, o Trabalho espera para começar.**
- **Uma mudança do ambiente feita pelo Builder só vale depois de integrada.**
