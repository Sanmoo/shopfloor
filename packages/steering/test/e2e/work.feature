# language: pt
Funcionalidade: Conduzir um Ticket do começo ao fim

  # Alguém põe a label, e a Factory cuida do resto: começa o trabalho, avisa quando precisa de uma pessoa, segue
  # quando ela resolve, e fecha o Ticket quando o PR é integrado.

  Cenário: A atividade chega ao limite de tempo, o time dá mais, e o PR é integrado
    Quando alguém põe a label no Ticket `#41`
    Então o Ticket diz que a Factory o assumiu, como `w1`, e o agente começa
    Quando a atividade dele gasta os 30 minutos que tinha
    Então o Ticket traz o Aviso `a1`: a atividade chegou ao limite de tempo
    Quando o Controlador para, e alguém consulta a Instalação
    Então o Trabalho está: `parado, espera uma pessoa`
    E a consulta mostra a linha que resolve: `a1 resume minutes`, com o número a preencher
    E os registros não podem ser encerrados: `Trabalho w1 de acme/a#41` não terminou
    Quando o Controlador parte de novo, e alguém dá o comando `a1 resume minutes 60`
    Então a resposta é: `a1 resolvido: limite de tempo de 30 para 60 minutos. Estado: na fila.`
    E o agente volta a trabalhar, noutra Vaga
    Quando o agente abre o PR #7 e termina
    Então o Trabalho está: `espera a revisão do PR`
    Quando alguém integra o PR
    Então o Trabalho está: `entregue`
    E a Factory tira a label e fecha o Ticket
    E nada aparece quebrado, e os registros podem ser encerrados
