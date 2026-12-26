# 0005. Cada módulo lista no próprio `tsconfig.json` o que pode usar dos outros

Os módulos rodam num processo só, e TypeScript não tem fronteira de módulo. Usamos `composite`, que faz o compilador recusar arquivo fora do `include`. A pasta `api/` de cada módulo só tem tipos, então nenhum módulo carrega código de outro.

**Opções consideradas.** O dependency-cruiser, com um mapa central. Pacotes npm, que um caminho relativo contorna. Um processo por módulo, que isolaria também os dados, ao custo de comunicação entre processos.

**Consequências.** As implementações são ligadas numa montagem. Toda função entre módulos devolve `Promise`. Ampliar uma lista depende da revisão do PR. Um adaptador ainda pode, por erro, abrir o diretório de outro módulo pelo caminho absoluto.
