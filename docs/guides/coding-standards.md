# Padrões de código

## Código

- Tipos, funções e variáveis usam o nome em inglês que o glossário registra. Um termo de `_Avoid_` é corrigido.
- Um módulo profundo atrás de uma interface pequena vale mais que vários rasos.
- Tempo, sorteio e I/O entram por parâmetro ou porta. Nada de I/O dentro de uma transação.
- Um comentário diz o porquê que o código não mostra. Não cita ticket, issue, spec nem review.
- Todo `catch` registra o motivo onde o time vê, ou diz num comentário por que a falha não importa.
- Toda tentativa repetida tem teto, espaçamento e motivo visível.
- _Harness_ é só o Pi. A engenharia diz _engineering harness_ e _quality gate_.

## Mensagem de commit

O merge é por rebase: cada commit do PR entra na `main` com a mensagem que tem.

- A forma é `tipo(escopo opcional): assunto`, com até 120 caracteres.
- Os tipos são `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `style`, `chore`, `build`, `ci` e `revert`.
- `!` marca mudança incompatível, também sem escopo: `feat!: assunto`.

## Glossários

`GLOSSARY.md` nasce com cada módulo, na pasta dele, e traz só os termos da etapa. Cada ticket traz os seus. O verbete tem uma forma só:

```markdown
**Termo** (`nome-no-código`): definição em uma ou duas frases.
_Avoid_: sinônimo recusado, outro sinônimo recusado
```

- O nome no código entra quando o termo aparece em `api/`.
- A linha `_Avoid_` só existe se há um sinônimo a recusar.
- O verbete não aponta para seção nem para issue de outro repositório.
- Cada significado tem um glossário de origem; outro contexto o referencia.

`GLOSSARY-MAP.md`, na raiz, nasce com o primeiro módulo. Tem uma linha por contexto, com a responsabilidade, o caminho do glossário e os conceitos de fronteira dele, sem redefinir nenhum:

```markdown
| Contexto | Responsabilidade | Glossário | Conceitos de fronteira |
| -------- | ---------------- | --------- | ---------------------- |
```
