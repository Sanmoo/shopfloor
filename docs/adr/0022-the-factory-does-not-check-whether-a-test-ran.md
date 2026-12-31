# 0022. A Factory não confere se um teste rodou

## Contexto

O **Builder**, o agente que escreve o código de um Trabalho, diz ao terminar que rodou os testes. A Factory poderia tentar provar isso.

A versão anterior da Factory tentou. Ela registrava cada comando do Builder e só aceitava «passou» se o comando exato dos testes fosse o último a rodar sobre o conteúdo final.

Num caso, o Builder rodou a suíte com `| tail` no fim da linha, para ler só o final da saída. Os testes tinham passado, e o código estava pronto. Como o comando não era o esperado, o Trabalho ficou horas parado, à espera de uma pessoa que não tinha nada a decidir.

## Decisão

Quando o Builder entrega, a **Conferência** olha o estado em que ele deixou o código: os commits e os arquivos. Ela pergunta se tudo está num commit, se o commit está na branch certa e se o histórico parte do código que o Builder recebeu. Não olha que comandos rodaram.

O que o Builder conta, como um teste que falhou, aparece no PR como relato dele.

## Alternativa

- **Manter a prova da versão anterior.** Ela recusava trabalho pronto por causa da forma do comando.

## Consequências

- **Um Builder pode dizer que testou sem ter testado.** A garantia é dos checks do repositório no GitHub e de quem revisa o PR.
- **A Factory ainda não lê esses checks.** Isso vem na 0.2. Até lá, o comentário dela no PR diz que ela não avalia se ele está pronto.
