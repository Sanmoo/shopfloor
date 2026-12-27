# 0003. Quem declara um contrato entre módulos publica os casos e o substituto dele

Os testes de um módulo usam um substituto do vizinho. Se ele responde diferente do real, os testes ficam verdes e a Factory quebra. Por isso, o dono do contrato escreve casos que rodam contra os dois. O custo é manter uma segunda implementação pequena por assunto. Na v1, cada consumidor fazia o próprio substituto, e ninguém os conferia.
