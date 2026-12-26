# 0006. Quem declara um contrato entre módulos publica os casos e o substituto dele

Os testes de um módulo não usam o módulo vizinho real, então precisam de um substituto. Um substituto que responde diferente do real deixa os testes verdes e a Factory quebrada. O dono do contrato escreve um conjunto de casos, que roda contra a implementação real e contra o substituto.

**Opções consideradas.** Substitutos por consumidor, como na v1, que ninguém confere. Só exemplos de resposta, que não cobrem sequências.

**Consequências.** Cada assunto tem uma segunda implementação pequena para manter. Um contrato fornecido só entra com a implementação real. O que não está escrito no contrato não é promessa. Um significado que muda para quem consome muda de nome.
