# 0014. O motor que conduz os processos é nosso

## Contexto

Um **processo** é a lista de passos que o time escreve para a Factory seguir. Um exemplo: um agente implementa o Ticket; se ele mudou o código, a Factory publica o PR; se não mudou, ela termina e avisa o time.

Isso leva horas, e o **Controlador**, o processo principal da Factory, pode cair em qualquer ponto. Imagine que o agente entrega, e o resultado dele é gravado. Antes de a Factory gravar que o próximo passo é publicar, a máquina reinicia. Se o registro não diz o próximo passo, o PR nunca sai, ou alguém tem de adivinhar.

Há motores prontos para isso, chamados de execução durável.

## Decisão

Escrevemos o motor.

Uma função pura recebe o processo e o que já está gravado e responde o que vem a seguir. Ela não guarda onde parou: percorre o processo desde o começo a cada vez. No exemplo, ela passa pelo agente, que já tem resultado, chega à condição e responde «publicar».

O resultado e o passo que ele libera são gravados na mesma transação, no SQLite do módulo Execução. Uma queda deixa os dois gravados, ou nenhum.

A escolha feita numa condição também é gravada. Depois disso ela é seguida, e a condição não é avaliada de novo.

## Alternativas

- **DBOS.** Uma biblioteca que guarda o andamento num banco. Passou nos mesmos ensaios de queda que o nosso motor, com tamanho parecido. Mas exige um Postgres em cada Instalação e guarda um segundo registro, além do nosso: em cerca de metade das quedas, o nosso ficava sem dizer o próximo passo até a Factory reiniciar.
- **Temporal e Restate.** Exigem um servidor.
- **As tarefas do `pi-durable`.** Elas mesmas se declaram experimentais.

## Consequências

- **Retomar certo depois de uma queda depende dos nossos testes.** Nenhum terceiro garante isso por nós.
- **As outras regras seriam nossas com qualquer motor:** quantas vezes tentar, quanto gastar e como provar que um agente parou.
- **A decisão reabre se houver mais de um Controlador ou mais de uma máquina.**
