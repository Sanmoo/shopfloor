# 0009. Um programa da Factory, dentro da Sandbox, executa todos os comandos

## Contexto

O agente trabalha rodando comandos numa **Sandbox**, uma máquina isolada que um provedor cria para um Trabalho. A Factory fica fora dela, na máquina do time, e só a alcança pela rede.

Um exemplo. O agente pede `npm test`, que leva 12 minutos, e no meio a rede cai por 10 segundos. Queremos que o teste siga, que rode uma vez só e que a Factory receba o resultado. Também queremos que, ao interromper o agente, nada do que ele iniciou continue rodando.

Cada provedor tem uma forma própria e limitada de rodar um comando. A da Lizard o corta em 10 minutos e não lhe dá identidade: se a conexão cai, não há como saber se ele rodou. A de outro provedor que pretendemos usar não existe.

## Decisão

Toda imagem de Sandbox recebe um executável nosso, escrito em Go e sem dependência de nada que a imagem tenha. Ele fica rodando na Sandbox do começo ao fim dela e é o único que inicia comandos. O provedor só repassa a ele chamadas curtas.

Cada comando tem uma identidade, que a Factory cria antes de pedir. O programa a grava em disco antes de iniciar o comando, conta o prazo e guarda a resposta. No exemplo, a Factory repete o mesmo pedido quando a rede volta. O programa reconhece a identidade e devolve o resultado do teste que já estava rodando, em vez de rodar outro.

Os comandos de uma mesma invocação do agente rodam num namespace de processos do Linux. Encerrá-lo encerra tudo o que há dentro, inclusive um processo que se desligou do comando que o iniciou.

## Alternativas

- **SSH, como na v1.** Exige um servidor na imagem, uma chave e uma porta publicada, e a queda da conexão perde o fim do comando.
- **O comando nativo de cada provedor.** Seriam comportamentos diferentes, com os limites do contexto.

## Consequências

- **Mantemos uma parte em Go,** a exceção que a [ADR 0001](0001-typescript-on-node-without-build-one-sqlite-per-context.md) prevê.
- **A imagem do time não precisa de nada da Factory.** Os comandos rodam com o usuário do `Dockerfile` dela, que é root se ele não diz outro.
- **Um provedor novo só precisa** criar, ler, listar e apagar uma Sandbox, gravar e ler arquivos nela, e repassar chamadas.
- **Um container do Docker não é processo da invocação que o pediu:** só termina com a Sandbox.
- **Um agente que roda como root pode atrapalhar o programa.** Isso só afeta a própria Sandbox: a Factory confere a forma do que ela responde, e não toma isso como prova.
