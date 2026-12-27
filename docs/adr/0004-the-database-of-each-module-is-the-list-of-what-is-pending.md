# 0004. O banco de cada módulo é a lista do que está pendente

Não há fila de mensagens nem barramento. Cada módulo diz, pelos próprios registros, o que falta fazer, e um laço comum executa e repete.

**Opções consideradas.** Uma Outbox comum, que guardaria duas vezes o que o agregado já diz e só serviria a Execução. Um laço por módulo, que repetiria o código em que a v1 mais errou.

**Consequências.** Toda operação precisa poder ser repetida com a mesma identidade. Quem recebe reconhece a repetição. Um defeito vira pendência visível, que se resolve sozinha quando a correção chega.
