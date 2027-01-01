# language: pt
Funcionalidade: Do Ticket ao PR
  # Um Ticket vai da label à Entrega, com os seis módulos da Factory.

  Cenário: Do Ticket ao PR, e do PR à Entrega
    Dado uma Instalação nova, com a Definição modelo, uma Vaga e nenhuma Imagem
    Quando às 10:00:00 maria põe `ready-for-agent` na issue #41 de `acme/app`
    Então no ciclo seguinte a Reivindicação aparece no Ticket, com `w1`
    E a Imagem é construída, e o Builder começa, com o texto da issue
    Quando o Builder entrega um commit
    Então nasce um PR só, em rascunho, com `Closes` para a #41 e com esse commit
    E o comentário do PR diz «espera a revisão do PR», e a Vaga está livre
    Quando maria tira o PR de rascunho
    E maria integra o PR, e o GitHub fecha a issue
    Então `w1` é entregue, a label sai, e a issue continua fechada
    E o Ticket tem uma Reivindicação só, nenhum Aviso e nenhum comentário de cancelamento
