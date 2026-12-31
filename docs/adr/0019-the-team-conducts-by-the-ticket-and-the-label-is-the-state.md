# 0019. O time conduz pelo Ticket, e a label é o estado

## Contexto

Um **Ticket** é uma issue em que o time pede algo à Factory. Uma pessoa põe nela a **label de admissão**, que autoriza a implementação, e a Factory abre um **Trabalho**, que termina com o PR integrado ou com o cancelamento.

Quem conhece um Trabalho é quem escreveu o Ticket e revisa o PR. Essa pessoa pode não ter acesso à máquina em que a Factory roda. Um exemplo:

1. Na segunda-feira, Maria põe a label numa issue. Há outros Trabalhos na frente, e o dela espera na fila.
2. Na quarta, ela percebe que o pedido está errado e edita o texto.
3. Na quinta, chega a vez dele.

Maria precisa de um jeito de parar a Factory sem pedir a ninguém. E precisa saber qual dos dois textos a Factory vai implementar.

## Decisão

- **A label é o estado.** A Factory trabalha num Ticket enquanto ele está aberto e com a label. Tirar a label ou fechar a issue cancela o Trabalho, e basta uma leitura do GitHub que mostre isso. Quando o Trabalho termina, a Factory tira a label.
- **O pedido é capturado na admissão.** Título, corpo e comentários do time são lidos uma vez, quando o Trabalho nasce, e guardados na Instalação, a pasta da Factory naquela máquina. O que é escrito depois não entra. A Factory comenta no Ticket a hora dessa leitura. No exemplo, ela implementa o texto de segunda-feira; para trocá-lo, Maria tira a label, espera o comentário de cancelamento e a põe de novo.
- **A Factory não faz perguntas.** O que ela precisa do time sai como um **Aviso**, um comentário que diz o que houve e o comando a dar.

## Alternativas

- **Ler o Ticket quando o trabalho começa,** como na v1. Entraria texto escrito depois da label, que ninguém autorizou.
- **Uma pergunta da Factory com respostas fechadas,** `continue` ou `end`, também como na v1. Uma resposta em texto livre passaria a valer como um comando com poder sobre a Factory.
- **Duas leituras seguidas antes de cancelar,** como na v1. Dariam um ou dois minutos para desfazer um engano.

## Consequências

- **Os comandos dos Avisos só existem na CLI até a 0.5.** Antes disso, quem só tem o Ticket para a Factory tirando a label.
- **Tirar a label por engano custa o Trabalho.** Fechar a issue e reabri-la em seguida também.
- **Mudar o pedido durante a espera pede cancelar e pôr a label de novo,** até a 0.5 trazer um comando para isso.
