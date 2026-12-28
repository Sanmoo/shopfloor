# 0011. Cada tela é escrita uma vez, em Consultas

## Contexto

O time lê a Instalação de dois jeitos: pela CLI, no terminal, e, a partir da etapa 0.6, pelo Painel, no navegador. Nenhum dos dois é dono do que mostra. A tela de um Trabalho, por exemplo, junta quatro coisas de quatro módulos: o estado, que é de Condução; a execução em curso, que é de Execução; o PR, que é de Engenharia; e as Sandboxes, que são de Recursos.

Alguém precisa ler cada módulo, juntar as respostas e escolher as palavras. A CLI e o Painel não podem importar um do outro, e um módulo não pode repassar em sua `api/` os tipos de outro.

## Decisão

Uma parte só, **Consultas**, em `packages/queries/`, faz as leituras e devolve a tela pronta: uma lista de blocos, com os textos em português. Há quatro tipos de bloco:

- rótulos com valores;
- tabela;
- texto;
- observação.

A CLI escreve os blocos no terminal, e o Painel, em HTML. Nenhum dos dois sabe de que módulo veio cada valor.

Um exemplo. Se um módulo não responde, é Consultas que põe uma observação no lugar da parte dele e mostra o resto. A CLI só a escreve, como qualquer outra.

## Alternativas

- **Consultas entrega os dados, e cada interface escreve a sua tela.** Haveria dois textos para a mesma tela, e eles se afastariam com o tempo. Além disso, Consultas teria de declarar de novo os tipos de quase todas as leituras, porque não pode repassar os dos módulos.
- **A CLI e o Painel leem os módulos direto.** Ninguém declara tipos de novo, mas os dois textos continuam, e cada leitura passa a ter duas partes ligadas a ela.

## Consequências

- **As duas interfaces mostram o mesmo conteúdo,** e um campo novo aparece nas duas de uma vez.
- **Mudar uma frase só roda os testes de Consultas.** Os da CLI conferem como cada tipo de bloco sai no terminal, e não o que as telas dizem.
- **Um desenho que não cabe nos quatro blocos** pede um tipo de bloco novo, que as duas interfaces precisam aprender a mostrar.
