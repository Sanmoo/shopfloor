# 0003. Quem declara um contrato publica os testes de contrato e o substituto dele

## Contexto

Um módulo usa os outros por contratos. Recursos, por exemplo, oferece `slots`, que concede Vagas, e Condução o chama. Para testar Condução, não queremos subir Recursos inteiro, com banco e Sandboxes: usamos um **substituto**, uma versão pequena de `slots`.

O perigo é o substituto se afastar do real. Suponha que, na mesma situação, Recursos passe a responder `ended`, e o substituto continue a responder `granted`. Os testes de Condução ficam verdes, e a Factory quebra em produção.

Na v1, cada módulo escrevia o próprio substituto dos vizinhos, e ninguém os conferia.

## Decisão

Quem declara o contrato publica duas coisas com ele, em `api-test/`:

- **o substituto,** um só, que todos os outros módulos usam;
- **os testes de contrato,** que dizem o que qualquer implementação tem de cumprir.

Os mesmos testes rodam no substituto e na implementação real. Se um dos dois mudar de comportamento, o teste dele falha. O TypeScript exige ao menos um caso para cada função e para cada tipo de resposta.

## Alternativa

Cada módulo escrever o próprio substituto. É menos trabalho no começo, e foi o que falhou na v1.

## Consequências

- Cada contrato custa uma segunda implementação pequena, que precisa ser mantida.
- Uma resposta nova num contrato só entra com o caso dela, no substituto e no real.
- Os testes provam o que está escrito neles. Uma promessa que ninguém escreveu continua sem prova.
