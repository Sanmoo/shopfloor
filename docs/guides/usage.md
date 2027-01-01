# Guia de uso

Para quem usa a Factory, com ela já instalada pelo [guia de instalação](installation.md).

- Pediu um trabalho, ou vai pedir: [O Ticket e o PR no dia a dia](#o-ticket-e-o-pr-no-dia-a-dia).
- Vai dizer à Factory como trabalhar, com que modelos e em que repositórios: [Escrever a Definição](#escrever-a-definição).
- Procura um comando, ou o sentido de uma tela: [A linha de comando](#a-linha-de-comando).
- Quer o código que um agente escreveu, ou a Factory não conseguiu publicá-lo: [O código do Trabalho](#o-código-do-trabalho).

## O Ticket e o PR no dia a dia

A Factory lê issues do GitHub, põe agentes de IA para escrever o código e abre o PR. Para pedir um trabalho e receber o PR, você só precisa do GitHub.

Ela roda na máquina de alguém do time. Os comandos deste capítulo, que começam por `factory`, são digitados no terminal dessa máquina. Se ela não é a sua, mande a linha a quem cuida dela.

### Pedir um trabalho

1. Escreva a issue, como em [O que escrever na issue](#o-que-escrever-na-issue).
2. Recarregue a página e leia o texto de agora. A Factory não sabe se alguém o mudou enquanto você o lia.
3. Com a issue aberta, ponha nela a label `ready-for-agent`. O seu time pode ter escolhido outro nome.

A partir daí, a issue é um **Ticket.** É assim que a Factory a chama nos comentários dela.

**A label é uma autorização,** e vale para o texto que está na issue naquela hora. Quem pode pôr labels no repositório pode dá-la.

- **O agente recebe** o título, a descrição e os comentários de quem pode escrever no repositório.
- **Fica de fora, sem aviso,** o comentário de outra pessoa ou de um programa. Se ele importa, repita-o num comentário seu antes de pôr a label.
- **Não entra** o que for escrito ou editado depois que a Factory assume o Ticket. Para mudar o pedido, [recomece](#cancelar-e-recomeçar).
- **Se quem abriu a issue não é do time e muda o texto depois da label,** a Factory não assume o Ticket, mesmo que o time também mexa no texto depois. Leia o que está lá: se serve, retire a label e ponha-a de novo. Se o autor não para de mudar, abra você uma issue com o que foi aprovado.

### O que escrever na issue

O **Builder,** o agente que escreve o código, trabalha só com o que está escrito. Nesta versão da Factory, ele não faz perguntas. Uma boa issue:

- **Diz por onde testar:** a função, a rota ou o comando em que o comportamento novo aparece. Uma linha basta, na issue ou na issue-mãe. Sem ela, o Builder escolhe por onde, testa ali e avisa no PR. Mas ele pode escolher mal.
- **Cita a issue-mãe na seção `Parent`,** se há uma. O Builder a lê como parte do pedido. Ela e qualquer outra issue citada têm de ser do mesmo repositório.
- **Só cita documentos que abrem sem senha:** arquivos do próprio repositório e páginas públicas.
- **Não pede coisas contrárias.** Entre dois textos que divergem, o Builder segue o mais novo.

```markdown
Com dois itens no carrinho, o total repete o frete. O frete é um só por pedido.

Testar pela função `total`, de `src/cart.ts`.

## Parent

#40
```

**Se falta algo, ou o pedido se contradiz,** o Builder não adivinha. Se ainda não mudou o código, ele para, e a issue recebe um comentário com o motivo. Se já mudou, o PR sai com o que há, e a dúvida vai nos alertas dele.

### O que aparece, e quando

| Quando                             | O que aparece                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cerca de um minuto depois da label | Um comentário na issue: «**Trabalho w1.** A Factory assumiu este Ticket.» Um **Trabalho** é cada vez que ela atende o Ticket: `w1` é o primeiro, `w2`, o segundo |
| Enquanto o agente trabalha         | Nada. Pode levar horas, e a Factory atende um Ticket por vez: os outros esperam na fila                                                                          |
| Quando ela precisa de alguém       | Um comentário na issue, com o que houve e o que fazer. É um [Aviso](#quando-a-factory-precisa-de-você)                                                           |
| Quando o código está pronto        | O PR, em rascunho, ligado à issue, com um comentário da Factory. Veja [Revisar o PR](#revisar-o-pr)                                                              |
| Depois que você integra o PR       | Nenhum comentário. A Factory retira a label e fecha a issue, se ela ainda está aberta                                                                            |
| Quando o trabalho é cancelado      | Um comentário na issue: «**Trabalho w1 cancelado**», com o que ficou guardado e como recomeçar                                                                   |

Num comentário ou num PR da Factory, o que vem depois da frase «Daqui em diante, quem escreve é o agente» ela não conferiu. Não rode um comando que apareça ali.

Para saber a qualquer hora o que anda, o que está na fila e o que espera você, rode `factory status`. A tela está em [Ver a situação](#ver-a-situação).

### Se nada aparece na issue

Se em dois minutos não há um comentário, a Factory não assumiu o Ticket. **Ela não escreve o motivo na issue:** ele está em `factory status`, no fim da tela.

```text
Ticket recusado  Desde
ana/loja#41      2026-12-30 13:02 UTC
  Motivo: O PR https://github.com/ana/loja/pull/4, do Trabalho w1 cancelado, continua aberto.
    Feche-o para a Factory começar de novo. Se ele for integrado, o Ticket conta como entregue. A
    Factory confere de novo sozinha. Não mexa na label.
```

| O motivo diz que                                               | O que fazer                                                                                               |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| O PR do Trabalho anterior continua aberto                      | Feche-o                                                                                                   |
| Um PR já diz que resolve este Ticket                           | Feche-o ou retire dele a ligação com a issue. Se ele já foi integrado, abra outra issue para o que falta  |
| O Ticket tem sub-issues                                        | Ponha a label em cada uma das que faltam, ou separe-as deste Ticket                                       |
| Alguém de fora do time mudou o texto depois da label           | Leia o texto de agora. Se ele serve, retire a label e ponha-a de novo                                     |
| O GitHub não diz quando a label foi posta                      | O mesmo. Acontece com uma issue que veio de outro repositório                                             |
| O Ticket já foi entregue, ou tem histórico de outra Instalação | Abra outra issue. **Instalação** é cada Factory instalada: conta também a de antes de uma troca de versão |

Nos três primeiros casos, não mexa na label: corrija, e a Factory confere de novo sozinha em cerca de um minuto.

Se a tela não mostra uma recusa, olhe o começo dela. «Controlador» tem de dizer «rodando»: é o processo da Factory. «Fontes lidas em» diz quando ela leu o GitHub pela última vez. Se não consegue ler, a tela diz por quê.

### Quando a Factory precisa de você

Ela para e escreve um **Aviso** na issue: o que houve, quem resolve e o que dá para fazer.

> **Aviso a1: A atividade `build` chegou ao limite de tempo**
>
> Usou 241 de 240 minutos, e US$ 9,80 de US$ 25,00.
>
> **Quem resolve:** quem cuida deste Ticket
>
> - Na CLI da Instalação, `factory ticket 'ana/loja#41' a1 resume minutes <n>`: aumenta o limite desta atividade e continua. O número é o novo limite total dela, em minutos, maior que 241.
> - Para desistir: retire a label `ready-for-agent`.

`a1` é o número do Aviso. Uma **atividade** é um passo do trabalho, e `build` é o de escrever o código. «Na CLI da Instalação» é no terminal da máquina em que a Factory roda. Copie a linha de lá, com as aspas, e troque `<n>` por um número:

| A linha                                             | O que faz                                                                                                                                 |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `… a1 resume`                                       | Continua o Trabalho. Antes, corrija o que o Aviso aponta                                                                                  |
| `… a1 resume minutes <n>` ou `… a1 resume cost <n>` | Aumenta o limite e continua. `<n>` é o novo total, em minutos ou em dólares, e não quanto somar. O custo é uma medida, e não uma cobrança |
| `… a1 limit minutes <n>` ou `… a1 limit cost <n>`   | Só muda o limite. O Trabalho continua parado até o `resume`                                                                               |
| `… a1 discard`                                      | Mostra o que a Factory não conseguiu guardar. Nada se perde ainda: [aceitar a perda](#os-comandos) pede uma segunda linha                 |

Se a cota da assinatura do modelo acaba, não sai um Aviso: o Trabalho espera e volta sozinho. `factory status` diz até quando.

**Nem todo Aviso tem número.** O mais comum dos que não têm é «O processo terminou sem mudar o código»: o agente não pôde seguir, e o motivo que ele deu está no fim do comentário. Corrija a issue e [recomece](#cancelar-e-recomeçar).

### Interromper, ou mudar o limite

Estas linhas servem também com o agente trabalhando. `ana/loja#41` é a issue 41 do repositório `ana/loja`:

| Você quer                                                             | A linha                                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Parar por agora. O que foi feito fica guardado                        | `factory ticket 'ana/loja#41' interrupt`                                                         |
| Continuar o que você parou                                            | `factory ticket 'ana/loja#41' resume`                                                            |
| Mudar quanto o Trabalho inteiro pode gastar, em minutos ou em dólares | `factory ticket 'ana/loja#41' limit minutes 600` ou `factory ticket 'ana/loja#41' limit cost 60` |

### Revisar o PR

**Nesta versão, a Factory não lê os checks, os reviews nem os comentários do PR.** Um comentário nele não chega a agente nenhum. Ela também não integra: quem revisa, tira o PR do rascunho e faz o merge é uma pessoa.

Comece pelo comentário da Factory. Ele traz os alertas do agente, o que ficou diferente do pedido, a revisão que os próprios agentes fizeram e, no começo, o estado do Trabalho na hora que ele diz. «Esta versão da Factory não avalia a prontidão» quer dizer que ela não diz se o PR está pronto: quem diz é você.

Se algo está errado, ou se um check falha, há dois caminhos:

- **Corrija na própria branch e integre.** Conta como entregue.
- **Ou [recomece](#cancelar-e-recomeçar),** com o que faltou escrito na issue.

E três cuidados:

- **Não mude a branch de destino do PR.** Integrado em outra, ele não conta como entrega, e a Factory avisa na issue.
- **Fechar o PR sem integrar não encerra o Trabalho.** Ele continua à espera até alguém reabrir o PR ou cancelar.
- **Não edite nem apague o comentário da Factory.** O editado, ela escreve de novo na próxima vez que tem algo a dizer. O apagado, só volta com `factory ticket 'ana/loja#41' check`.

### Cancelar, e recomeçar

**Para cancelar,** retire a label ou feche a issue. No terminal da Factory, `factory ticket 'ana/loja#41' cancel` faz o mesmo. Não dá para desfazer. Ela para o agente e então escreve «Trabalho w1 cancelado» na issue. Costuma levar um ou dois minutos. Se o GitHub não diz o que houve com o PR, pode levar meia hora.

O PR e a branch ficam no GitHub, e a Factory não cuida mais deles. O código que não chegou a um PR [continua guardado](#o-código-do-trabalho) na máquina dela.

**Para recomeçar,** porque o pedido mudou ou porque o PR não serve:

1. Retire a label.
2. Espere o comentário de cancelamento. Se a label volta antes, a Factory pode nem notar que ela saiu, e segue com o pedido antigo.
3. Se há um PR, feche-o. Com ele aberto, a Factory não recomeça. Se ele foi integrado, o Ticket conta como entregue: abra outra issue.
4. Corrija a issue, ou escreva nela, num comentário, o que faltou. O que está só no PR, o próximo agente não lê.
5. Ponha a label de novo. Começa o `w2`, do código que está na branch de destino, e não do PR fechado.

### Trocar o nome da label

**Não mude o nome dela no GitHub.** Para a Factory, é como tirá-la de todos os Tickets do repositório: ela cancela os Trabalhos abertos, e desfazer a mudança não os traz de volta. Faça assim:

1. Crie a label nova no GitHub, sem mexer na antiga.
2. Ponha o nome novo na Definição, em `admissionLabel`, e [aplique-a](#mudar-a-definição-depois). Daí em diante, só a nova vale para pedir um trabalho. Numa issue que a Factory ainda não assumiu, ponha a nova.
3. Apague a antiga só depois que os Trabalhos dela terminarem: até lá, é ela que os mantém.

## Escrever a Definição

A **Definição** é um repositório Git em que o time diz como a Factory trabalha: com que agentes e modelos, em que passos, até que limites e em que repositórios. A Release traz uma pronta, a **Definição modelo.** Comece por ela.

### Começar pela Definição modelo

O exemplo usa um repositório desta máquina, `/home/ana/factory-definition`, e o alvo `ana/loja`. Troque os dois pelos seus.

1. Crie o repositório e copie para ele a pasta que vem na Release.

   ```sh
   git init -b main ~/factory-definition
   cp -r ~/factory/releases/0.1.0/model-definition/. ~/factory-definition/
   cd ~/factory-definition
   ```

2. Em `factory.yaml`, troque `acme/app` pelo repositório em que a Factory vai trabalhar. Em `base` fica a branch em que os PRs entram: se não é `main`, troque também. O resto serve como está.

   ```yaml
   targets:
     app:
       repository: ana/loja
       base: main
       implementation: standard
       environment: { from: target }
   ```

   `app` e `app-issues` são nomes seus. Se trocar o do alvo, troque também o `target` da fonte.

3. Prepare o repositório do alvo: crie nele a label `ready-for-agent` e o [`.factory/Dockerfile`](installation.md#o-ambiente-de-cada-alvo), e instale nele o [GitHub App](installation.md#o-github-app).
4. Prepare a Instalação: instale o Claude Code, no passo 5 de [Baixar e extrair](installation.md#baixar-e-extrair), e faça [o login da Anthropic](installation.md#o-login-da-anthropic). Sem o Claude Code, a Factory recusa a Definição modelo; sem o login, os agentes dela não começam.

5. Commite. **A Factory lê o commit,** e não os arquivos da pasta.

   ```sh
   git add -A
   git commit -m "Primeira Definição"
   ```

6. Diga à Factory onde a Definição está. No `config.yaml`, `definition.repository` é o caminho inteiro desta pasta, como `/home/ana/factory-definition`, e `definition.branch`, `main`. Depois, `factory config apply`. Se preferir guardá-la no GitHub, faça o push dela, instale o GitHub App também nesse repositório e ponha `dono/nome` em `definition.repository`.
7. Confira e aplique com a linha que a conferência mostra. As telas estão em [Os comandos](#os-comandos).

   ```sh
   factory definition check
   ```

### O que cada arquivo diz

| Arquivo                                                       | O que diz                                                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `factory.yaml`                                                | Os modelos, em `profiles`; os repositórios em que a Factory trabalha, em `targets`; e de onde vêm os Tickets, em `sources`                             |
| `agents/builder.yaml`                                         | O Builder, que implementa: o modelo, as ferramentas, as skills e os agentes que ele pode chamar                                                        |
| `agents/spec-reviewer.yaml`, `agents/standards-reviewer.yaml` | Os dois revisores que o Builder chama. Um compara o código com o que o Ticket pede; o outro, com os padrões do repositório. Não têm `edit` nem `write` |
| `processes/standard.yaml`                                     | Os passos e os limites                                                                                                                                 |
| `prompts/build.md`                                            | O que o Builder faz. Onde ele e uma skill divergem, vale ele                                                                                           |
| `skills/`                                                     | O método, em textos que o agente lê quando precisa: como testar, revisar, achar a causa de um defeito e escrever o PR                                  |
| `README.md`, `LICENSE.mattpocock-skills`                      | Texto para pessoas. A Factory ignora tudo o que está na raiz, menos o `factory.yaml`                                                                   |

`processes/standard.yaml` mostra como se escreve um processo. Lido de cima para baixo:

| Trecho                   | O que diz                                                                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limits`                 | Quanto o Trabalho inteiro e cada atividade podem gastar                                                                                               |
| `activity: build`        | O Builder trabalha, com o prompt `prompts/build.md`. Com `modifiesChange: true`, os commits dele são o que vai para o PR                              |
| `result`, dentro dela    | O que ele entrega no fim. `title` e `body`, do PR, só são exigidos se ele fez commits; `justification`, só se não fez                                 |
| `choose: next`           | Uma escolha: houve mudança no código?                                                                                                                 |
| `end: nothing-to-change` | Não houve. O processo acaba, e o Ticket recebe um Aviso, que é um comentário da Factory que chama uma pessoa, com a `justification`                   |
| `publish: pull-request`  | Houve. A Factory abre o PR, em rascunho. `show` diz o que ela mostra nele: os alertas, as diferenças em relação ao que foi pedido e a revisão interna |
| `end: published`         | O processo acaba                                                                                                                                      |

### Os limites

Ficam em `limits`, no começo de `processes/standard.yaml`. Servem para parar o que saiu do controle, e não para economizar.

| Limite                    | Valor da Definição modelo | O que conta                                                                  |
| ------------------------- | ------------------------- | ---------------------------------------------------------------------------- |
| `total`                   | 8 horas e US$ 40          | O Trabalho inteiro                                                           |
| `activity`                | 4 horas e US$ 25          | Cada atividade, com os revisores que ela chama e todas as Tentativas somadas |
| `attempts`, em `activity` | 3 Tentativas              | Quantas vezes a Factory tenta a mesma atividade, se uma falha                |

- **O custo é o que o uso custaria pela API,** mesmo com a assinatura. Serve de medida: não é uma cobrança.
- **Quando um limite acaba,** o Trabalho para, e o Ticket recebe um Aviso com a linha que o continua, como `factory ticket 'ana/loja#41' a1 resume minutes <n>`. Mudar a Definição não o solta.
- **Para mudar,** edite, commite, confira e aplique. O valor novo vale para os Trabalhos que começarem depois. Na tela da conferência, o custo aparece em milionésimos de dólar: US$ 25 é `25000000`.

### Os modelos

Cada modelo é um **perfil,** em `profiles`, no `factory.yaml`, e cada agente diz o seu em `models`. Na Definição modelo, os três agentes usam o perfil `sonnet`: para trocar o modelo de todos, mude `model` ali.

Para dar outro modelo a um agente só, crie outro perfil, como `opus`, e ponha o nome dele no `models` desse agente, como `models: [opus]`, em `agents/builder.yaml`:

```yaml
profiles:
  sonnet:
    harness: pi
    provider: claude-bridge
    model: claude-sonnet-5-6
    reasoning: high
    credential: claude-login
  opus:
    harness: pi
    provider: claude-bridge
    model: claude-opus-5-6
    reasoning: high
    credential: claude-login
```

- **O nome,** em `model`, é o que a Anthropic dá ao modelo, sem data no fim. Se ele está errado, a conferência o recusa e lista os que existem.
- **O raciocínio,** em `reasoning`, depende do modelo. Os dois do exemplo aceitam `low`, `medium`, `high`, `xhigh` e `max`.
- **Um agente e os que ele chama usam o mesmo login:** o mesmo `credential`.
- **Só há os modelos da Anthropic que esta Release conhece.** A lista vem no Pi, o programa que roda os agentes, e a Factory não a procura na rede. Por isso, um modelo mais novo que a Release pede uma Release nova da Factory.

### Mudar a Definição depois

Edite, commite, confira e aplique, como nos passos 5 e 7 do começo. Aplicar nunca interrompe o agente que está rodando. Um Trabalho que já começou segue assim:

| O que mudou                                                          | O que vale para ele                                       |
| -------------------------------------------------------------------- | --------------------------------------------------------- |
| `profiles`, e `models` de um agente                                  | O novo, na próxima vez que a Factory chamar o agente      |
| `allowedDestinations`                                                | O antigo e o novo juntos: só passa o que os dois permitem |
| `changesWorkflows`                                                   | O novo, no envio seguinte ao GitHub                       |
| O resto: processo, limites, prompts, skills, ferramentas e ambientes | O antigo, até o Trabalho acabar                           |

**A cada Release,** veja o que mudou na Definição modelo e traga o que interessa. A Factory não mexe na sua cópia.

```sh
diff -r ~/factory/releases/0.1.0/model-definition ~/factory/releases/0.2.0/model-definition
```

### Cuidados

- **Quem escreve no repositório da Definição muda o que a Factory faz.** Proteja-o como código, e leia a tela da conferência antes de aplicar. Passar nela não quer dizer que a mudança é desejada.
- **Um servidor MCP por `http` recebe a credencial sem criptografia.** Use `http` só na própria máquina ou numa rede de confiança.
- **`changesWorkflows: true` pede também a permissão Workflows no GitHub App,** que vale para todos os repositórios dele.
- **Restringir `allowedDestinations` alcança os Trabalhos em andamento.** O agente que está rodando termina; o seguinte pode não começar.
- **Para renomear ou tirar um agente em uso,** mantenha o arquivo antigo até os Trabalhos em andamento acabarem, mesmo que a conferência avise que nada o usa.
- **Cada `SKILL.md` precisa de `description` no cabeçalho,** com até 1.024 caracteres. É por ela que o agente sabe quando usar a skill. Se há um `name`, é o nome da pasta.
- **Nunca escreva uma credencial na Definição.** Ela só cita o nome do arquivo, ou da pasta, em `credentials/`.

### Para consulta: a linguagem

Os arquivos são YAML 1.2, em UTF-8. As chaves e os valores da linguagem são em inglês; os textos livres, na língua do time. Os nomes que você dá têm letras minúsculas, dígitos e `-`, começam por letra e vão até 63 caracteres.

#### Os arquivos

| Lugar                    | O que é                                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `factory.yaml`           | Os modelos, os servidores MCP, os alvos e as fontes                                                                                                                                          |
| `agents/<nome>.yaml`     | Um agente                                                                                                                                                                                    |
| `processes/<nome>.yaml`  | Um processo                                                                                                                                                                                  |
| `prompts/<nome>.md`      | Um prompt. Vai ao agente como está, sem variáveis. Só um `/skill:<nome>`, no começo, é trocado pelo texto daquela skill, e só se ela está em `skills` do agente: a conferência não olha isso |
| `skills/<nome>/SKILL.md` | Uma skill, com os arquivos dela na mesma pasta                                                                                                                                               |
| `environments/<nome>/`   | Um ambiente, com o `Dockerfile`, para [alvos que o dividem](installation.md#escrever-e-conferir-o-dockerfile)                                                                                |

O nome do arquivo, ou da pasta, é o nome do que há nele. O resto do repositório é ignorado. Nesses lugares não cabem link simbólico, submódulo nem outro tipo de arquivo. O limite é de 2.000 arquivos, 20 MiB no total e 1 MiB por YAML.

O YAML não pode ter chave repetida, âncora, alias, tag nem mais de um documento.

#### `factory.yaml`

| Campo            | O que é                                                                                      | Obrigatório  |
| ---------------- | -------------------------------------------------------------------------------------------- | ------------ |
| `version`        | A versão da linguagem: `1`                                                                   | Sim          |
| `profiles`       | Os modelos, por nome                                                                         | Ao menos um  |
| `mcpServers`     | Os servidores MCP, que dão ao agente ferramentas de fora da Factory, por nome                | Não          |
| `targets`        | Os alvos, por nome                                                                           | Ao menos um  |
| `targetDefaults` | Os campos que valem para todo alvo que não os traz. Aceita os de um alvo, menos `repository` | Não          |
| `sources`        | As fontes, por nome                                                                          | Ao menos uma |
| `sourceDefaults` | O mesmo, para as fontes. Só aceita `admissionLabel`                                          | Não          |

O valor que o alvo ou a fonte traz substitui o do padrão por inteiro.

**Um perfil,** em `profiles`. Todos os campos são obrigatórios:

| Campo        | O que é                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `harness`    | O programa que roda o agente. Só `pi`                                                           |
| `provider`   | Por onde se chega ao modelo. Nesta Release, só `claude-bridge`, que é a assinatura da Anthropic |
| `model`      | O nome do modelo, como `claude-sonnet-5-6`                                                      |
| `reasoning`  | O nível de raciocínio, como `high`                                                              |
| `credential` | O nome da pasta do login em `credentials/`                                                      |

**Um servidor MCP,** em `mcpServers`:

| Campo        | O que é                                                                                     | Obrigatório |
| ------------ | ------------------------------------------------------------------------------------------- | ----------- |
| `url`        | O endereço, em `http` ou `https`, sem usuário, senha nem `#`                                | Sim         |
| `credential` | O nome de um arquivo de `credentials/`, com o token dentro, que a Factory manda ao servidor | Não         |

Uma credencial tem até 64 letras, dígitos, `_`, `-` e `.`, e não começa por `.`. A chave do GitHub App e a da Lizard são da própria Factory: a Definição não pode citá-las.

**Um alvo,** em `targets`:

| Campo                 | O que é                                                                                                                               | Sem ele       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `repository`          | `dono/nome`, no GitHub. Um alvo por repositório                                                                                       | Obrigatório   |
| `base`                | A branch em que os PRs entram                                                                                                         | Obrigatório   |
| `implementation`      | O processo que implementa os Tickets dele                                                                                             | Obrigatório   |
| `environment`         | `{ from: target }`, que é o `.factory/` do alvo, ou `{ from: definition, name: <nome> }`, que é o `environments/<nome>/` da Definição | Obrigatório   |
| `branchPrefix`        | O começo do nome das branches da Factory, com até 40 caracteres                                                                       | `factory/`    |
| `openPullRequestAs`   | `draft`, que abre o PR em rascunho, ou `ready`                                                                                        | `draft`       |
| `allowedDestinations` | Para onde os dados do alvo podem ir: o `provider` dos perfis, como `claude-bridge`, e `mcp:<servidor>`. Uma lista vazia proíbe tudo   | Sem restrição |
| `changesWorkflows`    | `true` deixa a Factory enviar um commit que altera `.github/workflows/`                                                               | `false`       |

**Uma fonte,** em `sources`. Todos os campos são obrigatórios:

| Campo            | O que é                                                |
| ---------------- | ------------------------------------------------------ |
| `tracker`        | Onde os Tickets estão. Só `github`                     |
| `target`         | O alvo cujas issues são os Tickets. Uma fonte por alvo |
| `admissionLabel` | A label que manda implementar                          |

#### Um agente

| Campo          | O que é                                                                                                       | Obrigatório |
| -------------- | ------------------------------------------------------------------------------------------------------------- | ----------- |
| `description`  | Até 500 caracteres. É o que outro agente lê para saber quando o chamar                                        | Sim         |
| `models`       | Uma lista com um perfil                                                                                       | Sim         |
| `tools`        | As ferramentas, da tabela abaixo. Ao menos uma                                                                | Sim         |
| `skills`       | As skills que ele recebe. Uma que não está na lista não chega a ele                                           | Não         |
| `mcp`          | Para cada servidor MCP, a lista das ferramentas que ele pode usar, pelo nome exato: `mcp: { docs: [search] }` | Não         |
| `delegates`    | Os agentes que ele pode chamar                                                                                | Não         |
| `systemPrompt` | Um arquivo, como `prompts/system.md`, no lugar do texto de sistema do Pi                                      | Não         |

| Ferramenta              | O que dá ao agente                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `read`, `edit`, `write` | Ler, editar e escrever arquivos na Sandbox                                                                        |
| `bash`                  | Rodar um comando na Sandbox. Sem outro prazo, ele para em 120 segundos                                            |
| `readTracker`           | Ler o Ticket e outras issues do mesmo repositório                                                                 |
| `requestPreservation`   | Guardar os commits no meio do trabalho. A conferência recusa quem a tem numa atividade sem `modifiesChange: true` |

**Quem é chamado por outro agente** só pode ter ferramentas que o outro também tem, inclusive as dos servidores MCP, e não pode ter `delegates`.

#### Um processo

| Campo               | O que é                                                               | Obrigatório                |
| ------------------- | --------------------------------------------------------------------- | -------------------------- |
| `description`       | Até 500 caracteres, só para quem lê                                   | Sim                        |
| `limits.total`      | `minutes` e `costUsd`, do Trabalho inteiro                            | Sim                        |
| `limits.activity`   | `attempts`, `minutes` e `costUsd`, de cada passo que não traz os seus | Só se um passo não os traz |
| `entries.implement` | A lista de passos                                                     | Sim                        |

`attempts` e `minutes` são inteiros, a partir de 1. `costUsd` é maior que zero, com até duas casas.

O primeiro campo de um passo diz o que ele é: `activity`, `publish`, `choose` ou `end`. Todo caminho termina num `end`. Os nomes de `activity`, `choose` e `end` não se repetem no processo, e `inputs` não serve de nome.

**`activity: <nome>`,** um agente trabalha. Só cabe uma em cada caminho:

| Campo            | O que é                                                                  | Obrigatório |
| ---------------- | ------------------------------------------------------------------------ | ----------- |
| `agent`          | O agente                                                                 | Sim         |
| `prompt`         | O arquivo, como `prompts/build.md`                                       | Sim         |
| `sandbox`        | O tipo de Sandbox em que ele trabalha. Só `heavy`                        | Sim         |
| `modifiesChange` | `true` se os commits do agente vão para o PR. Sem ele, `false`           | Não         |
| `limits`         | `attempts`, `minutes` e `costUsd`. O que faltar vem de `limits.activity` | Não         |
| `result`         | Os campos que o agente entrega, por nome. Ao menos um                    | Sim         |

O nome de um campo do resultado tem letras e dígitos, e começa por minúscula. Cada um traz:

| Campo          | O que é                                                                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`         | `text`, um texto; ou `alerts`, uma lista de até 20 textos, cada um com até 500 caracteres, que vai sem os campos abaixo                                                                   |
| `maxLength`    | O máximo de caracteres de um `text`. Obrigatório nele                                                                                                                                     |
| `optional`     | `true` deixa o texto faltar                                                                                                                                                               |
| `requiredWhen` | O texto só é exigido num caso: `noPullRequest`, se há commits e ainda não há PR; ou `noNewVersion`, se o agente não fez commits. Pede `modifiesChange: true` e não combina com `optional` |

**`publish: pull-request`,** a Factory abre o PR:

| Campo           | O que é                                                                                                                                                                   | Obrigatório |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `title`, `body` | O campo do resultado que dá o título, de até 256 caracteres, e o que dá o corpo, de até 60.000. Esse campo não pode ter `optional: true` nem `requiredWhen: noNewVersion` | Sim         |
| `show`          | O que a Factory mostra no PR                                                                                                                                              | Não         |
| `limits`        | Só `attempts`. Sem ele, vale o de `limits.activity`                                                                                                                       | Não         |

**`choose: <nome>`,** um caminho entre vários:

| Campo       | O que é                                                                                | Obrigatório |
| ----------- | -------------------------------------------------------------------------------------- | ----------- |
| `cases`     | Uma lista de `when`, a condição, e `steps`, os passos. Vale o primeiro caso verdadeiro | Sim         |
| `otherwise` | `steps`, os passos para quando nenhum caso vale                                        | Sim         |

A condição é sempre `{ value: <atividade>.change.exists, is: true }`, ou `is: false`: diz se o Trabalho já tem código mudado. A atividade citada precisa de `modifiesChange: true`.

**`end: <nome>`,** o processo acaba:

| Campo     | O que é                                                                        | Obrigatório |
| --------- | ------------------------------------------------------------------------------ | ----------- |
| `outcome` | `complete` ou `needsIntervention`, que chama uma pessoa                        | Sim         |
| `show`    | O que a Factory mostra no Ticket. Se já houve um `publish`, vale o `show` dele | Não         |

**`show`** é uma lista de até 5 itens. Cada um tem `value`, um campo do resultado, e `title`, o título que vai acima dele, com até 120 caracteres. Um campo `alerts` vai sem `title`.

**Para citar um campo do resultado,** escreva `<atividade>.result.<campo>`, como `build.result.title`. A atividade tem de ter rodado em todo caminho até ali.

#### O que ainda não cabe

Alguns nomes já são da linguagem, mas de uma Release futura, como um segundo modelo em `models`, outro `provider`, `tracker: jira` ou uma segunda atividade no mesmo caminho. A conferência os recusa e diz em que etapa entram, como 0.3: é a versão da Factory que os traz.

### Para consulta: os erros e os avisos

A conferência mostra cada problema com o lugar, o que há de errado e como corrigir. Um **erro** impede de aplicar. Um **aviso,** não: aparece numa tabela à parte. Aqui, o nome do prompt está errado, e o limite de custo da atividade passou do total:

```sh
factory definition check
```

```text
A Definição /home/ana/factory-definition@4aa6e7f52bda9b6a236084e393aa707d41dc5fb7 não pode ser aplicada. Nada mudou.

Onde                           Problema                     Como corrigir
processes/standard.yaml:12:15  Não existe o prompt `buil`.  Crie `prompts/buil.md` ou corrija o nome.

Caminho                                                      Mudança  Vale já  Antes     Depois
processes.standard.entries.implement[0].prompt               mudou    não      "build"   "buil"
processes.standard.entries.implement[0].limits.costMicroUsd  mudou    não      25000000  50000000

AVISOS
Onde                          Problema                                                            Como corrigir
processes/standard.yaml:6:51  O limite da atividade, US$ 50, passa do total do processo, US$ 40.  Baixe o da atividade ou suba o total.
prompts/build.md              Nada nesta Definição usa o prompt `build`.                          Use-o ou retire-o.
```

A tela não repete um valor recusado, porque ele pode ser uma credencial. Se um erro impede a comparação, no lugar dela sai «Não foi possível comparar com a aplicada.» Com um arquivo fora do lugar, ou um `factory.yaml` que não pode ser lido, só isso aparece: nada mais foi conferido. Corrija e confira de novo.

**Os erros:**

| O problema diz                                                                                                                                          | O que houve                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `…` não pode estar aqui: …                                                                                                                              | Um link simbólico, um submódulo, um nome fora da forma, um arquivo de outro tipo, um arquivo solto em `skills/` ou `environments/`, ou uma pasta de `skills/` sem `SKILL.md` |
| A Definição tem …, e o limite é …; `…` tem … bytes, e o limite de um YAML é 1 MiB …                                                                     | Há arquivos demais, ou grandes demais, nas pastas da Definição                                                                                                               |
| Falta o `factory.yaml`, na raiz do repositório; Falta a versão da linguagem; Esta Release só lê a versão 1 da linguagem                                 | O `factory.yaml` não está na raiz, ou não traz `version: 1`                                                                                                                  |
| O arquivo não é YAML válido: …                                                                                                                          | A sintaxe está errada, há uma chave repetida, há mais de um documento ou o texto não é UTF-8                                                                                 |
| A Definição não aceita …                                                                                                                                | O YAML usa âncora, alias, tag ou outra forma que a linguagem não tem. «Chave com `:` ou `/`» é quase sempre um `:` sem o espaço depois                                       |
| `…` não existe aqui                                                                                                                                     | O campo está escrito errado ou no lugar errado. «Como corrigir» traz os que cabem ali                                                                                        |
| Falta `…`                                                                                                                                               | Um campo obrigatório não está lá                                                                                                                                             |
| `…` não aceita este valor; `…` não é um nome que a Definição aceita                                                                                     | O valor não segue a regra do campo, que está em «Como corrigir»                                                                                                              |
| `…` é da própria Factory, e nenhum agente pode usá-la                                                                                                   | A Definição cita a chave do GitHub App ou a da Lizard                                                                                                                        |
| `…` já é de outro passo; O repositório `…` já é do alvo `…`; O alvo `…` já tem a fonte `…`                                                              | O nome, o repositório ou o alvo aparece duas vezes                                                                                                                           |
| Não existe …; `…` não altera a Mudança, e por isso não tem `change`                                                                                     | O que foi citado não está na Definição, ou o nome está errado. No segundo caso, falta `modifiesChange: true` na atividade                                                    |
| `…` não é certo neste ponto: …                                                                                                                          | A atividade citada não roda em todos os caminhos até ali                                                                                                                     |
| `…` é …, e aqui cabe …                                                                                                                                  | O campo citado existe, mas não serve naquele lugar, como uma lista de alertas em `title`                                                                                     |
| Um caminho termina sem `end`; Este passo nunca roda, porque vem depois de um `end`                                                                      | Falta um `end`, ou sobra um passo                                                                                                                                            |
| `…` não pode delegar a `…`: …                                                                                                                           | O agente chamado tem uma ferramenta que quem chama não tem, ou também chama outros                                                                                           |
| Falta o limite `…`                                                                                                                                      | O limite não está nem no passo nem em `limits` do processo                                                                                                                   |
| `show` tem … itens, e o limite é 5                                                                                                                      | Há itens demais                                                                                                                                                              |
| `…`, em `…`, só entra na etapa …; Outra atividade no mesmo caminho, em `…`, só entra na etapa …                                                         | É de uma Release futura                                                                                                                                                      |
| O agente `…` usa `…`, que o alvo `…` não permite                                                                                                        | `allowedDestinations` do alvo não tem o `provider` ou o servidor MCP que o agente usa                                                                                        |
| O provider `…` não é atendido por esta Release; Esta Release não conhece o modelo `…` no provider `…`; O modelo `…` não tem o nível de raciocínio `…`   | O perfil pede o que a Release não tem                                                                                                                                        |
| O perfil `…` usa o Claude Code, que não está instalado nesta Release                                                                                    | Falta o passo 5 de [Baixar e extrair](installation.md#baixar-e-extrair)                                                                                                      |
| O agente `…` e os que ele chama usam logins diferentes da assinatura: …                                                                                 | Os perfis deles têm mais de um `credential`                                                                                                                                  |
| A Factory não acha o repositório `…`; O GitHub App não está instalado em `…`, que é público: …; O GitHub App não pode escrever em `…`: …                | O nome do alvo está errado, ou falta instalar o App nele ou lhe dar uma permissão                                                                                            |
| O repositório `…` está arquivado; A branch `…` não existe em `…`                                                                                        | O alvo existe, mas a Factory não pode abrir um PR nele                                                                                                                       |
| O GitHub App não pode alterar `.github/workflows/` em `…`: …                                                                                            | O alvo tem `changesWorkflows: true`, e o App não tem a permissão Workflows                                                                                                   |
| Falta o `Dockerfile` na raiz da Declaração; A Declaração tem …, e o limite é …; `…` tem um nome que a Factory não aceita; `…` não é um arquivo comum: … | Os arquivos do ambiente não seguem [As regras do `Dockerfile`](installation.md#as-regras-do-dockerfile)                                                                      |
| A Declaração de ambiente não existe em `…`                                                                                                              | Falta a pasta com o `Dockerfile`: `.factory/`, no alvo, ou `environments/<nome>/`, na Definição                                                                              |
| Num Trabalho em andamento, `…` ainda chama …, e nesta Definição eles usam logins diferentes da assinatura: …                                            | Os perfis deles têm mais de um `credential`                                                                                                                                  |
| O agente `…` saiu, e um Trabalho em andamento ainda o usa                                                                                               | O arquivo dele tem de ficar até o Trabalho acabar                                                                                                                            |
| A fila de `…` oferece `…`, e um Trabalho em andamento não pode enviar dados a ele                                                                       | O modelo novo do agente vai a um destino que o Trabalho não permite                                                                                                          |

**Os avisos:**

| O problema diz                                                          | O que houve                                                                                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Nada nesta Definição usa …                                              | Sobrou um arquivo, um perfil ou um servidor MCP. É esperado quando você mantém um agente só para os Trabalhos em andamento |
| `…` pode alterar arquivos, e esta atividade não tem `modifiesChange`: … | O agente tem `edit` ou `write`, mas os commits dele não vão para o PR. Se ele mudar o código, o Trabalho para              |
| O limite da atividade, …, passa do total do processo, …                 | O da atividade nunca seria alcançado: o total acaba antes                                                                  |
| O modelo `…` não tem preço no catálogo                                  | O limite de custo não conta o que ele gasta. O de tempo continua valendo                                                   |
| `…` deixa de permitir `mcp:…`, que um Trabalho em andamento usa         | O Trabalho pode parar no próximo passo                                                                                     |

**Não foi possível conferir.** A Factory não conseguiu ler o repositório da Definição ou o de um alvo, e o código de saída é 3. O problema diz por quê: a branch da Definição não existe, a chave do GitHub App não está em `credentials/`, o GitHub não respondeu ou o que você passou é uma tag, e não um commit. Corrija e repita.

## A linha de comando

Tudo se faz pelo comando `factory`, em qualquer pasta. Quase todos servem com o Controlador rodando ou parado. Quando um não serve, a resposta diz o que fazer antes.

### Ver a situação

`factory status` é por onde começar. Diz se o Controlador está rodando, quantas Vagas estão ocupadas, que Configuração e que Definição valem, o que a Factory faz agora e o que espera uma pessoa.

```sh
factory status
```

```text
Release          0.1.0
Controlador      rodando desde 2026-12-30 01:06 UTC
Vagas            0 de 1
Fontes lidas em  2026-12-30 11:03 UTC

INSTALAÇÃO
Configuração  revisão 1
Definição     /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b, desde 2026-12-30 01:06 UTC

ESPERA UMA PESSOA
Nada espera uma pessoa.
```

**O que espera você fica no fim,** porque é ali que o terminal para. «Fontes lidas em» é a hora da última leitura dos Tickets no GitHub.

Quando algo espera você, a linha que resolve ou explica vem logo abaixo, pronta para copiar. Aqui, alguém editou o `config.yaml` e ainda não o aplicou:

```sh
factory status
```

```text
Release          0.1.0
Controlador      rodando desde 2026-12-30 01:06 UTC
Vagas            0 de 1
Fontes lidas em  2026-12-30 11:03 UTC

INSTALAÇÃO
Configuração  revisão 1
Definição     /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b, desde 2026-12-30 01:06 UTC

ESPERA UMA PESSOA
O quê         Situação                          Desde
Configuração  o `config.yaml` não foi aplicado  —
  factory config check
```

Com Trabalhos, a tela diz também os 3 últimos que acabaram, o que está na fila e o que anda:

```sh
factory status
```

```text
Release          0.1.0
Controlador      rodando desde 2026-12-30 01:06 UTC
Vagas            1 de 1
Fontes lidas em  2026-12-30 11:03 UTC

INSTALAÇÃO
Configuração  revisão 1
Definição     /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b, desde 2026-12-30 01:06 UTC

ENCERRADOS
O quê           Desfecho  Fim
ana/loja#39 w1  entregue  2026-12-29 15:00 UTC

NA FILA OU ESPERANDO
O quê           Situação                    Desde
ana/loja#62 w1  na fila: não há Vaga livre  2026-12-30 10:50 UTC

EM ANDAMENTO
O quê           Situação     Desde
ana/loja#60 w1  em execução  2026-12-30 10:48 UTC

ESPERA UMA PESSOA
O quê           Situação                                               Desde
ana/loja#57 w1  espera a revisão do PR #88                             2026-12-30 09:31 UTC
  https://github.com/ana/loja/pull/88
ana/loja#41 w1  a2: A atividade `implement` chegou ao limite de tempo  2026-12-30 10:10 UTC
  factory ticket 'ana/loja#41' a2 resume minutes <n>
```

- **`ana/loja#41 w1`** é o primeiro Trabalho daquele Ticket. Para ver tudo sobre ele: `factory work 'ana/loja#41' w1`.
- **Um Ticket que a Factory recusou** sai também em «Espera uma pessoa», com o motivo e como tentar de novo.
- **Da fila, saem só os 10 primeiros; dos encerrados, os 3 últimos.** `factory work` e `factory work --ended` listam os outros.
- **Se a Factory não consegue ler uma fonte,** uma linha depois da lista, que começa com «Atenção: Fontes», diz o motivo e quando ela tenta de novo; com mais de uma, também qual. Enquanto isso, nenhum Ticket novo dela entra. Passou disso e continua: confira se o App ainda tem acesso ao repositório. `factory ticket` mostra a situação de cada fonte.
- **«Nada espera uma pessoa.» só aparece quando a tela conseguiu ler todos os registros da Factory.** O que ela não leu sai no fim, em linhas que começam com «Atenção»: ali também pode haver algo que espera você.

Uma **Vaga** é o lugar de uma Sandbox. O limite é a soma das `capacity` dos Provedores, no `config.yaml`. Se um Trabalho que não está em andamento ocupa uma, uma tabela diz qual, desde quando e o que falta para soltá-la.

Se uma parte não pôde ser lida, a tela diz qual, no fim, mostra o resto e sai com 3.

As horas saem no fuso de `timeZone`, do `config.yaml`.

### Os comandos

`factory help` lista os assuntos, e `factory help config` mostra os comandos de um deles.

```sh
factory help
```

```text
factory setup       Cria o que falta na pasta da Instalação
factory run         Inicia o Controlador
factory stop        Manda o Controlador parar, guardando o progresso
factory status      Mostra o que espera uma pessoa, o que anda e o que está na fila
factory problem     Mostra o que parou na Factory e como resolver
factory config      Mostra a Configuração vigente; as revisões dela; confere o `config.yaml`, sem aplicar; aplica o `config.yaml`
factory quota       Mostra a cota do GitHub e as janelas fechadas
factory records     Encerra os registros, antes de trocar de Release; reabre os registros
factory definition  Mostra a Definição aplicada; as aplicações; confere um commit, ou a ponta da branch; aplica um commit
factory ticket      Lista os Tickets; com a referência, mostra um; manda um comando a um Ticket. `check` tenta de novo o que parou
factory work        Lista os Trabalhos ativos; os encerrados; mostra um Trabalho; o que os agentes fizeram; grava os commits do Trabalho num arquivo do Git
factory image       Lista as Imagens
factory resource    Lê de novo, no provedor, a situação de uma Sandbox
factory session     Grava a conversa de um agente

Para ver as linhas de um: `factory help config`.
```

**`config`** cuida da Configuração, que é o `config.yaml` depois de aplicado. Cada aplicação cria uma revisão numerada.

```sh
factory help config
```

```text
factory config            Mostra a Configuração vigente
factory config --history  As revisões dela
factory config check      Confere o `config.yaml`, sem aplicar
factory config apply      Aplica o `config.yaml`
```

**`quota`** mostra quanto resta da cota do GitHub e as janelas fechadas, que são as pausas que ele pediu.

**`records`** encerra e reabre os registros. Só serve para [trocar de Release](installation.md#trocar-de-release).

```sh
factory help records
```

```text
factory records close   Encerra os registros, antes de trocar de Release
factory records reopen  Reabre os registros
```

**`definition`** cuida da Definição, o repositório Git em que o time diz como a Factory trabalha. Um commit dele só vale depois de aplicado.

```sh
factory help definition
```

```text
factory definition                          Mostra a Definição aplicada
factory definition --history [--limit <n>]  As aplicações
factory definition check [commit]           Confere um commit, ou a ponta da branch
factory definition apply <commit>           Aplica um commit
```

Aplicar pede duas linhas. A primeira confere a ponta da branch, sem mudar nada, e mostra a segunda pronta para copiar, com o commit inteiro. Nestes exemplos, a Definição está num repositório desta máquina, `/home/ana/factory-definition`.

```sh
factory definition check
```

```text
O commit 11d9e17a08e1c97e22915f6e6640787357b1769b pode ser aplicado.

É a primeira Definição desta Instalação.

Para aplicar: `factory definition apply 11d9e17a08e1c97e22915f6e6640787357b1769b`.
```

```sh
factory definition apply 11d9e17a08e1c97e22915f6e6640787357b1769b
```

```text
Identidade do comando: 1-f6fb8cf1-81a0-4f6b-82ef-91546f018907
Aplicada a Definição /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b. Antes: nenhuma.

É a primeira Definição desta Instalação.
```

Com uma Definição já aplicada, `check` mostra o que mudaria. Em «Vale já», `sim` alcança também o que está em andamento, e `não`, só o que começar depois.

```sh
factory definition check
```

```text
O commit b12928abe897bab15babd484f90b90ebe2d1ab92 pode ser aplicado.

Caminho                    Mudança  Vale já  Antes                Depois
profiles.sonnet.reasoning  mudou    sim      "high"               "medium"
prompts/build.md           mudou    não      conteúdo do arquivo  conteúdo do arquivo

Para aplicar: `factory definition apply b12928abe897bab15babd484f90b90ebe2d1ab92`.
```

Se o commit não serve, a resposta traz cada problema, com o arquivo, a linha, a coluna e como corrigir, e o código é 2. Se não deu para ler um repositório, ela diz por quê, e o código é 3. `check` não confere se a credencial de um perfil existe.

Ela também lê cada alvo no GitHub: se o repositório existe e não está arquivado, se o GitHub App pode escrever nele, se a branch de `base` existe e se o `Dockerfile` do ambiente segue as regras. As duas recusas mais comuns são o App sem acesso ao repositório e a branch que falta:

```text
A Definição /home/ana/factory-definition@5d0c9a7e1f3b48c6a2e7094d81b35fc6e29a7b10 não pode ser aplicada. Nada mudou.

Onde                Problema                                      Como corrigir
factory.yaml:16:17  A Factory não acha o repositório `ana/loja`.  Confira o nome no alvo `app` e instale o GitHub App nele.
factory.yaml:22:11  A branch `main` não existe em `ana/site`.     Crie a branch, ou corrija `base` no alvo `site`.

É a primeira Definição desta Instalação.
```

Para o GitHub, um repositório privado em que o App não está instalado não existe: por isso a primeira diz que não o acha.

Os dois comandos podem levar até dois minutos e usam o [GitHub App](installation.md#o-github-app): a chave dele tem de estar em `credentials/`, e ele, instalado em cada alvo e, se a Definição está no GitHub, também no repositório dela.

`factory definition` mostra a que vale e a última vez que a Factory leu o repositório:

```sh
factory definition
```

```text
APLICADA
Versão         /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b
Aplicada em    2026-12-30 01:06 UTC
Por            ana
Cópia íntegra  sim

FONTE
Fonte             /home/ana/factory-definition
Última tentativa  2026-12-30 01:06 UTC
Última leitura    2026-12-30 01:06 UTC
Commit            b12928abe897bab15babd484f90b90ebe2d1ab92
Problema          nenhum
```

Se a última tentativa falhou, «Problema» diz por quê, com a linha que tenta de novo. Nesta Release, a Factory só lê o repositório com `check` ou `apply`: depois de corrigir a causa, rode essa linha, ou o problema continua na tela.

A Factory guarda uma cópia do que aplicou. Se ela se estraga, «Cópia íntegra» diz `não` e traz a linha que a conserta. Essa linha procura o commit no repositório que a Configuração diz agora: se ele não está lá, volte `definition.repository` antes.

Se o commit não existe mais no repositório, depois de um `push --force`, por exemplo, não há conserto: essa versão tem de sair de uso. Cancele o Trabalho que a usa, com `factory ticket 'ana/loja#41' cancel`, e espere o comentário de cancelamento no Ticket. Aplique outra versão da Definição e ponha a label de novo.

`factory definition --history` lista as 50 últimas aplicações. `--limit` muda esse número, de 1 a 1.000.

**`ticket`** lista os Tickets, mostra um e lhe manda um comando. Quando um Trabalho precisa de você, o Aviso já traz a linha, no Ticket e aqui.

```sh
factory help ticket
```

```text
factory ticket [--source <fonte>]    Lista os Tickets
factory ticket <referência>          Com a referência, mostra um
factory ticket <referência> <texto>  Manda um comando a um Ticket. `check` tenta de novo o que parou

O `<texto>` é um destes:

interrupt                           Interrompe o Trabalho e guarda o que já foi feito
resume                              Continua o Trabalho que foi interrompido
cancel                              Encerra o Trabalho sem entregar. Não dá para desfazer
limit minutes <n>                   Fixa o limite de tempo do Trabalho inteiro, em minutos
limit cost <n>                      Fixa o limite de custo do Trabalho inteiro, em dólares
aN resume [minutes <n>] [cost <n>]  Continua depois do Aviso aN, como a1, e fixa o limite de que ele fala
aN limit minutes <n>                Só fixa o limite de tempo de que o Aviso fala
aN limit cost <n>                   Só fixa o limite de custo de que o Aviso fala
aN discard [código]                 Mostra o que não foi guardado; com o código, aceita a perda
wN discard [código]                 O mesmo, num Trabalho que já terminou, como w1
check                               Tenta de novo, uma vez, o que a Factory deixou de tentar sozinha neste Ticket
```

**Ponha a referência entre aspas:** `'ana/loja#41'`. Sem elas, o zsh com a opção `extendedglob` lê o `#` como parte de um padrão e recusa a linha, com «no matches found». O endereço da issue também serve. `a1` é o número de um Aviso, e `w1`, o de um Trabalho: os dois estão nos comentários da Factory no Ticket.

A lista traz os Tickets com a label e os que têm um Trabalho aberto, e diz quando cada fonte foi lida. Um Ticket recusado traz o motivo.

```sh
factory ticket
```

```text
FONTES
Fonte  Lida em               Problema
loja   2026-12-30 11:03 UTC  —

TICKETS
Ticket       Aberto  Recusas
ana/loja#41  w1      —
ana/loja#62  w1      —
```

Com a referência, a tela mostra o que espera alguém, o que já foi mandado, com o resultado, e o que a Factory ainda tem por escrever no Ticket:

```sh
factory ticket 'ana/loja#41'
```

```text
Título    Somar o frete
Endereço  https://github.com/ana/loja/issues/41
Fonte     loja
Leitura   autorizado, lido em 2026-12-30 11:03 UTC

AVISOS
Aviso  Título                                             Quem resolve          Desde
a1     A atividade `implement` chegou ao limite de tempo  quem cuida do Ticket  2026-12-30 10:10 UTC
  O que houve: Usou 240 de 240 minutos, e US$ 9,80 de US$ 25,00.
  factory ticket 'ana/loja#41' a1 resume minutes <n>
  factory ticket 'ana/loja#41' a1 limit minutes <n>

AVISO A1
  | Na CLI da Instalação, `factory ticket 'ana/loja#41' a1 resume minutes <n>`: aumenta o limite
  | desta atividade e continua. O número é o novo limite total dela, em minutos, maior que 240.
  | Para desistir: retire a label `ready-for-agent`.

TRABALHOS
Trabalho  Desfecho   Fim
w1        em aberto  —
```

O texto de um Aviso, e o que um agente ou o GitHub escreveu, saem depois de uma barra, `|`. Uma linha `factory …` fora dela é sempre da Factory.

Para mandar um comando, ponha-o depois da referência:

```sh
factory ticket 'ana/loja#41' a1 resume minutes 300
```

```text
Identidade do comando: 1-2c8018ac-c6f8-45cf-8386-3af2782cf95c
a1 resolvido: limite de tempo de 240 para 300 minutos. Estado: na fila.
```

A resposta espera até 20 segundos pelo resultado. Se ele demora mais, ela diz o que falta: o comando está registrado, e continua sozinho.

**Aceitar uma perda pede duas linhas.** A primeira não descarta nada: mostra o que se perde e a segunda, com um código, pronta para copiar. Se a lista muda até lá, o código também muda, e a segunda linha só mostra a lista nova.

```sh
factory ticket 'ana/loja#41' a1 discard
```

```text
Identidade do comando: 1-5d0c9a7e-3b48-46a2-9094-d81b35fc6e29
Isto se perde:
- `9f3a1c2` `soma o frete uma vez só`
O Trabalho continua do começo.
Para aceitar, repita com o código 7f3a9c.

  factory ticket 'ana/loja#41' a1 discard 7f3a9c
```

**`problem`** mostra o que parou e a Factory não resolveu sozinha, com o que fazer. É para onde `factory status` manda quando diz que há problemas.

```sh
factory problem
```

```text
Nada parou.
```

Há cinco tabelas possíveis: «Recursos», com o que depende da Lizard; «Agentes sem fim confirmado», com os que a Factory mandou parar há mais de 10 minutos, sem a prova de que pararam; «Tickets e Trabalhos», com o que a Factory não conseguiu fazer por um Ticket, e a linha que a manda tentar de novo; «Registros estragados»; e «Defeitos da Factory». O que fazer com cada mensagem da Lizard está em [Se a Factory pede ajuda com a Lizard](installation.md#se-a-factory-pede-ajuda-com-a-lizard).

**`work`** mostra os Trabalhos: cada vez que a Factory atende um Ticket é um, com o número que ela escreve nele, `w1`, `w2`.

```sh
factory help work
```

```text
factory work                            Lista os Trabalhos ativos
factory work --ended [--limit <n>]      Os encerrados
factory work <trabalho>                 Mostra um Trabalho
factory work <trabalho> --history       O que os agentes fizeram
factory work <trabalho> export <pasta>  Grava os commits do Trabalho num arquivo do Git
```

Um Trabalho se escreve de três jeitos: `'acme/app#41'`, que é o aberto ou, sem ele, o último; `'acme/app#41' w2`; ou o UUID, que vale também quando o banco de Condução não abre. Ponha o Ticket entre aspas: sem elas, alguns terminais leem o `#` de outro jeito.

A tela de um Trabalho diz em que estado ele está, por que espera, o que você pode mandar, quanto já gastou, o que foi feito do código e a linha que mostra o que os agentes fizeram. Se ele espera uma pessoa, o Aviso sai inteiro. O que veio do GitHub sai com a hora da última leitura: «Ticket lido em» e, na linha do PR, «lido em». Exportar os commits está em [O código do Trabalho](#o-código-do-trabalho).

Para saber por que um agente falhou, ponha `--history`. Para cada execução do Trabalho, a tela mostra as atividades, os agentes, os subagentes que eles chamaram e o que entregaram. Cada agente e cada subagente dizem como terminaram, quanto tempo levaram e a linha que exporta a conversa, pronta para copiar, ou por que não há uma. O custo sai por atividade. As tentativas de uma atividade costumam seguir a mesma conversa: a linha se repete, e o arquivo traz todas elas.

```sh
factory work 'acme/app#41' --history
```

O último agente sai no fim da tela, com a conversa dele; os anteriores, acima. Para ver só os de uma atividade, procure pelo nome dela: `factory work 'acme/app#41' --history | grep -A1 '^implement '` mostra cada um numa linha, e embaixo a da conversa. Por que uma atividade está parada ou em espera agora, com a explicação inteira, está em `factory work 'acme/app#41'`.

**`resource`** só tem um comando, que lê de novo a situação de uma Sandbox na Lizard. Não digite a identidade: `factory problem` mostra a linha inteira, pronta para copiar. Com o Controlador parado, a leitura só acontece depois de `factory run`.

```sh
factory help resource
```

```text
factory resource <identidade> verify  Lê de novo, no provedor, a situação de uma Sandbox
```

**`image`** lista as Imagens, de que nascem as Sandboxes: a situação de cada uma, quando foi usada e o nome dela na Lizard. Se uma foi recusada, mostra por quê, com a saída da construção ou a de cada item que falhou.

```sh
factory image
```

```text
Nenhuma Imagem.
```

**`session`** grava num arquivo a conversa de um agente com o modelo, com as ferramentas que ele chamou. O arquivo sai em JSONL: uma linha em JSON para cada mensagem.

```sh
factory help session
```

```text
factory session <identidade> export <arquivo>  Grava a conversa de um agente
```

A pasta do arquivo tem de existir, e a Factory não substitui um que já está lá. Se o nome começa por `-`, ponha `--` antes dele. **A conversa tem o código e tudo o que o agente leu:** só o seu usuário abre o arquivo, e convém olhá-lo antes de o mandar a alguém.

### Quando a linha está errada

A resposta diz o que ela não entendeu e mostra a ajuda daquele assunto. Nada foi feito.

```sh
factory config aply
```

```text
Não entendi `aply`.

factory config            Mostra a Configuração vigente
…
```

### A identidade de um comando

Todo comando que muda algo recebe uma identidade, que sai na primeira linha:

```sh
factory config apply
```

```text
Identidade do comando: 1-f75edec3-f392-4ad0-b6a7-686dac34c0f4
Aplicado. A Configuração vigente é a revisão 2.

Item            Antes  Depois
pollingSeconds  60     120

Para ver a situação: `factory status`.
```

Ela serve para **repetir um comando sem fazer duas vezes o que ele faz.** Com `--id` e a mesma identidade, a Factory reconhece o pedido: se já o fez, só devolve a resposta que deu; se não, faz agora. Sem `--id`, é sempre um comando novo.

### Os códigos de saída

Num script, o código diz como o comando terminou. `echo $?`, logo depois dele, o mostra.

| Código | O que quer dizer                                                         | O que fazer                                           |
| :----: | ------------------------------------------------------------------------ | ----------------------------------------------------- |
|   0    | Deu certo, ou o que você pediu já valia                                  | Nada                                                  |
|   1    | Defeito da Factory, disco cheio ou pasta sem permissão                   | Leia a mensagem                                       |
|   2    | Recusado, ou a linha está errada                                         | Mude algo antes: repetir igual não adianta            |
|   3    | Não deu agora, e nada mudou. Numa consulta, faltou uma parte da resposta | Repita depois                                         |
|   4    | **Resultado desconhecido:** a CLI não sabe se o comando valeu            | Repita com a mesma identidade, como a mensagem mostra |

`factory run` tem os próprios: 0, depois de uma parada pedida; 1, se algo quebrou, e iniciar de novo pode resolver; 2, se ele não pôde partir, e só você resolve.

**O código 4** aparece quando a resposta se perde no caminho: o comando pode ter sido feito ou não. A mensagem traz a linha inteira, já com a identidade. Copie-a e rode-a, quantas vezes precisar: ela não duplica o efeito. Um exemplo:

```sh
factory config apply
```

```text
Identidade do comando: 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018
A CLI não sabe se o comando valeu: o Controlador falhou; a causa está no registro dele. Para repetir sem duplicar o efeito:

  factory config --id 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018 apply
```

```sh
factory config --id 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018 apply
```

```text
Aplicado. A Configuração vigente é a revisão 3.

Item            Antes  Depois
pollingSeconds  120    90

Para ver a situação: `factory status`.

Esta é a resposta do comando 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018, que pode ser de antes. Para dar um comando novo, repita sem `--id`.
```

`setup` e `definition check` não têm identidade. Se um deles sair com 4, repita a mesma linha.

### Quando o Controlador não responde

A mensagem começa por «O Controlador está com a Instalação» e diz que ele não respondeu em 5 s. O código é 3. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele: é o que ele escreve no terminal em que roda ou, com o systemd, `journalctl --user -u factory.service`.

## O código do Trabalho

**A branch do Trabalho é só da Factory.** Ela se chama, na Definição modelo, `factory/41-7c2e1b90`: o número do Ticket e o começo do UUID do Trabalho. O agente não envia nada ao GitHub: quem envia a branch, abre o PR e escreve nele é a Factory. Se alguém muda a branch antes de a Factory terminar de publicar, ela para e avisa no Ticket.

### Exportar os commits

A Factory guarda os commits do Trabalho na Instalação, também depois que ele termina. `export` os grava num arquivo do Git, numa pasta que já existe. Serve com os registros encerrados e com o Controlador parado. Se a linha «Código», na tela do Trabalho, diz «com commits não publicados», algum deles só existe na Instalação.

```sh
factory work 'acme/app#41' export ~/exportados
```

```text
Commits gravados em /home/ana/exportados/7c2e1b90-52d1-4a0e-9a35-0c4f6b1d2e77.bundle.

Commit                                    O que é    Completo
6432911e7a68add8ba5d609b946d5734a403e242  versão     sim
eae5ec76fb1c354ae5667b585d9d9562805fdf5b  progresso  não

O arquivo parte do commit e723c29c5c6e042dc5ffb1a1c9407316b72b063a, que está no repositório. Para trazer os commits a um clone dele:

  git fetch origin
  git fetch --no-prune /home/ana/exportados/7c2e1b90-52d1-4a0e-9a35-0c4f6b1d2e77.bundle 'refs/*:refs/factory-export/*'
```

- **`versão`** é o código que um agente entregou e que passou na conferência, também quando a Factory recusou o resto da entrega. **`progresso`** é o que foi guardado no meio do caminho. **`avulso`** é todo o resto: um commit que o agente refez, o que ficou fora da branch ou uma versão antiga.
- **«Completo: não»** quer dizer que a própria Factory fez um commit para salvar trabalho por terminar, ou que ele é avulso.

Rode as duas linhas do `git` dentro de um clone do repositório. Depois, use os commits pelo número:

```sh
git log 6432911e7a68add8ba5d609b946d5734a403e242
git switch -c minha-branch 6432911e7a68add8ba5d609b946d5734a403e242
```

Para publicar um, envie só ele, com o nome da branch que você quer:

```sh
git push origin 6432911e7a68add8ba5d609b946d5734a403e242:refs/heads/minha-branch
```

- **Olhe o que saiu antes de publicar, e não envie `refs/factory-export` inteiro.** O commit que a Factory faz para salvar trabalho leva tudo o que não é ignorado, e pode ter um `.env`. Um avulso pode ter o que o agente tirou de propósito, como uma credencial. Por isso o arquivo só abre para o seu usuário.
- **«Repository lacks these prerequisite commits»** num clone raso: rode antes `git fetch --unshallow`.
- **«operation not permitted» ao gravar** quase sempre é um disco que não aceita links, como um pendrive. Exporte para uma pasta do disco da máquina e copie de lá.
- **`Ctrl+C` no meio da exportação, ou fechar a janela do terminal,** não deixa nada na pasta. Com o Controlador rodando, quem grava é ele: a linha acaba, e o arquivo aparece mesmo assim.
- **Uma pasta oculta, que começa por `.` e termina em `.tmp`, ao lado do arquivo** é de uma exportação que caiu. Pode apagar.

### Quando a Factory não consegue publicar

Ela tenta de novo sozinha quando o GitHub não responde. Nestes casos, para e avisa no Ticket, com o comando que continua depois:

| O que houve                                             | O que fazer                                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| O GitHub recusou, por uma regra ou por uma permissão    | Ajuste a regra ou a permissão que a mensagem cita                                                                              |
| O GitHub achou uma credencial num commit                | Se é falsa, libere-a no GitHub, ou envie a branch você mesmo. Se é de verdade, troque-a no provedor dela e recomece o Trabalho |
| A mudança altera `.github/workflows/`                   | Dê ao GitHub App a permissão `Workflows` e ligue `changesWorkflows` no alvo, na Definição. Ou envie a branch você mesmo        |
| Já existe uma branch com o nome, ou alguém mudou a dela | Apague ou renomeie a que ocupa o nome, ou desfaça a mudança                                                                    |
| Alguém fechou o PR ou mudou o destino dele              | Desfaça a mudança                                                                                                              |
| Há outro PR com a marca da Factory, ou de outra pessoa  | Siga o Aviso: ele diz qual fechar                                                                                              |
| A Factory perdeu o acesso ao repositório                | Devolva-o ao GitHub App                                                                                                        |
| O último commit é dela mesma, para salvar trabalho      | Não há o que publicar: recomece o Trabalho                                                                                     |

**Para enviar a branch você mesmo:** exporte os commits e use a linha de `git push` acima, com a branch e o commit que o Aviso diz, sem abrir o PR. Depois, dê o comando do Aviso: a Factory acha a branch no lugar e abre o PR.
