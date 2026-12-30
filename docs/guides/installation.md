# Guia de instalação

Para quem instala a Factory e cuida dela numa máquina. Os comandos do dia a dia estão no [guia de uso](usage.md).

A **Factory** transforma Tickets, que são issues do GitHub, em PRs. Ela roda na sua máquina, os agentes escrevem o código, e uma pessoa revisa e faz o merge.

**O que esta Release já faz:** instala, confere e aplica a configuração e a Definição, inicia, mostra a situação e para. Ela ainda não lê Tickets, não chama agentes e não acessa a Lizard. No GitHub, só lê a Definição. Os capítulos do que falta dizem «Ainda não está nesta Release.»

| Palavra         | O que é                                                                             |
| --------------- | ----------------------------------------------------------------------------------- |
| **Release**     | Uma versão da Factory, num arquivo `.tar.gz`                                        |
| **Instalação**  | A pasta com a Release, a configuração, as credenciais e os registros                |
| **Controlador** | O processo da Factory, que fica rodando                                             |
| **Registros**   | Os bancos em que a Factory guarda o que fez e o que falta                           |
| **Alvo**        | Um repositório do GitHub em que a Factory trabalha                                  |
| **Definição**   | O repositório Git em que o time diz como a Factory trabalha: agentes, passos, alvos |
| **Sandbox**     | Uma máquina isolada, na Lizard, em que rodam os comandos dos agentes                |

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
- **`bubblewrap`:** isola os agentes do resto da máquina. Esta Release ainda não o usa nem confere se ele está lá.
- **systemd:** não é obrigatório. Serve para [deixar a Factory rodando](#deixar-rodando-com-o-systemd).

**No Ubuntu, libere os namespaces de usuário.** O sistema os bloqueia, e o `bwrap` falha. Os dois comandos abaixo liberam agora e depois de cada reboot. Eles tiram essa proteção da máquina inteira, e não só para a Factory. Esta Release ainda não usa o `bwrap`: isto pode esperar a que usar.

```sh
echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-factory.conf
sudo sysctl --system
```

Depois, o comando do `bwrap`, na tabela, tem de responder `0`.

## Baixar e extrair

As Releases ficam em <https://github.com/Sanmoo/shopfloor/releases>. A primeira é a 0.1.0: se ela ainda não aparece lá, não há o que baixar.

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

   Sem ele, a Factory funciona. Só não começa um agente que o usa, e a mensagem traz este comando. Esta Release ainda não chama agentes: isto pode esperar a que chamar.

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

Cada credencial é um arquivo comum de `credentials/`, e não um link. Tem de ser do usuário que roda a Factory, com permissão `600`: ninguém mais o lê.

## O `config.yaml`

`factory setup` deixa em branco o que só você sabe. Antes de preencher, siga [O GitHub App](#o-github-app) e [A conta da Lizard](#a-conta-da-lizard): é de lá que vem quase tudo. **Para só experimentar esta Release,** os valores do exemplo abaixo bastam: nada confere a Lizard, e o App só é usado para ler uma Definição que está no GitHub.

`version`, `definition.apply` e, em `sandboxProviders`, `name`, `type` e `capacity` já vêm preenchidos. Não os mude, menos o `name`, se quiser. Faltam estes:

| Campo obrigatório             | De onde vem                                                                                                                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `definition.repository`       | O repositório da Definição, que você cria: um repositório do GitHub, como `dono/nome`, na mesma conta do App, ou o caminho absoluto de um repositório Git desta máquina. Pode estar vazio até você escrever a Definição |
| `definition.branch`           | A branch desse repositório que vale. Quase sempre `main`                                                                                                                                                                |
| `githubApp.id`                | O «App ID», do passo 5 de [O GitHub App](#o-github-app)                                                                                                                                                                 |
| `githubApp.privateKey`        | O nome do arquivo em `credentials/`, do passo 7 de [O GitHub App](#o-github-app)                                                                                                                                        |
| `sandboxProviders[0].key`     | O nome do arquivo em `credentials/`, do passo 5 de [A conta da Lizard](#a-conta-da-lizard)                                                                                                                              |
| `sandboxProviders[0].project` | O identificador do projeto, do passo 4 de [A conta da Lizard](#a-conta-da-lizard)                                                                                                                                       |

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

4. Em outro terminal, veja a situação. O [guia de uso](usage.md#ver-a-situação) explica a tela. Numa Instalação nova, ela diz que não há Definição aplicada: aplique-a com os comandos de `definition`, em [Os comandos](usage.md#os-comandos).

   ```sh
   factory status
   ```

5. Pare. O Controlador sai quando o progresso está guardado e nada mais roda. Enquanto ele não sai, `factory status` mostra o que falta. `Ctrl+C` no terminal dele faz o mesmo pedido.

   ```sh
   factory stop
   ```

   ```text
   Identidade do comando: 1-7c1a5333-909a-4791-aa7c-8e47a88bed52
   A parada começou. O Controlador sai quando nada mais estiver rodando e o progresso estiver guardado. Veja o que falta: `factory status`.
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
- **Parar:** `factory stop`, ou `systemctl --user stop factory.service`. O segundo espera 120 s e então mata o processo. A partida seguinte confere o que ficou pela metade.
- **Iniciar de novo:** `systemctl --user start factory.service`.
- **Depois de uma falha,** o systemd inicia a Factory de novo sozinho, até cinco partidas em uma hora. Daí, corrija a causa e rode `systemctl --user reset-failed factory.service` antes de iniciar. Uma recusa da própria Factory, que só você resolve, não é repetida.
- **Trocar o Node de lugar** pede trocar o `PATH` da unit e repetir o passo 3.

## Trocar de Release

**Até a 1.0, uma Release nova não lê os registros da anterior.** Eles são encerrados, vão para `archive/`, e a Release nova começa outros. O `config.yaml` e as credenciais ficam. O exemplo vai da 0.1.0 para a 0.2.0.

1. Pare o Controlador e espere que ele saia: `factory status` tem de dizer «parado».

   ```sh
   factory stop
   ```

   ```sh
   factory status
   ```

   ```text
   O Controlador está parado. Isto é o que estava gravado.

   Release      0.1.0
   …
   ```

2. Encerre os registros, ainda com a Release antiga. Se algo falta, a resposta diz o quê, e nada muda: inicie de novo, resolva e repita desde o passo 1.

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

### A push protection, em cada alvo

Ligue-a em todos os que a têm. **É ela que impede uma credencial escrita num commit de chegar ao GitHub:** a Factory não procura credenciais nos commits, nem confere se a proteção está ligada.

No repositório: **Settings** › **Advanced Security**. Em «Secret Protection», clique em **Enable**; dentro dela, em «Push protection», também.

- Num repositório privado de uma organização, ela é paga e pede o plano Team ou Enterprise.
- Num repositório privado de uma conta de pessoa, ela não existe: nada impede uma credencial de chegar ao GitHub.
- Ela só reconhece os formatos de credencial que o GitHub lista. Uma senha comum passa.

## A conta da Lizard

A Lizard fornece as Sandboxes. Os passos usam o programa dela, `lizard`, e são os da [documentação](https://lizard.build/docs/) em dezembro de 2026.

1. Instale o programa e entre na conta, ou crie uma. O segundo comando abre o navegador. Se ele oferecer o teste do Pro, recuse: em 7 dias, o teste vira plano pago sozinho.

   ```sh
   npm install -g @lizard-build/cli
   lizard login
   ```

2. **Deixe este passo para quando a sua Release usar a Lizard.** Em <https://lizard.build>, abra **Settings** › **Billing** e comece um plano pago. O menor é o Pro. Numa conta nova, ele começa por um teste de 7 dias, que não basta: apaga cada Sandbox depois de uma hora. Encerre-o com `lizard billing start-now`, que cobra o primeiro mês na hora. **O plano se renova todo mês, e o uso acima do incluído é cobrado à parte.**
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

## O ambiente de cada alvo

O `Dockerfile` do alvo, com um exemplo; o que a imagem precisa ter, que é o Contrato de ambiente; e o programa que confere isso na sua máquina. Ainda não está nesta Release.

## O login da Anthropic

Ainda não está nesta Release.

## Git LFS e submódulos

Ainda não está nesta Release. Ao escolher os alvos, conte com isto: a Factory não vai tratar nenhum dos dois. O agente verá o ponteiro no lugar de um arquivo do LFS, e uma pasta vazia no lugar de um submódulo. O GitHub pode recusar um commit que muda um arquivo do LFS.

## Registro estragado

Uma mensagem da Factory mandou você seguir este capítulo: um arquivo de `records/` não pode ser lido, e ela não o conserta nem toca nele. Até a 1.0, a saída é começar uma Instalação nova.

### Antes, veja se não é outra coisa

- **Disco cheio não é registro estragado.** Nada se perdeu. A mensagem é «A CLI não conseguiu ler ou gravar na pasta da Instalação», ou o registro do Controlador tem uma linha `storage-failed`. Olhe o `reason` dela. Com `malformed` ou `not a database`, o banco está estragado: siga este capítulo. Com outro texto, os registros estão inteiros. Quase sempre é o disco cheio, que também aparece como `disk I/O error`: confira com `df -h ~/factory`, libere espaço e inicie de novo. Se o systemd desistiu, rode antes `systemctl --user reset-failed factory.service`.
- **Uma cópia estragada da Definição também não é.** `factory status` a mostra, com a linha que a conserta.

### Começar uma Instalação nova

Os passos 2 a 5 e o 9 são sobre o trabalho com Tickets, que ainda não está nesta Release. Até lá, pule-os.

1. Pare o Controlador.

   ```sh
   factory stop
   ```

   ```text
   O Controlador já está parado. O banco `records/administration/records.db` não abre: ele está estragado. Nada foi feito. Siga «Registro estragado», no guia de instalação. As leituras continuam, sem esta parte.
   ```

   Se a resposta é outra, veja se `factory status` diz «O Controlador está parado.»: basta para seguir.

2. Exporte os commits que interessam. Ainda não está nesta Release.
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
