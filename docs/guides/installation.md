# Guia de instalação

Para quem instala a Factory e cuida dela numa máquina. Os comandos do dia a dia estão no [guia de uso](usage.md).

A **Factory** transforma Tickets, que são issues do GitHub, em PRs. Ela roda na sua máquina, os agentes escrevem o código, e uma pessoa revisa e faz o merge.

| Palavra         | O que é                                                                             |
| --------------- | ----------------------------------------------------------------------------------- |
| **Release**     | Uma versão da Factory, num arquivo `.tar.gz`                                        |
| **Instalação**  | A pasta com a Release, a configuração, as credenciais e os registros                |
| **Controlador** | O processo da Factory, que fica rodando                                             |
| **Registros**   | Os bancos em que a Factory guarda o que fez e o que falta                           |
| **Alvo**        | Um repositório do GitHub em que a Factory trabalha                                  |
| **Definição**   | O repositório Git em que o time diz como a Factory trabalha: agentes, passos, alvos |
| **Sandbox**     | Uma máquina isolada, na Lizard, em que rodam os comandos dos agentes                |
| **Provedor**    | A conta da Lizard em que a Factory cria as Sandboxes, como está no `config.yaml`    |
| **Vaga**        | O lugar de uma Sandbox. Nesta Release há uma só: um Trabalho por vez tem um agente  |
| **Trabalho**    | O que a Factory faz por um Ticket, do começo ao PR                                  |
| **Execução**    | A parte da Factory que roda os agentes. Aparece nas mensagens                       |

