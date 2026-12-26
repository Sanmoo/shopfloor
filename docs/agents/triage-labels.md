# Labels de triagem

O estado de triagem é uma label da issue no GitHub. Cada issue aberta tem no máximo uma delas.

| Papel           | Label             | Significado                                |
| --------------- | ----------------- | ------------------------------------------ |
| needs-triage    | `needs-triage`    | Precisa de avaliação                       |
| needs-info      | `needs-info`      | Precisa de esclarecimentos                 |
| ready-for-agent | `ready-for-agent` | Especificado para implementação por agente |
| ready-for-human | `ready-for-human` | Requer implementação humana                |
| wontfix         | `wontfix`         | Não será implementado                      |

Quando uma skill pedir uma label de triagem, usar a label correspondente desta tabela.

Uma spec (issue-mãe com sub-issues) não recebe label de triagem depois de triada: fica só com `bug` ou `enhancement`. `ready-for-agent` vai só para as sub-issues.

`bug` e `enhancement` são a categoria da issue, fora da triagem.
