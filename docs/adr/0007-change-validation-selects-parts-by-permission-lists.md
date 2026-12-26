# 0007. A validação por mudança escolhe partes pelas listas de permissões, e não testes pelos imports

Cada parte já declara o que usa das outras, e o compilador recusa o que não está declarado. Então a lista basta para saber quem uma mudança alcança.

**Opções consideradas.** O grafo de imports da v1, que precisava também de menções em texto e listas de testes, e ainda assim alcançava quase tudo.

**Consequências.** A validação de uma mudança interna precisa caber em 10 s com todos os testes do módulo. Os cenários da solução só rodam por inteiro quando muda a montagem, `shared/`, a Definição modelo ou a raiz. Um defeito entre módulos fora dos fluxos principais só aparece no próximo pedido do job de Release.
