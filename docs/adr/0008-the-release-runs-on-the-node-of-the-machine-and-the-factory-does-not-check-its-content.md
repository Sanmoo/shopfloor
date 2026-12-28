# 0008. A Release roda no Node da máquina, e a Factory não confere o conteúdo dela

## Contexto

Uma Release é o arquivo que o time baixa para instalar a Factory: o código, em `.ts`, e as bibliotecas de que ele precisa. Duas perguntas aparecem ao montá-la. Ela deve trazer o próprio Node, o programa que executa o código? E, depois de instalada, a Factory deve conferir se algum arquivo dela mudou?

A v1 já respondeu sim às duas, e voltou atrás:

- **O Node próprio** ocupava 120 MB dos cerca de 300 MB da Release. Quem montava a Release tinha de copiar, fixar e licenciar um programa que a máquina do time já tem.
- **A conferência** lia uma lista com o SHA-256 de cada arquivo e os comparava um a um, a cada partida: cerca de 24 mil itens, quase todos de terceiros. A lista ficava dentro da própria Release e não era assinada. Quem consegue trocar um arquivo ali consegue trocar a lista também.

Um exemplo do que a conferência pegava. Alguém edita um arquivo da Release instalada para investigar um defeito e esquece de desfazer. Com ela, a partida seguinte é recusada. Ela pegava esse acidente, e não um ataque.

## Decisão

- **A Release não traz o Node.** Ela roda no que estiver no `PATH` da máquina, e só aceita uma faixa de versões. O ponto de entrada confere a versão antes de carregar qualquer outro arquivo. Fora da faixa, recusa e mostra a versão encontrada e a exigida.
- **A Factory não confere o conteúdo da Release instalada,** em nenhum comando. A Release é publicada com o SHA-256 do arquivo inteiro. O time roda `sha256sum -c` antes de extrair, e a CLI mostra a versão instalada.

## Alternativas

- **Trazer o Node dentro da Release.** Todas as Instalações rodariam exatamente o mesmo programa. O preço é o tamanho e o trabalho de montar, fixar e licenciar mais um componente.
- **Exigir uma versão exata do Node.** O time teria de manter um Node travado à mão e esperar uma Release nova a cada correção dele.
- **Conferir só o código da Factory,** sem as bibliotecas, ou só num comando de diagnóstico. Quase todo o código da conferência continuaria a existir, para pegar o mesmo acidente.

## Consequências

- O time instala o Node antes da Factory e o atualiza sem depender de uma Release nova, dentro da faixa.
- A versão exata do Node, e a do SQLite que vem com ele, varia de uma máquina para outra. A faixa limita essa diferença.
- Um arquivo da Release editado ou estragado depois de extraído não impede a partida. Se algo parecer estranho, a saída é extrair a Release de novo.
