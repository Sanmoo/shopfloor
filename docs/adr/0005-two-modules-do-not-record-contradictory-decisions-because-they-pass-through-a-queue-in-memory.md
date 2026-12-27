# 0005. Dois módulos não gravam decisões contraditórias porque passam por uma fila em memória

## Contexto

Cada módulo tem o próprio banco, e nenhuma transação alcança dois bancos. Às vezes, porém, um módulo decide com base num fato que é de outro, e esse fato pode mudar no meio.

Um exemplo. A Definição é o repositório em que o time diz como a Factory trabalha. A versão aplicada é a D1, e a D2 está pronta para substituí-la:

1. Condução vai começar um Trabalho. Pergunta qual é a Definição aplicada, e a resposta é D1.
2. Ao mesmo tempo, o módulo Definição confere quem ainda usa a D1. Não acha ninguém e aplica a D2.
3. Condução grava que o Trabalho usa a D1.

Cada módulo agiu certo com o que sabia, e os dois bancos ficaram contraditórios: há um Trabalho preso a uma versão que o dono dela julga sem uso.

## Decisão

O dono do fato tem um **mutex**: uma fila em memória, em `shared/mutex/`, em que entra um trabalho de cada vez, na ordem de chegada. Ele oferece uma função que recebe o trabalho do outro módulo e o executa com o mutex na mão. Enquanto isso, o fato não muda.

No exemplo, Condução pergunta e grava **com o mutex** de Definição, e a troca para a D2 passa pelo mesmo mutex. Ou a troca vem antes, e Condução já lê D2, ou vem depois, e Definição já encontra o Trabalho que usa a D1.

São dois: o da Configuração vigente, de Administração, e o da Definição aplicada, de Definição.

## Alternativas

- **Uma trava gravada no banco.** Se o Controlador caísse com ela fechada, a trava sobraria, e alguém teria de decidir quando é seguro abri-la.
- **Gravar e conferir depois se o fato mudou,** recomeçando se mudou. Com o fato mudando sempre, um módulo poderia recomeçar sem nunca terminar.
- **Um banco só para todos.** Uma transação resolveria, mas os módulos deixariam de ser independentes, o que a [ADR 0001](0001-typescript-on-node-without-build-one-sqlite-per-context.md) decidiu.

## Consequências

- **Só um processo pode atuar por Instalação,** porque a fila está na memória dele. Quem garante isso é a trava de arquivo da Instalação, de Administração.
- **Com o mutex na mão, só trabalho rápido:** o próprio banco e leituras locais. Uma chamada de rede ali faria todos os outros esperarem.
- **Os mutex têm ordem.** Quem segura o de Administração pode pegar o de Definição, e nunca o contrário. Sem isso, dois módulos poderiam esperar um pelo outro para sempre (_deadlock_). Pegar na ordem errada é um erro na hora.
