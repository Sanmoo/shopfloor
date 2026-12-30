# Definição modelo

A Definição diz como a Factory trabalha: com que agentes e modelos, em que passos e até que limites. Esta é a que acompanha a Release. Copie o conteúdo da pasta para a raiz de um repositório Git do time e mude o que quiser. A Factory não trata esta cópia de um jeito especial, e trocar de Release não a altera.

## Antes de usar

1. Em `factory.yaml`, troque o alvo e a fonte de exemplo pelos seus. Enquanto `acme/app` estiver ali, a Factory recusa a Definição.
2. Em cada alvo, crie a label `ready-for-agent` e o arquivo `.factory/Dockerfile`, com o ambiente do projeto.
3. Na Instalação, com a Factory parada, instale o Claude Code, com `npm ci --omit=dev` dentro de `releases/<versão>/`, e faça o login da assinatura da Anthropic na pasta `credentials/claude-login`. Sem o Claude Code, a Factory recusa esta Definição.
4. Commite, confira com `factory definition check` e aplique com o comando que ele mostra.

O guia de instalação e o de uso explicam cada passo.

## O que acontece com um Ticket

O Builder lê o Ticket, escreve o código com testes, guarda cada commit, chama dois revisores, corrige o que achar certo e entrega. A Factory abre o PR em rascunho e mostra nele os alertas, as diferenças em relação à spec e o texto da revisão.

Se o Builder termina sem mudar o código, não há PR: o Ticket recebe um Aviso com o motivo.

**Diga no Ticket onde testar.** Nesta Release o Builder não faz perguntas. Se o Ticket não diz por qual interface o comportamento novo é testado, ele escolhe uma, testa ali e avisa nos alertas do PR. Indicar evita uma escolha errada. Uma linha basta: «Testar pela função `soma`». Vale também na issue-mãe, citada na seção `Parent` do Ticket.

## Os arquivos

| Arquivo                     | O que tem                                                              |
| --------------------------- | ---------------------------------------------------------------------- |
| `factory.yaml`              | Os modelos, os alvos e as fontes                                       |
| `agents/`                   | O Builder e os dois revisores: modelo, ferramentas e skills de cada um |
| `processes/standard.yaml`   | Os passos e os limites                                                 |
| `prompts/build.md`          | O que o Builder faz. Onde ele e uma skill divergem, vale o prompt      |
| `skills/`                   | O método: seis skills de Matt Pocock                                   |
| `LICENSE.mattpocock-skills` | A licença das skills. A Factory não a lê                               |

## Os limites

| Limite      | Valor                                      |
| ----------- | ------------------------------------------ |
| O Trabalho  | 8 horas e US$ 40                           |
| A atividade | 4 horas e US$ 25, somando até 3 Tentativas |

Servem para parar o que saiu do controle, e não para economizar. São um ponto de partida, medido com o Sonnet 5.5, o Opus 5.5 e o DeepSeek V4.1 Flash, e não com o Sonnet 5.6, que os agentes usam. O custo é o que o uso custaria pela API, mesmo com a assinatura.

## Palavras

- **Achado:** item do relatório de um revisor. A Factory não lhe dá sentido: quem decide o que fazer com ele é o Builder.
- **Texto da revisão:** relato do Builder sobre a revisão interna, com os relatórios de Standards e de Spec e os Achados que ele não corrigiu, com o motivo. É de antes das correções, e não se liga a uma versão do código.
- **Alerta do Builder:** aviso do Builder a quem revisa o PR sobre um fato que não impede a revisão, como uma suíte que não ficou verde, um revisor que não rodou ou uma correção sem teste de regressão.
- **Fonte obrigatória:** o Ticket, a issue-mãe que ele nomeia e os documentos que ele cita explicitamente.

## De onde vêm as skills

São cópias de `mattpocock-skills` (<https://github.com/mattpocock/skills>), commit `6634aff3416b6cd9cc6ac825ab68349096ff35eb`, 70 commits depois da versão 1.3.2, de Matt Pocock, com licença MIT. Quatro foram adaptadas para um agente que trabalha sem uma pessoa na conversa: `implement`, `tdd`, `code-review` e `diagnosing-bugs`. Um `diff -r` contra a pasta `skills/engineering/` daquele commit mostra cada troca.
