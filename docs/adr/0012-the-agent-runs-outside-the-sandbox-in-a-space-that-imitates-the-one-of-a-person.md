# 0012. O agente roda fora da Sandbox, num espaço que imita o de uma pessoa

## Contexto

O **Pi** é o programa que conduz um agente: manda a conversa ao modelo, recebe os pedidos dele e roda as ferramentas. Para falar com o modelo, ele precisa do login do time.

Os comandos que o agente pede rodam código do repositório, em que não confiamos. Eles rodam na **Sandbox**, uma máquina isolada que um provedor cria para um Trabalho. Se o Pi rodasse no mesmo lugar, um teste mal-intencionado leria o login.

Ao mesmo tempo, queremos que o agente receba o que uma pessoa receberia ao abrir o Pi naquele repositório: o `AGENTS.md`, as skills e as ferramentas.

E um agente gasta dinheiro enquanto vive. Se o Controlador, o processo principal da Factory, cai, nenhum agente pode continuar sozinho.

## Decisão

O Pi roda na máquina da Instalação, fora da Sandbox, dentro do `bubblewrap`: um programa do Linux que inicia outro e esconde dele o resto da máquina.

Ali dentro existe uma cópia do código, só para leitura, no mesmo caminho em que ele está na Sandbox. Existem também o login do modelo, as pastas em que o Pi grava e o que o próprio programa precisa para rodar. Não existem a pasta pessoal, a Instalação nem as outras credenciais.

As ferramentas agem na Sandbox. Um exemplo: o agente pede `npm test`. O Pi, na máquina, passa o pedido ao Controlador, que roda o comando na Sandbox e devolve a saída. O teste roda longe do login, e o Pi não percebe a diferença.

O mesmo `bubblewrap` põe tudo o que o agente inicia num namespace de processos do Linux e o liga à vida do Controlador. Quando o Controlador morre, por qualquer causa, o Linux encerra tudo o que há ali, inclusive um processo que se desligou de quem o iniciou.

## Alternativas

- **O Pi dentro da Sandbox.** O login ficaria ao alcance do código do repositório.
- **Montar nós mesmos o texto, as skills e as ferramentas.** Seria reproduzir o Pi peça a peça.
- **`setpriv` com `unshare`,** dois programas do Linux. Encerram os processos do mesmo jeito, mas deixam a máquina visível.

## Consequências

- **A Factory exige o `bubblewrap` e os namespaces de usuário para partir.** O Ubuntu os bloqueia por padrão.
- **Código do repositório nunca roda ao lado do login.**
- **Atualizar o Pi pode mudar o que o agente recebe.**
- **A rede é a da máquina.** O `bubblewrap` não a esconde.
