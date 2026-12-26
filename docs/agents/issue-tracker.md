# Issue tracker: GitHub Issues

As specs e os tickets deste repositório são issues em `Sanmoo/shopfloor`. Usar o CLI `gh` para todas as operações; dentro do clone ele infere o repositório.

## Convenções

- **Criar:** `gh issue create --title "..." --body-file <arquivo>` (corpo multilinha via arquivo ou heredoc).
- **Ler:** `gh issue view <n> --json number,title,body,labels,assignees,comments,parent,blockedBy`. Numa spec, os comentários fazem parte do texto.
- **Listar:** `gh issue list --state open --json number,title,labels,assignees`, com filtros `--label` e `--state`.
- **Sub-issue:** `gh issue create --parent <mãe> ...`, ou `gh issue edit <mãe> --add-sub-issue <filho>` depois.
- **Bloqueio:** a dependência nativa do GitHub, com `gh issue create --blocked-by <n> ...` ou `gh issue edit <filho> --add-blocked-by <n>`. Um ticket está desbloqueado quando todos os bloqueadores estão fechados.
- **Comentar:** `gh issue comment <n> --body-file <arquivo>`.
- **Labels:** `gh issue edit <n> --add-label "..."` / `--remove-label "..."`.
- **Fechar sem código:** comentar a resposta e depois `gh issue close <n>`.
- No corpo de uma issue, `#n` aponta para issues e PRs deste repositório. Ao citar outro repositório, usar `owner/repo#n` ou pôr a referência em código.

O ticket fecha pelo merge do PR, que traz `Closes #n`. O fluxo do PR está no `AGENTS.md`, em «Trabalho no repositório».

**PRs como superfície de pedido: não.** PRs externos não passam pela triagem.

## Specs e tickets

- **Uma spec é uma issue** com o título «{etapa} — {especificação}», como «0.1 — Global». O texto vai no corpo e em até dois comentários, com até 60 000 caracteres em cada um.
- **Os tickets são sub-issues da spec.** Não há label nem milestone por spec.
- **A spec não recebe discussão:** ela fica nos tickets. Quem acha uma contradição, ou precisa mudar o contrato de outra spec, para e comenta no próprio ticket.

### Quando uma skill disser "publicar no issue tracker"

1. **Spec:** mostrar ao usuário uma síntese de até uma página. Com a aprovação dele, criar a issue da spec.
2. **Tickets:** mostrar ao usuário a divisão, com os bloqueios. Com a aprovação dele, criar as sub-issues.

Cada aprovação vale só para o próprio passo. As labels estão em `docs/agents/triage-labels.md`.

### Quando uma skill disser "buscar o ticket"

Ler a issue como em **Ler**, e depois as seções da spec que ela nomeia.

## Reivindicar uma issue

Quando o usuário ou uma skill disser para implementar um ticket ou uma spec, o agente reivindica a issue antes de qualquer outra escrita da sessão:

1. Ler os assignees. Se a issue já tem assignee, parar e perguntar ao usuário.
2. `gh issue edit <n> --add-assignee @me`.
3. Comentar que um agente está trabalhando na issue, com a branch e a worktree (`.worktrees/<nome>`). `@me` é a conta do usuário, então só o assignee não distingue o agente do trabalho manual.

A reivindicação vale até o merge humano fechar a issue. Se o agente desistir sem abrir PR, ele remove o assignee (`--remove-assignee @me`) e comenta o motivo.

Numa spec, o orquestrador reivindica a issue-mãe ao começar. Cada agente que implementa reivindica o seu ticket quando começa a trabalhar nele, e não antes.
