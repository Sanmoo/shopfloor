# Guia de uso

Para quem usa a Factory no dia a dia, com ela já instalada pelo [guia de instalação](installation.md), que também explica as palavras usadas aqui.

## Escrever a Definição

Ainda não está nesta Release.

## A linha de comando

Tudo se faz pelo comando `factory`, em qualquer pasta. Quase todos servem com o Controlador rodando ou parado. Quando um não serve, a resposta diz o que fazer antes.

### Ver a situação

`factory status` é por onde começar. Diz se o Controlador está rodando, quantas Vagas estão ocupadas, o que espera uma pessoa e que Configuração e que Definição valem.

```sh
factory status
```

```text
Release      0.1.0
Controlador  rodando desde 2026-12-30 01:06 UTC
Vagas        0 de 1

ESPERA UMA PESSOA
Nada espera uma pessoa.

INSTALAÇÃO
Configuração  revisão 1
Definição     /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b, desde 2026-12-30 01:06 UTC
```

Quando algo espera você, a linha que resolve ou explica vem logo abaixo, pronta para copiar. Aqui, alguém editou o `config.yaml` e ainda não o aplicou:

```sh
factory status
```

```text
Release      0.1.0
Controlador  rodando desde 2026-12-30 01:06 UTC
Vagas        0 de 1

ESPERA UMA PESSOA
O quê         Situação                          Desde
Configuração  o `config.yaml` não foi aplicado  —
  factory config check

INSTALAÇÃO
Configuração  revisão 1
Definição     /home/ana/factory-definition@11d9e17a08e1c97e22915f6e6640787357b1769b, desde 2026-12-30 01:06 UTC
```

Uma **Vaga** é o lugar de uma Sandbox. O limite é a soma das `capacity` dos Provedores, no `config.yaml`. Com alguma ocupada, uma tabela diz por quem, desde quando e o que falta para soltá-la.

Se uma parte não pôde ser lida, a tela diz qual, mostra o resto e sai com 3.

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
factory image       Lista as Imagens
factory resource    Lê de novo, no provedor, a situação de uma Sandbox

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

**`quota`** mostra quanto resta da cota do GitHub e as janelas fechadas, que são as pausas que ele pediu. Nesta Release, a Factory só vai ao GitHub para ler a Definição: antes disso, não há leitura nenhuma.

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

Se o commit não serve, a resposta traz cada problema, com o arquivo, a linha, a coluna e como corrigir, e o código é 2. Se não deu para ler o repositório, ela diz por quê, e o código é 3. Nesta Release, `check` ainda não confere se o modelo, o raciocínio e a credencial de um perfil existem.

Os dois comandos podem levar até dois minutos. Com a Definição no GitHub, eles usam o [GitHub App](installation.md#o-github-app): a chave dele tem de estar em `credentials/`, e ele, instalado no repositório.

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

`factory definition --history` lista as 50 últimas aplicações. `--limit` muda esse número, de 1 a 1.000.

**`problem`** mostra o que parou e a Factory não resolveu sozinha, com o que fazer. É para onde `factory status` manda quando diz que há problemas.

```sh
factory problem
```

```text
Nada parou.
```

Há três tabelas possíveis: «Recursos», com o que depende da Lizard; «Registros estragados»; e «Defeitos da Factory». O que fazer com cada mensagem da Lizard está em [Se a Factory pede ajuda com a Lizard](installation.md#se-a-factory-pede-ajuda-com-a-lizard).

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

Nesta Release, a Factory ainda não cria Sandboxes nem Imagens. Por isso, as respostas de `problem` e `image` são, quase sempre, as daqui.

Os comandos para Tickets ainda não estão nesta Release.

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

## O Ticket e o PR no dia a dia

Ainda não está nesta Release.

**Só entra no pedido o comentário de quem pode escrever no repositório.** O de outra pessoa, ou de um programa, fica de fora, sem aviso no Ticket. Se ele importa, alguém do time o repete num comentário antes de pôr a label.

**A label vale para o texto que estava no Ticket quando ela foi posta.** Se alguém de fora do time muda o título ou a descrição depois disso, o Ticket não entra, sem aviso nele, mesmo que o time também mexa no texto depois. Leia o texto de agora: se ele serve, retire a label e ponha-a de novo. O que só o time muda não pede isso.

- **Recarregue a página antes de pôr a label.** A Factory não sabe se alguém mudou o texto enquanto você o lia.
- **Se o autor não para de mudar o texto,** abra você um Ticket com o que foi aprovado.
- **Numa issue que veio de outro repositório,** o GitHub às vezes não diz quando a label foi posta. Se quem a abriu não é do time, retire a label e ponha-a de novo.

**Não mude o nome da label de admissão no GitHub.** Para a Factory, é como tirá-la de todos os Tickets do repositório: ela cancela os Trabalhos abertos, e desfazer a mudança não os traz de volta. Para trocar de label:

1. Crie a label nova no GitHub, sem mexer na antiga.
2. Ponha o nome novo na Definição e aplique a versão. Daí em diante, só a nova admite um Ticket. Num Ticket que ainda não entrou, ponha a nova.
3. Apague a antiga só depois que os Trabalhos dela terminarem: até lá, é ela que os mantém.