**Na primeira vez, siga esta ordem:** [o que a máquina precisa ter](#o-que-a-máquina-precisa-ter), [baixar e extrair](#baixar-e-extrair), [pôr `factory` no `PATH`](#pôr-factory-no-path), [as pastas](#as-pastas), [o GitHub App](#o-github-app), [a conta da Lizard](#a-conta-da-lizard), [o login da Anthropic](#o-login-da-anthropic), [o `config.yaml`](#o-configyaml), [aplicar e iniciar](#aplicar-iniciar-e-parar), [o ambiente de cada alvo](#o-ambiente-de-cada-alvo) e [a Definição](usage.md#escrever-a-definição). Por último, se quiser, [o systemd](#deixar-rodando-com-o-systemd).

Nos exemplos, a pessoa se chama `ana`, e a Instalação fica em `/home/ana/factory`. Rode tudo com o usuário que vai rodar a Factory, sem `sudo`, menos onde o comando o traz.

## O que a máquina precisa ter

| Requisito                                         | Como conferir                                     | O que esperar                     |
| ------------------------------------------------- | ------------------------------------------------- | --------------------------------- |
| Linux x86_64                                      | `uname -sm`                                       | `Linux x86_64`                    |
| Node 26, a partir do 26.15.1                      | `node --version`                                  | De `v26.15.1` até antes de `v27`  |
| Git 2.47 ou posterior                             | `git --version`                                   | `git version 2.47` ou maior       |
| `flock`, do pacote `util-linux`                   | `flock --version`                                 | Uma linha com a versão            |
| `bubblewrap`, com namespaces de usuário liberados | `bwrap --ro-bind / / --unshare-all true; echo $?` | `0`, sem nenhuma mensagem de erro |

- **Node:** está em <https://nodejs.org/en/download>. A Factory usa o que estiver no `PATH`.
- **Git:** o Debian 13 e o Ubuntu 26.04 já trazem um que serve. O Debian 12 e o Ubuntu 24.04 trazem um mais antigo: instale outro, como diz o [site do Git](https://git-scm.com/downloads/linux).
- **`bubblewrap`:** isola os agentes do resto da máquina. Sem ele, a Factory não inicia.
- **systemd:** não é obrigatório. Serve para [deixar a Factory rodando](#deixar-rodando-com-o-systemd).

**No Ubuntu, libere os namespaces de usuário.** O sistema os bloqueia, e o `bwrap` falha. Os dois comandos abaixo liberam agora e depois de cada reboot. Eles tiram essa proteção da máquina inteira, e não só para a Factory.

```sh
echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-factory.conf
sudo sysctl --system
```

Depois, o comando do `bwrap`, na tabela, tem de responder `0`.

## Baixar e extrair

As Releases ficam em <https://github.com/Sanmoo/shopfloor/releases>. Os comandos trazem o número da 0.1.0: se você baixar outra, troque-o em todos.

1. Crie a pasta da Instalação, que só o seu usuário abre. O caminho inteiro dela tem de ser curto: a Factory recusa um de mais de 87 bytes.

   ```sh
   mkdir -m 700 ~/factory
   cd ~/factory
   ```

2. Baixe para essa pasta os dois arquivos da Release: o `.tar.gz` e o `.sha256`.

   ```sh
   curl -fLO https://github.com/Sanmoo/shopfloor/releases/download/v0.1.0/factory-0.1.0.tar.gz
   curl -fLO https://github.com/Sanmoo/shopfloor/releases/download/v0.1.0/factory-0.1.0.tar.gz.sha256
   ```

3. Confira o arquivo. Se a resposta não for esta, apague os dois e baixe de novo. É a única conferência: a Factory não confere o que foi extraído.

   ```sh
   sha256sum -c factory-0.1.0.tar.gz.sha256
   ```

   ```text
   factory-0.1.0.tar.gz: OK
   ```

4. Extraia. Isto cria `releases/0.1.0/` e não escreve nada na tela.

   ```sh
   tar -xzf factory-0.1.0.tar.gz
   ```

5. **Só para quem usa a assinatura da Anthropic:** instale o Claude Code, com a Factory parada. Ele não vem na Release, por causa da licença dele, e ocupa cerca de 330 MB. Cada Release nova pede o comando de novo.

   ```sh
   (cd releases/0.1.0 && npm ci --omit=dev)
   ```

   Sem ele, a Factory recusa uma Definição que usa a assinatura da Anthropic, e não parte com uma assim já aplicada. A mensagem traz este comando.

   Se ele falha no meio, por exemplo sem rede, nenhum comando `factory` funciona até ele terminar: rode-o de novo, ou extraia a Release outra vez.

6. Escolha esta Release como a que está em uso. É o que o link `factory` diz.

   ```sh
   ln -sfn releases/0.1.0/factory.mjs factory
   ```

## Pôr `factory` no `PATH`

Com isto, `factory` funciona em qualquer pasta. O comando acha a Instalação pelo lugar em que a Release está, e o link não muda isso.

1. Crie o link numa pasta do `PATH`.

   ```sh
   mkdir -p ~/.local/bin
   ln -s ~/factory/factory ~/.local/bin/factory
   ```

2. Confira.

   ```sh
   factory --version
   ```

   ```text
   0.1.0
   ```

   Se o terminal diz que não achou o comando, `~/.local/bin` não está no `PATH`. Ponha esta linha no fim do `~/.bashrc` ou do `~/.zshrc` e abra outro terminal: `export PATH="$HOME/.local/bin:$PATH"`.

## As pastas

Crie o que falta na pasta da Instalação. Repetir este comando não apaga nem muda o que já existe.

```sh
factory setup
```

```text
Criado em `/home/ana/factory`: credentials, config.yaml.
Preencha `config.yaml` e rode `factory config check`.
```

| Em `~/factory/` | O que é                                                                 | Quem mexe    |
| --------------- | ----------------------------------------------------------------------- | ------------ |
| `config.yaml`   | A configuração da Instalação                                            | Você         |
| `credentials/`  | Um arquivo para cada credencial                                         | Você         |
| `releases/`     | Cada Release extraída                                                   | Você         |
| `factory`       | O link para a Release em uso                                            | Você         |
| `records/`      | Os registros. Nasce no primeiro `factory config apply` ou `factory run` | Só a Factory |
| `archive/`      | Os registros das Releases anteriores. Nasce na primeira troca           | Só a Factory |
| `run/`          | O que os processos da Factory usam para se achar                        | Só a Factory |

Cada credencial é um arquivo comum de `credentials/`, e não um link. Tem de ser do usuário que roda a Factory, com permissão `600`: ninguém mais o lê. A exceção é [o login da Anthropic](#o-login-da-anthropic), que é uma pasta, com permissão `700`.

## O `config.yaml`

`factory setup` deixa em branco o que só você sabe. Antes de preencher, siga [O GitHub App](#o-github-app) e [A conta da Lizard](#a-conta-da-lizard): é de lá que vem quase tudo.

`version`, `definition.apply` e, em `sandboxProviders`, `name`, `type` e `capacity` já vêm preenchidos. Não os mude, menos o `name`, se quiser. Faltam estes:

| Campo obrigatório             | De onde vem                                                                                                                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `definition.repository`       | O repositório da Definição, que você cria: um repositório do GitHub, como `dono/nome`, na mesma conta do App, ou o caminho absoluto de um repositório Git desta máquina. O repositório pode estar vazio até você [escrever a Definição](usage.md#escrever-a-definição) |
| `definition.branch`           | A branch desse repositório que vale. Quase sempre `main`                                                                                                                                                                                                               |
| `githubApp.id`                | O «App ID», do passo 5 de [O GitHub App](#o-github-app)                                                                                                                                                                                                                |
| `githubApp.privateKey`        | O nome do arquivo em `credentials/`, do passo 7 de [O GitHub App](#o-github-app)                                                                                                                                                                                       |
| `sandboxProviders[0].key`     | O nome do arquivo em `credentials/`, do passo 5 de [A conta da Lizard](#a-conta-da-lizard)                                                                                                                                                                             |
| `sandboxProviders[0].project` | O identificador do projeto, do passo 4 de [A conta da Lizard](#a-conta-da-lizard)                                                                                                                                                                                      |

Um exemplo inteiro. Troque os valores pelos seus:

```yaml
version: 1
definition:
  repository: acme/factory-definition # ou o caminho absoluto de um repositório Git local
  branch: main
  apply: explicit # o time confirma cada versão da Definição
githubApp:
  id: 123456 # o número do GitHub App
  privateKey: github-app.pem # um arquivo de credentials/, só o nome
sandboxProviders: # a ordem conta
  - name: main
    type: lizard
    capacity: 1 # quantas Sandboxes ao mesmo tempo; nesta Release, a soma é 1
    key: lizard-key # um arquivo de credentials/, só o nome
    project: prj_123
    region: us-east-1 # opcional
    size: small # opcional: small, medium, large ou big
# opcionais, com o valor que vale quando faltam
pollingSeconds: 60 # de quanto em quanto tempo ler o GitHub: 60 a 900
piRetries: 5 # novas tentativas quando o modelo falha: 0 a 10
simultaneousDelegations: 4 # subagentes ao mesmo tempo: 1 a 16
timeZone: UTC # o fuso das telas, como America/Sao_Paulo ou -03:00
```

- **Nunca escreva uma credencial aqui.** O arquivo só cita o nome dela em `credentials/`.
- **`region` e `size`** são os da Lizard: <https://lizard.build/docs/platform/limits/> traz o tamanho e o preço de cada um. Sem eles, valem os do exemplo.
- **Editar o arquivo não muda nada** até você aplicar.

## Aplicar, iniciar e parar

1. Confira o arquivo. Este comando não grava nada.

   ```sh
   factory config check
   ```

   ```text
   O `config.yaml` pode ser aplicado. Para criar os registros: `factory config apply`.
   ```

   Se há problemas, a resposta traz uma linha para cada um, com o campo e como corrigir. Ela confere a forma do arquivo: não abre as credenciais nem pergunta ao GitHub ou à Lizard se os valores existem.

2. Aplique. Na primeira vez, isto cria os registros. A resposta lista cada valor que mudou.

   ```sh
   factory config apply
   ```

   ```text
   Identidade do comando: 1-846c1d19-a9cd-43eb-9712-a19ae2706df6
   Aplicado. A Configuração vigente é a revisão 1.

   Item                          Antes  Depois
   definition.apply              —      explicit
   …
   Para ver a situação: `factory status`.
   ```

3. Inicie o Controlador. Ele ocupa o terminal até parar. Está pronto quando a linha `controller-started` aparece.

   ```sh
   factory run
   ```

   ```text
   {"code":"controller-starting","at":"2026-12-29T22:27:56.717Z","module":"assembly"}
   {"code":"controller-started","at":"2026-12-29T22:27:56.763Z","module":"assembly"}
   ```

   Essas linhas são o **registro do Controlador**, que algumas mensagens mandam ler. Não são os registros de `records/`. Se ele não pode partir, diz por quê e sai.

4. Em outro terminal, veja a situação. O [guia de uso](usage.md#ver-a-situação) explica a tela. Numa Instalação nova, ela diz que não há Definição aplicada: siga [Escrever a Definição](usage.md#escrever-a-definição).

   ```sh
   factory status
   ```

5. Pare. O Controlador sai quando o progresso está guardado e nada mais roda. Enquanto ele não sai, `factory status` mostra o que falta. `Ctrl+C` no terminal dele faz o mesmo pedido.

   ```sh
   factory stop
   ```

   ```text
   Identidade do comando: 1-7c1a5333-909a-4791-aa7c-8e47a88bed52
   A parada começou. O Controlador sai quando nada mais estiver rodando e o progresso estiver guardado.
   Veja o que falta: `factory status`.
   ```

**Para mudar a configuração depois,** edite o `config.yaml` e repita os passos 1 e 2. O Controlador pode estar rodando.

## Deixar rodando com o systemd

Com o systemd, a Factory roda sem um terminal aberto e volta depois de um reboot. Se ela está rodando num terminal, pare-a antes.

1. Veja em que pasta está o Node. Ela entra no `PATH` do passo 2.

   ```sh
   dirname "$(node -p process.execPath)"
   ```

   ```text
   /home/ana/node/bin
   ```

2. Crie a pasta das units, que são os arquivos que descrevem os serviços do systemd, e, nela, o arquivo `factory.service`.

   ```sh
   mkdir -p ~/.config/systemd/user
   ```

   Este é o conteúdo de `~/.config/systemd/user/factory.service`. Troque `/home/ana/factory`, que aparece três vezes, e `/home/ana/node/bin`:

   ```ini
   [Unit]
   Description=Factory (/home/ana/factory)
   StartLimitIntervalSec=3600
   StartLimitBurst=5
   [Service]
   Type=exec
   WorkingDirectory=/home/ana/factory
   Environment=PATH=/home/ana/node/bin:/usr/local/bin:/usr/bin:/bin
   ExecStart=/home/ana/factory/factory run
   Restart=on-failure
   RestartSec=5
   RestartPreventExitStatus=2
   KillMode=mixed
   TimeoutStartSec=300
   TimeoutStopSec=120
   UMask=0077
   NoNewPrivileges=yes
   [Install]
   WantedBy=default.target
   ```

3. Faça o systemd ler o arquivo.

   ```sh
   systemctl --user daemon-reload
   ```

4. Inicie agora e a cada partida da máquina.

   ```sh
   systemctl --user enable --now factory.service
   ```

5. Deixe os serviços do seu usuário rodarem sem ele estar conectado. Sem isto, a Factory para no logout e não volta depois de um reboot.

   ```sh
   loginctl enable-linger
   ```

6. Confira. `factory status` tem de dizer que o Controlador está rodando.

   ```sh
   factory status
   ```

Daí em diante:

- **O registro do Controlador** sai com `journalctl --user -u factory.service`.
- **Parar:** `factory stop`, ou `systemctl --user stop factory.service`. O segundo espera 120 s e então mata o processo: se há uma Sandbox ligada, ela segue ligada e cobrada. Prefira o primeiro. A partida seguinte confere o que ficou pela metade.
- **Iniciar de novo:** `systemctl --user start factory.service`.
- **Depois de uma falha,** o systemd inicia a Factory de novo sozinho, até cinco partidas em uma hora. Daí, corrija a causa e rode `systemctl --user reset-failed factory.service` antes de iniciar. Uma recusa da própria Factory, que só você resolve, não é repetida.
- **Trocar o Node de lugar** pede trocar o `PATH` da unit e repetir o passo 3.

## Trocar de Release

**Até a 1.0, uma Release nova não lê os registros da anterior.** Eles são encerrados, vão para `archive/`, e a Release nova começa outros. O `config.yaml` e as credenciais ficam. O exemplo vai da 0.1.0 para a 0.2.0.

**Quem monta a própria Release, a partir da `main`, encerra os registros antes de atualizar o código,** com os passos 1 e 2, e dá à nova outro número: a Factory só guarda os registros encerrados quando a versão muda. Se o código já mudou e a versão não, `factory run` e `factory records close` dizem que um banco de `records/` «não abre: o arquivo não existe». Nada se estragou: volte ao código antigo e encerre com ele.

1. Pare o Controlador e espere que ele saia: `factory status` tem de dizer «parado».

   ```sh
   factory stop
   ```

   ```sh
   factory status
   ```

   ```text
   Release          0.1.0
   Controlador      parado desde 2026-12-30 09:12 UTC
   …

   O Controlador está parado. Isto é o que estava gravado.
   ```

2. Encerre os registros, ainda com a Release antiga. Se algo falta, a resposta diz o quê, e nada muda: inicie de novo, resolva e repita desde o passo 1. Se falta confirmar algo num repositório que não existe mais, ou de onde o App saiu, tire a fonte dele da Definição, e aplique-a.

   ```sh
   factory records close
   ```

   ```text
   Identidade do comando: 1-786b9933-894c-461e-9b23-853a58cdf3c1
   Os registros estão encerrados. O Controlador não parte mais com eles.
   ```

3. Baixe a Release nova para a pasta da Instalação, como em [Baixar e extrair](#baixar-e-extrair). Confira, extraia e aponte o link para ela. Se você usa a assinatura da Anthropic, instale também o Claude Code, como no passo 5 de lá.

   ```sh
   cd ~/factory
   sha256sum -c factory-0.2.0.tar.gz.sha256
   tar -xzf factory-0.2.0.tar.gz
   ln -sfn releases/0.2.0/factory.mjs factory
   ```

4. Veja se ela aceita o `config.yaml`. Se não aceita, corrija o que a resposta diz.

   ```sh
   factory config check
   ```

   ```text
   O `config.yaml` serve a esta Release. Para partir: `factory run`.
   ```

   **Até aqui, dá para desistir.** Volte o link e reabra os registros:

   ```sh
   ln -sfn releases/0.1.0/factory.mjs factory
   factory records reopen
   ```

   ```text
   Identidade do comando: 1-66457969-0911-419c-a626-f39d41bee559
   Os registros foram reabertos. Para continuar: `factory run`.
   ```

5. Inicie. Este é o passo que guarda os registros antigos. Com o systemd, use `systemctl --user start factory.service`.

   ```sh
   factory run
   ```

6. Em outro terminal, aplique a configuração e, depois, a Definição, com `factory definition check` e a linha que ele mostra. Os registros são novos e ainda não têm nenhuma das duas.

   ```sh
   factory config apply
   ```

Uma issue que a Factory já atendeu antes da troca não entra outra vez. Para pedir mais, abra outra.

## O GitHub App

A Factory age no GitHub como um App seu, e não como uma pessoa. O App tem de ser **privado:** assim, só pode ser instalado na conta dona dele. Por isso, crie-o na conta, de pessoa ou de organização, que é dona dos alvos. Os nomes dos botões são os do site em dezembro de 2026.

1. Abra as configurações da conta: a sua foto › **Settings** ou, para uma organização, **Your organizations** › **Settings**, ao lado dela. Siga para **Developer settings** › **GitHub Apps** › **New GitHub App**.
2. Preencha o nome, que é único no GitHub inteiro, e «Homepage URL», que pode ser o endereço da conta. Em «Webhook», desmarque **Active**: a Factory pergunta ao GitHub, e não recebe avisos dele.
3. Em «Permissions», dê estas e nenhuma outra:

   | Permissão de repositório | Nível                                                                                                           |
   | ------------------------ | --------------------------------------------------------------------------------------------------------------- |
   | Metadata                 | Read-only                                                                                                       |
   | Contents                 | Read & write                                                                                                    |
   | Issues                   | Read & write                                                                                                    |
   | Pull requests            | Read & write                                                                                                    |
   | Workflows                | Read & write, **só** se você quer que a Factory altere `.github/workflows/` em algum alvo. Vale para todos eles |

   Sem Workflows, o GitHub recusa o envio de um commit que altera um workflow.

4. Em «Where can this GitHub App be installed?», marque **Only on this account**. Clique em **Create GitHub App**.
5. Na página do App, copie o **App ID**, que é só número. Ele é o `githubApp.id`. Não é o «Client ID».
6. No menu da esquerda, abra **Credentials** › **Key pairs** e clique em **New key**. O navegador baixa um arquivo `.pem`, que é a chave do App.
7. Guarde a chave na Instalação e apague a cópia baixada. Troque o nome do arquivo de origem pelo seu. `github-app.pem` é o `githubApp.privateKey`.

   ```sh
   install -m 600 ~/Downloads/meu-app.private-key.pem ~/factory/credentials/github-app.pem
   rm ~/Downloads/meu-app.private-key.pem
   ```

8. Instale o App: no menu da esquerda, **Install App** › **Install**, ao lado da conta. Marque **Only select repositories** e escolha os alvos. Se a Definição está no GitHub, escolha também o repositório dela. Só vale depois de clicar em **Install**, no fim da página.

Para acrescentar um repositório depois: nas configurações da conta, **Applications** › **Installed GitHub Apps** ou, numa organização, **GitHub Apps**. Clique em **Configure**, ao lado do App, escolha o repositório em «Repository access» e clique em **Save**.

### A push protection, em cada alvo

Ligue-a em todos os que a têm. **É ela que impede uma credencial escrita num commit de chegar ao GitHub:** a Factory não procura credenciais nos commits, nem confere se a proteção está ligada.

No repositório: **Settings** › **Advanced Security**. Em «Secret Protection», clique em **Enable**; dentro dela, em «Push protection», também.

- Num repositório privado de uma organização, ela é paga e pede o plano Team ou Enterprise.
- Num repositório privado de uma conta de pessoa, ela não existe: nada impede uma credencial de chegar ao GitHub.
- Ela só reconhece os formatos de credencial que o GitHub lista. Uma senha comum passa.

## A conta da Lizard

A Lizard fornece as Sandboxes. Os passos usam o programa dela, `lizard`, e são os da [documentação](https://lizard.build/docs/) em dezembro de 2026.

**A máquina tem de alcançar a Lizard sem proxy.** Um proxy dado ao Node por variável de ambiente, como `HTTPS_PROXY`, não vale para ela.

1. Instale o programa e entre na conta, ou crie uma. O segundo comando abre o navegador. Se ele oferecer o teste do Pro, recuse: em 7 dias, o teste vira plano pago sozinho.

   ```sh
   npm install -g @lizard-build/cli
   lizard login
   ```

2. Em <https://lizard.build>, abra **Settings** › **Billing** e comece um plano pago. O menor é o Pro. Numa conta nova, ele começa por um teste de 7 dias, que não basta: apaga cada Sandbox depois de uma hora. Encerre-o com `lizard billing start-now`, que cobra o primeiro mês na hora. **O plano se renova todo mês, e o uso acima do incluído é cobrado à parte.**
3. Crie um projeto só para esta Instalação.

   ```sh
   lizard project create factory
   ```

4. Copie o `id` dele, que é o `project` do `config.yaml`. Não é o `name` nem o `slug`.

   ```sh
   lizard project list --json
   ```

5. Crie uma chave que só alcança esse projeto. Ela começa por `liz_` e aparece uma vez só: copie-a.

   ```sh
   lizard keys create factory --project factory
   ```

   Grave-a sozinha num arquivo. O comando espera você colar a chave e apertar Enter. Ela não aparece na tela nem fica no histórico do terminal. `lizard-key` é o `key` do `config.yaml`.

   ```sh
   read -rs chave
   (umask 077; printf %s "$chave" > ~/factory/credentials/lizard-key); unset chave
   ```

6. No `config.yaml`, preencha o Provedor, que é um item de `sandboxProviders`. Depois, [confira e aplique](#aplicar-iniciar-e-parar).

   | Campo      | O que pôr                                                                              |
   | ---------- | -------------------------------------------------------------------------------------- |
   | `name`     | Um nome seu para este Provedor. É o que aparece nas mensagens                          |
   | `type`     | `lizard`                                                                               |
   | `capacity` | Quantas Sandboxes ele pode ter ao mesmo tempo. A soma dos Provedores é 1 nesta Release |
   | `key`      | O nome do arquivo do passo 5, sem a pasta: `lizard-key`                                |
   | `project`  | O `id` do passo 4                                                                      |
   | `region`   | Onde as Sandboxes rodam. Sem ele, `us-east-1`                                          |
   | `size`     | O tamanho de cada Sandbox: `small`, `medium`, `large` ou `big`. Sem ele, `small`       |

### Trocar ou tirar um Provedor

`capacity`, `key` e `size` podem mudar a qualquer hora. A chave nova tem de ser do mesmo projeto: para usar outro, troque o Provedor, como abaixo. Já `name`, `type`, `project` e `region` não mudam com uma Sandbox ou uma Vaga em uso, nem o Provedor sai do arquivo. `factory config apply` recusa: «O Provedor `main` ainda tem Sandbox ou Vaga em uso, e não pode sair.» Sem isso, a Factory perderia o caminho até a Sandbox, e ela continuaria rodando e sendo cobrada. Para trocar um Provedor em uso:

1. Mude a `capacity` dele para 0, acrescente o novo com `capacity: 1` e aplique. O Trabalho que já começou continua no antigo, e o seguinte vai para o novo. Se o novo é de outro projeto, grave a chave dele em outro arquivo, como `lizard-key-2`, e ponha esse nome no `key` dele. **Guarde a antiga até o passo 3:** é com ela que a Factory encerra a última Sandbox.
2. Espere a última Sandbox do antigo acabar.
3. Tire o antigo do arquivo e aplique de novo.

### Se a Factory pede ajuda com a Lizard

`factory problem` mostra o que ela não resolveu sozinha. Corrigida a causa, o aviso some sozinho.

| Mensagem                                                                            | O que quer dizer                                                  | O que fazer                                                                                                                          |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| O arquivo da chave do Provedor … falta ou não é privado.                            | O arquivo não está em `credentials/`, ou outro usuário pode lê-lo | Grave-o de novo, como no passo 5, ou rode `chmod 600` nele                                                                           |
| O Provedor … recusou a chave.                                                       | A chave foi apagada ou não vale mais                              | Crie outra no mesmo projeto e troque o arquivo, como no passo 5                                                                      |
| A chave do Provedor … é de outra conta.                                             | Ela não alcança o projeto em que as Sandboxes estão               | Volte à chave do projeto que está no `config.yaml`                                                                                   |
| O Provedor … recusa criar Sandboxes, por cota, crédito ou armazenamento.            | A conta chegou a um limite, ou falta pagamento                    | Veja o plano, o crédito e o armazenamento no painel da Lizard. Se falta espaço, apague [o que sobrou na conta](#o-que-fica-na-conta) |
| O Provedor … recusa construir imagens, por cota, crédito ou armazenamento.          | O mesmo                                                           | O mesmo                                                                                                                              |
| O Provedor … não responde.                                                          | A Lizard está fora do ar, ou esta máquina não a alcança           | Veja se ela está no ar e se esta máquina tem rede                                                                                    |
| Uma Sandbox que ninguém mais usa pode continuar ligada, com custo, e segura a Vaga. | A Factory mandou encerrá-la e não tem a prova de que ela parou    | Ache-a no painel da Lizard, encerre-a e peça nova verificação                                                                        |
| Uma Sandbox pode ter sido criada sem a Factory saber. Se existe, tem custo.         | A Lizard não respondeu ao pedido de criação                       | Procure-a no painel da Lizard. Se existir, encerre-a. Depois, peça nova verificação                                                  |
| A Factory não consegue ler a situação de uma Sandbox.                               | Ela pode estar bem, e **pode haver trabalho nela**                | **Não a encerre.** Veja se a Lizard está no ar. A Factory confere de novo sozinha                                                    |

Não é preciso reiniciar nada. Corrigida a chave ou a cota, a Factory percebe em cerca de um minuto. Se a Lizard ficou fora do ar, a consulta seguinte pode levar até 30 minutos: pedir nova verificação a adianta.

- **Para achar a Sandbox no painel,** procure a que tem, na etiqueta `resource`, a identidade que `factory problem` mostra. Não encerre outra.
- **Para pedir nova verificação,** copie a linha `factory resource … verify`, que `factory problem` mostra junto da mensagem. Ela só lê a Lizard, na hora, sem esperar a próxima consulta. Com o Controlador parado, a leitura só acontece depois de `factory run`.

### Se a parada demora

`factory stop` espera toda Sandbox parar e todo agente terminar. Não há prazo: a Factory não sai com uma Sandbox que ainda pode agir. `factory status` diz o que falta:

| O que aparece                                            | O que falta                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| Execução ainda usa a Sandbox.                            | O agente terminar o que está no meio                         |
| O progresso ainda não está guardado.                     | A Factory guardar os commits do Trabalho                     |
| O provedor não confirmou se a Sandbox foi criada.        | A Lizard responder. Siga a coluna «O que fazer»              |
| O provedor não confirmou o fim da Sandbox.               | O mesmo                                                      |
| Um processo de agente ainda pode usar credenciais.       | O processo do agente terminar                                |
| O processo do agente ainda não terminou.                 | O mesmo. Se demorar, encerre-o na máquina                    |
| Uma ferramenta da Factory ainda não respondeu.           | A ferramenta que o agente chamou responder                   |
| A Sandbox está sendo criada.                             | Nada a fazer: leva poucos minutos                            |
| A imagem está sendo construída.                          | O mesmo                                                      |
| A imagem está sendo verificada.                          | O mesmo                                                      |
| O provedor não respondeu.                                | Siga [a tabela acima](#se-a-factory-pede-ajuda-com-a-lizard) |
| O arquivo da chave do Provedor … falta ou não é privado. | O mesmo                                                      |
| O Provedor … recusou a chave.                            | O mesmo                                                      |
| A chave do Provedor … é de outra conta.                  | O mesmo                                                      |

`factory records close` mostra as mesmas linhas, e mais «Um Trabalho ainda a ocupa.», de uma Vaga que não foi devolvida, e «O Trabalho não terminou.», com o que fazer. Ali, o Controlador está parado: inicie-o de novo para que ele termine o que falta.

**Antes de desligar a máquina, rode `factory stop` e espere `factory status` dizer «parado».** Quem encerra as Sandboxes é só a Factory: se ela é morta à força, uma que esteja ligada segue assim, e cobrada, até a partida seguinte.

**Não feche a conta nem apague o projeto na Lizard com uma Sandbox em uso.** Sem eles, a prova de que ela parou nunca vem, e a parada nunca termina. Aqui, e só aqui, force a saída:

1. Com o systemd, rode `systemctl --user stop factory.service`, que mata o processo depois de 120 s. Sem ele, feche o terminal em que a Factory roda.
2. Siga [Começar uma Instalação nova](#começar-uma-instalação-nova). Antes do passo 8 de lá, ponha no `config.yaml` novo um projeto e uma chave que existam.

### O que fica na conta

A Factory encerra cada Sandbox que cria. Duas coisas podem ficar, e só você as apaga, no painel da Lizard:

- **As Imagens antigas.** `factory image` mostra cada Imagem, se está em uso e o nome dela na Lizard. Numa tabela à parte, «Podem ser apagadas na Lizard», estão as que sobraram de uma construção interrompida. Uma Imagem apagada por engano é construída de novo quando fizer falta.
- **Uma Sandbox parada.** A Factory pede uma vez que a Lizard a apague, e não insiste. Se ela sobrou, já não roda nem segura nada.

**De vez em quando, com a Factory parada, abra o projeto no painel da Lizard.** Se a linha «Vagas» de `factory status` começa com 0 e há uma Sandbox ligada, encerre-a: ela só gasta. É raro, mas a Lizard pode criar uma Sandbox que a Factory não vê, e nenhuma tela avisa.

## O ambiente de cada alvo

Os comandos dos agentes rodam numa Sandbox, e quem diz o que há dentro dela é um `Dockerfile` seu, um para cada alvo: o sistema, o `git`, a linguagem e as ferramentas do projeto. Com ele, a Factory constrói na Lizard uma **Imagem**, que é de onde nasce cada Sandbox do alvo.

`factory definition check` recusa um alvo sem o `Dockerfile`. Você pode conferi-lo antes, na sua máquina. Para isso, ela precisa do Docker.

### Escrever e conferir o `Dockerfile`

1. No repositório do alvo, crie `.factory/Dockerfile`. Este serve como está para um projeto em Node:

   ```dockerfile
   # O ambiente em que a Factory trabalha neste repositório. Não é um Dockerfile de produção.
   # O Debian 13 traz o git 2.47, que a Factory aceita.
   FROM debian:trixie-slim

   # O que a Factory precisa: bash e git. docker.io e docker-cli são para testes que sobem containers.
   RUN apt-get update \
    && apt-get install -y --no-install-recommends \
         bash ca-certificates curl docker-cli docker.io git xz-utils \
    && rm -rf /var/lib/apt/lists/*

   # O que o projeto precisa, na versão dele. Exemplo com Node; troque pelo que o seu usa.
   ENV NODE_VERSION=24.15.0
   RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
     | tar -xJ --no-same-owner -C /usr/local --strip-components=1
   ```

2. Troque a última parte pelo que o seu projeto usa, seguindo [As regras do `Dockerfile`](#as-regras-do-dockerfile).
3. Construa a imagem, na pasta do repositório.

   ```sh
   docker build --platform linux/amd64 -t ambiente .factory
   ```

4. Confira a imagem com o mesmo programa que a Factory usa, que vem na Release. No fim da linha, troque `root` se o seu `Dockerfile` tem um `USER`: ponha o que está nele.

   ```sh
   docker run --rm --privileged --user root \
     -v ~/factory/releases/0.1.0/sandbox-program/linux-amd64/factory-sandbox:/factory-sandbox:ro \
     --entrypoint /factory-sandbox ambiente verify --user root
   ```

   ```text
   tmp: atendido
   docker: atendido
   shell: atendido
   bash: atendido
   git: atendido
   ```

   Cada linha é um item de [O que a imagem precisa ter](#o-que-a-imagem-precisa-ter). Se um item não diz `atendido`, a resposta traz o que foi exigido e o que foi encontrado: corrija o `Dockerfile` e volte ao passo 3. A conferência não é garantia: a Lizard pode diferir da sua máquina.

5. Leve a pasta `.factory/` para a branch em que os PRs do alvo entram. A Factory lê o que está no GitHub, e não a sua cópia.

**Se vários alvos usam o mesmo ambiente,** ele pode ficar num lugar só: a pasta `environments/<nome>/` da Definição, com o `Dockerfile` dentro. Na Definição, cada alvo diz qual dos dois usa: `environment: { from: target }` é o do repositório dele, e `environment: { from: definition, name: <nome> }`, o dessa pasta.

**Você não constrói nada na Lizard.** A Factory constrói a Imagem no primeiro Ticket que precisa dela, o que leva alguns minutos e ocupa a Vaga dele. Os Tickets seguintes usam a mesma, também os de outro alvo com os mesmos arquivos. Quando um arquivo do ambiente muda, ou quando você troca de Release, ela constrói outra.

### As regras do `Dockerfile`

- **Não ponha credencial nele, nem em `ENV` ou `ARG`.** Se a construção falha, o fim da saída, com esse trecho, vai para um comentário no Ticket. E o que está na imagem fica ao alcance dos agentes. Por isso, a Factory não atende um projeto que precisa de credencial para baixar as dependências.
- **Não termine o arquivo com `\`.** A Factory acrescenta linhas no fim dele, e a `\` emenda a primeira. O seu `docker build` passa, e o da Factory falha com `stat /factory/program: no such file or directory`.
- **O `COPY` só alcança o que está em `.factory/`.** O resto do repositório não vai para a construção: o código chega depois, quando a Sandbox já existe.
- **A pasta tem limites:** o `Dockerfile` na raiz dela; até 64 arquivos, com 256 KiB no total; só arquivos comuns, sem link nem submódulo; nomes com letras sem acento, números e `. _ + @ -`; e nada em `.factory-sandbox/`, que é da Factory.
- **A base é livre,** desde que seja `linux/amd64` e tenha o `git` 2.47 ou posterior. O do Debian 13 e o do Ubuntu 26.04 servem. O Debian 12 e o Ubuntu 24.04 trazem um mais antigo: com eles, instale outro.
- **O `USER` é quem roda os comandos dos agentes.** Sem ele, é o root.
- **Os `ENV` e os `ARG` declarados chegam a esses comandos.** O `ENTRYPOINT` e o `CMD` não são usados.
- **`/factory` e `/workspace` são da Factory.** Não ponha nada nelas. O código do projeto fica em `/workspace`.
- **O Docker é opcional.** Se os testes sobem containers, instale o `dockerd`, como no exemplo: ele inicia com a Sandbox. Se há um `USER` que não é o root, só o root pode poder alterar os programas do Docker, a configuração dele e as pastas em que estão.

### O que a imagem precisa ter

É o **Contrato de ambiente.** A Factory confere todos os itens antes de usar uma Imagem.

| Item        | Exigência                                                                                                                                   | Se não é atendido                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `starts`    | Uma Sandbox que nasça da Imagem, com o programa da Factory respondendo                                                                      | Confira se a base é `linux/amd64`                                                                                                   |
| `tmp`       | Que o usuário da Imagem escreva em `/tmp`                                                                                                   | Devolva a permissão de sempre: `RUN chmod 1777 /tmp`, antes do `USER`                                                               |
| `docker`    | Que o `dockerd`, se a Imagem tem um, responda em 60 segundos                                                                                | Leia o fim da saída dele, que vem junto. Se o projeto não usa containers, não o instale                                             |
| `workspace` | Que o usuário da Imagem seja o dono de `/workspace` e escreva ali                                                                           | Não use essa pasta no `Dockerfile`                                                                                                  |
| `shell`     | Um `/bin/sh` POSIX, com `cat`, `cp`, `find`, `grep`, `head`, `ls`, `mkdir`, `mv`, `rm`, `sed`, `sort`, `tail`, `test`, `tr`, `wc` e `xargs` | Instale o que a resposta diz que falta. No Debian, `find` e `xargs` são do pacote `findutils`                                       |
| `bash`      | 4.0 ou posterior, no `PATH`                                                                                                                 | Instale o pacote `bash`                                                                                                             |
| `git`       | 2.47 ou posterior, no `PATH`                                                                                                                | Instale o `git`. Com `versão antiga`, troque a base ou instale outro, como diz o [site do Git](https://git-scm.com/downloads/linux) |

`starts` e `workspace` só aparecem na conferência da Factory. Na sua máquina, o programa não os mostra.

### O que cada erro quer dizer

| O que aparece                                          | O que quer dizer                                                              | O que fazer                                                                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `falta`                                                | O programa não está no `PATH`, ou a pasta não existe                          | Instale-o ou crie-a                                                                                                                                       |
| `versão antiga`                                        | Ele funciona, mas é anterior ao exigido                                       | Instale um mais novo                                                                                                                                      |
| `falhou`                                               | Ele existe, mas não fez o que devia                                           | Leia o que vem embaixo da linha ou, em `factory image`, depois da tabela                                                                                  |
| `não há o usuário … na Imagem`                         | O nome depois de `--user` não existe na imagem                                | Use o do `USER` do `Dockerfile`, ou `root`                                                                                                                |
| `o usuário da Imagem pode alterar …`                   | Quem roda os comandos poderia trocar um programa que roda como root           | Deixe esse caminho e as pastas acima dele só para o root                                                                                                  |
| `stat /factory/program: no such file or directory`     | O `Dockerfile` termina com `\`                                                | Tire a `\`                                                                                                                                                |
| No Ticket: a construção falhou                         | Um comando do `Dockerfile` falhou na Lizard. O comentário traz o fim da saída | Se é o `Dockerfile`, corrija-o e leve a correção ao GitHub. Se foi passageiro, como uma rede instável, mande tentar de novo: a Factory não repete sozinha |
| No Ticket: a construção não terminou em 30 minutos     | Ela passou do limite                                                          | Faça menos no `Dockerfile`, ou parta de uma base que já traz as ferramentas                                                                               |
| No Ticket: na imagem, «falta nela o que a Factory usa» | A construção passou, e um item da tabela acima, não                           | Corrija o item e confira na sua máquina, com o passo 4                                                                                                    |

## O login da Anthropic

Só para quem usa a assinatura da Anthropic, que é o caso da [Definição modelo](usage.md#começar-pela-definição-modelo). Os agentes chegam ao modelo pelo Claude Code, com um login guardado numa pasta de `credentials/`, à parte do que você usa no dia a dia.

**A assinatura é de quem instala a Factory.** Use a sua, e não a de outra pessoa. Com ela, a sua Factory atende os Tickets de todo o time, também os que outra pessoa escreveu.

**A máquina tem de alcançar a Anthropic sem proxy.** Um proxy dado por variável de ambiente, como `HTTPS_PROXY`, não chega aos agentes.

Escolha um dos dois jeitos de entrar:

| Jeito               | A favor                           | Contra                             |
| ------------------- | --------------------------------- | ---------------------------------- |
| **Login comum**     | Pelo navegador. Renova-se sozinho | O modelo vê o e-mail da conta      |
| **Token de um ano** | O modelo não vê o e-mail da conta | Vence em um ano, e só você o troca |

O que o modelo vê pode acabar num PR. Se algum alvo é público, prefira o token.

1. Desligue o saldo extra da conta, na seção «Usage credits» de <https://claude.ai/settings/usage>. Ligado, ele cobra à parte o que passa da assinatura.
2. Se ainda não instalou o Claude Code, siga o passo 5 de [Baixar e extrair](#baixar-e-extrair). Os passos daqui usam o que foi instalado ali, e não outro que a máquina tenha.
3. Crie a pasta. `claude-login` é o nome que os perfis da Definição modelo citam, em `credential`.

   ```sh
   mkdir -m 700 ~/factory/credentials/claude-login
   ```

   **Ela é só do login.** O Claude Code escreve nela: renova o login e guarda arquivos seus. Não use a sua `~/.claude`, nem uma cópia ou um link dela.

4. Entre. Os comandos deste passo e do 5 são para o mesmo terminal. O primeiro acha o programa: troque `0.1.0` pela Release em uso.

   ```sh
   claude=$(find ~/factory/releases/0.1.0/node_modules -type f -name claude)
   ```

   **Com o login comum,** autorize no navegador, que se abre sozinho. Se ele não se abre, como numa máquina sem tela, abra em outra o endereço que o terminal mostra. Se a página mostrar um código, cole-o no terminal.

   ```sh
   CLAUDE_CONFIG_DIR=~/factory/credentials/claude-login "$claude" auth login
   ```

   **Com o token de um ano,** autorize do mesmo jeito. O token aparece uma vez só: copie-o inteiro, sem quebra de linha.

   ```sh
   CLAUDE_CONFIG_DIR=~/factory/credentials/claude-login "$claude" setup-token
   ```

   Depois, grave-o. O comando espera você colar o token e apertar Enter, e não o mostra na tela.

   ```sh
   read -rs token
   (umask 077; printf '{ "env": { "CLAUDE_CODE_OAUTH_TOKEN": "%s" } }\n' "$token" > ~/factory/credentials/claude-login/settings.json); unset token
   ```

   **Anote a data em que ele vence,** e troque-o antes: a Factory não avisa.

5. Confira. A resposta tem de trazer `"loggedIn": true`. Isso diz que o login está na pasta, e não que a Anthropic o aceita. O `unset` tira do terminal o que faria a resposta ser `true` mesmo com a pasta vazia.

   ```sh
   unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN
   CLAUDE_CONFIG_DIR=~/factory/credentials/claude-login "$claude" auth status
   ```

**Não ponha hooks, plugins nem `apiKeyHelper` no `settings.json` dessa pasta.** Um `apiKeyHelper` toma o lugar do login.

Para entrar de novo, trocar o token ou mudar de jeito, pare a Factory, apague a pasta e siga desde o passo 3.

## Git LFS e submódulos

Ao escolher os alvos, conte com isto: a Factory não vai tratar nenhum dos dois. O agente verá o ponteiro no lugar de um arquivo do LFS, e uma pasta vazia no lugar de um submódulo. O GitHub pode recusar um commit que muda um arquivo do LFS.

## Registro estragado

Uma mensagem da Factory mandou você seguir este capítulo: um arquivo de `records/` não pode ser lido, e ela não o conserta nem toca nele. Até a 1.0, a saída é começar uma Instalação nova.

### Antes, veja se não é outra coisa

- **Disco cheio não é registro estragado.** Nada se perdeu. A mensagem é «A CLI não conseguiu ler ou gravar na pasta da Instalação», ou o registro do Controlador tem uma linha `storage-failed`. Olhe o `reason` dela. Com `malformed` ou `not a database`, o banco está estragado: siga este capítulo. Com outro texto, os registros estão inteiros. Quase sempre é o disco cheio, que também aparece como `disk I/O error`: confira com `df -h ~/factory`, libere espaço e inicie de novo. Se o systemd desistiu, rode antes `systemctl --user reset-failed factory.service`.
- **A cópia de um repositório do GitHub, antes de um agente entregar código.** A mensagem é «a versão guardada não está íntegra». Os commits dos agentes só existem nessa cópia, e `factory work <trabalho>` diz, na linha «Código», se há algum. Se um agente já trabalhou naquele repositório, ou na dúvida, não a apague, e siga este capítulo. Se nenhum trabalhou, nada se perdeu: pare o Controlador, apague a pasta `records/engineering/repositories/<número>.git`, em que o número é o do repositório no GitHub, e inicie de novo. A Factory copia tudo outra vez.
- **Um Ticket ou um Trabalho só.** Se é isso que não pode ser lido, o resto continua a andar. Siga este capítulo só para trocar de Release ou aplicar outra Definição. Antes, espere os outros Trabalhos terminarem: na Instalação nova, um Ticket que já teve trabalho pede um Ticket novo. Se o Trabalho estragado ocupa a única Vaga, nada mais anda: siga já.
- **Uma cópia estragada da Definição também não é.** `factory status` a mostra, com a linha que a conserta.

### Começar uma Instalação nova

1. Pare o Controlador.

   ```sh
   factory stop
   ```

   ```text
   O Controlador já está parado. O banco `records/administration/records.db` não abre: ele está
   estragado. Nada foi feito. Siga «Registro estragado», no guia de instalação. As leituras continuam,
   sem esta parte.
   ```

   Se a resposta é outra, veja se `factory status` diz «O Controlador está parado.»: basta para seguir.

   Se o registro estragado é o de uma Sandbox, o de uma Concessão ou o de uma Execução do processo com um agente sem fim confirmado, a parada começa e nunca termina. Force a saída: com o systemd, rode `systemctl --user stop factory.service`, que mata o processo depois de 120 s; sem ele, feche o terminal em que a Factory roda.

2. Exporte os commits que interessam, para uma pasta fora da Instalação. `factory work` e `factory work --ended` dão os Trabalhos, e a tela de cada um mostra, na linha «Código», o comando que os exporta.

   ```sh
   factory work --ended --limit 1000
   factory work 'ana/loja#41' export ~/exportados
   ```

   Se o banco que não abre é o de Condução, `records/steering/records.db`, ou o de Administração, `records/administration/records.db`, as duas listas não saem, e só serve o UUID do Trabalho. Ele está no comentário em que a Factory assumiu o Ticket, numa linha que o GitHub esconde, como `<!-- factory:claim:… w1 776e7e5e-5ea3-43e2-8bf9-521bfcc70226 -->`: abra o comentário para editar, copie o código depois de `w1` e saia sem salvar. Se é o de Engenharia, `records/engineering/records.db`, não há como exportar: o que já foi publicado está no GitHub. O que fazer com o arquivo está em [O código do Trabalho](usage.md#o-código-do-trabalho).

3. Copie, pela Lizard, o que só existe numa Sandbox, ou aceite perdê-lo.
4. Em todos os alvos, tire dos Tickets abertos a label que os põe na fila da Factory.
5. No painel da Lizard, encerre as Sandboxes do projeto desta Instalação.
6. Crie a Instalação nova em outra pasta, com a mesma Release, a mesma configuração e as mesmas credenciais. Os registros não vão junto.

   ```sh
   mkdir -m 700 ~/factory-2
   cp -a ~/factory/{releases,factory,credentials,config.yaml} ~/factory-2/
   ```

7. Aponte o `factory` do `PATH` para ela. Se você usa o systemd, troque também a pasta nas três linhas da unit e rode `systemctl --user daemon-reload`.

   ```sh
   ln -sfn ~/factory-2/factory ~/.local/bin/factory
   ```

8. Aplique a configuração e inicie, como em [Aplicar, iniciar e parar](#aplicar-iniciar-e-parar). Depois, aplique a Definição de novo, com `factory definition check` e a linha que ele mostra. Com o systemd, no lugar de `factory run`, use `systemctl --user start factory.service`.

   ```sh
   factory config apply
   factory run
   ```

9. Ponha a label de novo nos Tickets. Um que já teve trabalho da Factory pede um Ticket novo.

**Guarde a pasta antiga.** Não ponha no lugar de um `records.db` uma cópia velha dele.
