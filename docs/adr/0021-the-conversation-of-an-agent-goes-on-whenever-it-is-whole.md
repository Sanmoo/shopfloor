# 0021. A conversa do agente continua sempre que está íntegra

## Contexto

Um agente trabalha conversando com um modelo. A conversa inteira, com o que ele leu, tentou e concluiu, é a **Sessão**, um arquivo que a Factory guarda ao fim de cada agente.

Um agente pode parar no meio da tarefa: a máquina reinicia, o time interrompe, o ambiente em que ele age (a Sandbox) some. Outro toma o lugar dele, e pode começar do zero ou continuar a conversa.

Um exemplo. Depois de 40 minutos, a Sandbox some, com duas edições que ainda não estavam num commit. O código volta, noutra Sandbox, no último commit guardado. A conversa diz que os dois arquivos foram alterados, e ali eles não estão.

A versão anterior da Factory só continuava a conversa quando o ambiente era o mesmo.

## Decisão

A conversa continua sempre que o arquivo guardado é, byte a byte, o que a Factory guardou, também noutra Sandbox. Quem confere é o SHA-256 do arquivo, gravado no banco da Factory, e não junto dele.

A primeira mensagem do novo agente conta os fatos: em que commit o código voltou, que chamada ficou sem resposta e que agente chamado por ele foi interrompido. Em que commit o código voltou só se conta até alguém agir naquela Sandbox: depois disso, o código já é outro.

A conversa recomeça se o arquivo falta, foi alterado, não pode ser lido ou não tem nenhuma resposta do modelo. O novo agente recebe a tarefa inteira e é avisado de que outro já trabalhou nela, salvo se ninguém chegou a fazer nada.

## Alternativas

- **Começar do zero quando o ambiente muda.** Evita um contexto desatualizado, e joga fora tudo o que o agente aprendeu, que é o caro.

## Consequências

- **O agente pode acreditar em algo que não vale mais.** Os fatos da primeira mensagem existem para isso, e nada garante que ele os siga.
- **A recuperação nunca depende da conversa.** Tudo o que importa está no registro da Factory e nos arquivos que o agente recebe.
- **Cada agente recebe uma cópia.** Se ele morre no meio de uma escrita, a conversa anterior continua guardada.
