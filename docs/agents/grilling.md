# Sessões de grilling

Vale para toda sessão de grilling deste repositório, seja qual for a skill que a começou. As regras abaixo já foram
decididas: aplicar direto, sem perguntar de novo à pessoa se ela as prefere.

## Planejar fundo antes de dividir

O leitor de um ticket é o modelo menos capaz que pode implementá-lo. Ele recebe a spec e o ticket, e nada da conversa.
O raciocínio caro fica na sessão; quem implementa recebe um problema delimitado.

- **A sessão decide** tudo o que é de produto e de arquitetura. O ticket fixa o comportamento e os contratos; quem
  implementa escolhe a forma no código.
- **Custo de implementação.** Em cada recomendação de produto ou arquitetura, comparar o benefício para o usuário com
  o custo de implementar, testar e manter. Apresentar a alternativa mais simples que atende à necessidade, explicitar
  seus limites e justificar a complexidade adicional. Se a incerteza sobre o custo puder mudar a decisão, investigar
  antes de recomendar. Não exigir estimativas numéricas sem fundamento. Preservar a segurança e a integridade dos dados.
- **A spec diz** as responsabilidades, os contratos e as invariantes, e traz uma tabela de decisão quando a reação muda
  por caso. Ela responde aos cenários que se aplicam: falha, concorrência, reinício do Controlador, mudança da
  Definição no meio do caminho, registro gravado antes da mudança.
- **Orçamentos.** Toda spec que muda comportamento diz o nível mais barato de teste que prova cada comportamento, os
  módulos envolvidos, o orçamento de tempo que se aplica e o risco de o custo crescer com módulos alheios. Os
  limites estão no `AGENTS.md`, em «Validação».
- **Cada ticket diz** o comportamento de hoje e o esperado, as decisões já tomadas, o precedente no código a
  reaproveitar, o que preservar e o que fica fora. Os critérios de aceitação trazem cenários concretos, com valores,
  horários e a ordem dos eventos.
- **Cada ticket nomeia** as seções da spec a ler e toda dependência nova. Se altera um controle ou
  `.github/`, traz a frase que autoriza isso. Sem isso, quem implementa tem de parar e perguntar.
- **Dividir vem depois de detalhar.** O teste de cada ticket: um agente o implementa numa janela de contexto nova, sem
  tomar decisão de produto ou de arquitetura? Se falta uma decisão, detalhar o plano. Se sobra volume de contexto ou
  há mecanismos independentes, dividir o ticket. O número de tickets sai desse teste.

## Revisão adversarial

Antes de publicar uma spec ou tickets, e antes de pedir à pessoa a aprovação deles, rodar a skill `spec-review` sobre o
rascunho. Ela diz os revisores, o material de cada um e o que fazer com os achados, e os revisores recebem este arquivo
como as regras de planejamento do repositório. Sem a skill instalada, parar e avisar a pessoa.

## Fim da sessão

A sessão não commita nada, mesmo que uma skill peça para escrever durante ela.

- **O texto proposto** de verbete de glossário e de ADR vai na spec. Quem implementa o ticket o escreve no PR dele.
- **Publicar a spec e criar os tickets** esperam, cada um, a aprovação do usuário: uma síntese de até uma página antes da
  spec, e a divisão antes dos tickets. O modo está em `docs/agents/issue-tracker.md`, em «Specs e tickets».
