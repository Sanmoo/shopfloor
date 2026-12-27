# 0004. O banco de cada módulo é a lista do que está pendente

## Contexto

Muito do que a Factory faz não termina na hora. Ao decidir que um Ticket precisa de uma resposta do time, Condução grava a decisão no próprio banco e depois publica um Aviso no GitHub. Entre uma coisa e outra, o Controlador pode cair, a rede pode falhar ou o código pode ter um defeito. Sem cuidado, o Aviso nunca sai, e ninguém percebe.

O mesmo acontece entre módulos: quando uma Execução do processo termina, Execução precisa contar a Condução, e a conversa pode ser interrompida no meio.

A solução mais comum é uma fila: quem decide põe uma tarefa nela, e outro processo a executa.

## Decisão

Não há fila. O que falta fazer é deduzido do que o módulo já tem gravado. Se o banco de Condução diz que o Aviso `a1` foi decidido e não diz que foi publicado, então publicá-lo está pendente.

Cada módulo sabe responder à pergunta «o que está pendente agora?». Um laço comum, em `shared/work-loop/`, faz essa pergunta de tempos em tempos, executa o que vier e repete o que falhar, em intervalos cada vez maiores. Depois de uma queda, basta perguntar de novo: a resposta está no banco.

## Alternativas

- **Uma fila gravada, comum a todos (Outbox).** A pendência ficaria escrita em dois lugares, no registro do módulo e na fila, e os dois poderiam discordar. Só Execução precisa de entregas em ordem, e ela guarda a ordem no próprio banco.
- **Um laço em cada módulo.** Repetir, espaçar e contar falhas é a parte em que a v1 mais errou. Seriam cinco cópias do código mais delicado.

## Consequências

- **Toda operação pode rodar mais de uma vez.** Se o Controlador cai depois de publicar o Aviso e antes de gravar que publicou, o laço tenta de novo. Por isso, cada operação leva uma identidade gravada antes da primeira tentativa, e quem a recebe reconhece a repetição.
- **Um defeito não some.** A operação continua pendente, aparece nas consultas e termina sozinha quando a correção chega.
- **Há um pequeno atraso.** O laço olha quando é acordado ou, no máximo, a cada 60 segundos.
